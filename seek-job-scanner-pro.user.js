// ==UserScript==
// @name         SEEK Job Scanner Pro
// @namespace    http://tampermonkey.net/
// @version      3.4
// @description  Scan all SEEK job cards in the background via fetch, badge-mark each card, and auto-highlight keywords in the JD panel when you click a card.
// @match        *://www.seek.com.au/*
// @run-at       document-end
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  /* ─── utility ───────────────────────────────────────────────── */

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function normalizeText(t) {
    return (t || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function escRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /* ─── global keyword state (shared with auto-highlighter) ───── */

  let gPositiveWords = [];
  let gNegativeWords = [];
  let shouldStop = false;

  /* ─── CSS Custom Highlight API setup ───────────────────────── */

  const HL_POS = 'seek-hl-pos';
  const HL_NEG = 'seek-hl-neg';
  const SUPPORTS_HL = !!(window.CSS?.highlights && typeof Highlight !== 'undefined');

  // Use adoptedStyleSheets (Constructable Stylesheets) to bypass SEEK's CSP.
  // Unlike <style> tags, these are NOT blocked by style-src CSP directives.
  let _hlSheet = null;

  function injectHighlightCSS() {
    if (_hlSheet) return;
    try {
      _hlSheet = new CSSStyleSheet();
      _hlSheet.replaceSync(`
        ::highlight(${HL_POS}) { background-color: #bbf7d0 !important; color: #111 !important; }
        ::highlight(${HL_NEG}) { background-color: #fecaca !important; color: #111 !important; }
      `);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, _hlSheet];
    } catch (e) {
      console.warn('[SEEK-HL] adoptedStyleSheets failed, styling may be absent:', e.message);
    }
  }

  function clearHighlights() {
    if (SUPPORTS_HL) {
      CSS.highlights.delete(HL_POS);
      CSS.highlights.delete(HL_NEG);
    }
    // DOM fallback cleanup
    document.querySelectorAll('mark.tm-seek-hl').forEach(m =>
      m.replaceWith(document.createTextNode(m.textContent || ''))
    );
  }

  /* Build Range objects for each keyword match in root's text nodes */
  function buildHighlightFromRoot(root, words) {
    if (!words.length || !root) return null;
    const regex = new RegExp(`(${words.map(escRegExp).join('|')})`, 'gi');

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA'].includes(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const ranges = [];
    let n;
    while ((n = walker.nextNode())) {
      const text = n.nodeValue || '';
      regex.lastIndex = 0;
      let m;
      while ((m = regex.exec(text)) !== null) {
        const r = new Range();
        r.setStart(n, m.index);
        r.setEnd(n, m.index + m[0].length);
        ranges.push(r);
      }
    }
    return ranges.length ? new Highlight(...ranges) : null;
  }

  /* DOM injection fallback for browsers without CSS HL API */
  function domHighlight(root, words, color) {
    if (!root || !words.length) return;
    const regex = new RegExp(`(${words.map(escRegExp).join('|')})`, 'gi');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'MARK'].includes(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (!node.nodeValue?.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const text = node.nodeValue;
      if (!regex.test(text)) continue;
      regex.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0, m;
      while ((m = regex.exec(text)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        const mark = document.createElement('mark');
        mark.className = 'tm-seek-hl';
        mark.textContent = text.slice(m.index, m.index + m[0].length);
        Object.assign(mark.style, { background: color, color: '#111', padding: '0 2px', borderRadius: '3px' });
        frag.appendChild(mark);
        last = m.index + m[0].length;
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  /* Apply highlights to the current visible JD panel */
  function applyHighlightsToPanel() {
    if (!gPositiveWords.length && !gNegativeWords.length) return;
    const root = findDetailPanel();
    if (!root) return;

    clearHighlights();

    if (SUPPORTS_HL) {
      const posHL = buildHighlightFromRoot(root, gPositiveWords);
      const negHL = buildHighlightFromRoot(root, gNegativeWords);
      if (posHL) CSS.highlights.set(HL_POS, posHL);
      if (negHL) CSS.highlights.set(HL_NEG, negHL);
      console.debug('[SEEK-HL] CSS HL API:', posHL?.size ?? 0, 'pos ranges,', negHL?.size ?? 0, 'neg ranges');
    } else {
      domHighlight(root, gPositiveWords, '#bbf7d0');
      domHighlight(root, gNegativeWords, '#fecaca');
    }
  }

  /* ─── find the visible JD detail panel ─────────────────────── */

  function findDetailPanel() {
    const MIN = 400;

    // 1. SEEK data-automation attributes
    for (const sel of [
      '[data-automation="jobAdDetails"]',
      '[data-automation="job-details-page"]',
      '[data-automation="jobDetail"]',
      '[data-automation="job-description"]',
    ]) {
      const el = document.querySelector(sel);
      if (el && (el.innerText || '').trim().length > MIN) return el;
    }

    // 2. h1/h2 heading anchor — most reliable for SSR+SPA pages
    for (const h of document.querySelectorAll('h1, h2')) {
      let node = h.parentElement;
      for (let d = 0; d < 8; d++) {
        if (!node || node === document.body) break;
        if ((node.innerText || '').trim().length >= MIN) return node;
        node = node.parentElement;
      }
    }

    // 3. Score-based fallback
    const JD_SIGNALS = ['about the role', 'about the job', 'key responsibilities',
      "what you'll do", 'skills required', 'qualifications', 'requirements', 'about you'];
    const LIST_SIGNALS = ['days ago', 'save job', 'quick apply', 'new listing'];

    return [...document.querySelectorAll('div, section, article')]
      .map(el => ({ el, txt: normalizeText(el.innerText || '') }))
      .filter(x => x.txt.length > MIN)
      .sort((a, b) => {
        const score = x => {
          let s = 0;
          for (const sig of JD_SIGNALS) if (x.txt.includes(sig)) s += 120;
          for (const sig of LIST_SIGNALS) if (x.txt.includes(sig)) s -= 400;
          s += Math.min(x.txt.length, 8000) / 100;
          return s;
        };
        return score(b) - score(a);
      })[0]?.el ?? null;
  }

  /* ─── auto-highlight: re-applies when user clicks a job card ─ */

  let _autoHlDebounce = null;

  function startAutoHighlighter() {
    const obs = new MutationObserver(() => {
      if (!gPositiveWords.length && !gNegativeWords.length) return;
      clearTimeout(_autoHlDebounce);
      _autoHlDebounce = setTimeout(applyHighlightsToPanel, 900);
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  /* ─── fetch-based JD extraction (no SPA click needed) ────────── */

  /**
   * Directly fetch the job page HTML and extract JD text.
   * Works in background tabs — no rendering or React required.
   */
  async function fetchJobText(jobUrl) {
    try {
      // Use the canonical /job/NNNN URL for reliable SSR HTML
      const cleanUrl = jobUrl.replace(/\?.*$/, '').replace(/#.*$/, '');
      const res = await fetch(cleanUrl, {
        credentials: 'include',
        headers: { 'Accept': 'text/html', 'X-Requested-With': '' }
      });
      if (!res.ok) return '';

      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');

      // Try SEEK's data-automation attrs in the fetched document
      for (const sel of [
        '[data-automation="jobAdDetails"]',
        '[data-automation="job-description"]',
        'main article',
        'article',
        'main',
      ]) {
        const el = doc.querySelector(sel);
        const txt = (el?.textContent || '').trim();
        if (txt.length > 400) return normalizeText(txt);
      }

      return normalizeText(doc.body?.textContent || '');
    } catch (e) {
      console.warn('[SEEK] fetch error for', jobUrl, ':', e.message);
      return '';
    }
  }

  /* ─── UI widgets ────────────────────────────────────────────── */

  const UI = { btnId: 'tm-seek-scan-btn', stopId: 'tm-seek-stop-btn', statusId: 'tm-seek-status' };

  function createUI() {
    injectHighlightCSS();

    if (!document.getElementById(UI.btnId)) {
      attachBtn(UI.btnId, 'Scan SEEK', '20px', '#2563eb', runScanner);
    }
    if (!document.getElementById(UI.stopId)) {
      attachBtn(UI.stopId, 'Stop', '120px', '#dc2626', () => { shouldStop = true; setStatus('Stopping...'); });
    }
    if (!document.getElementById(UI.statusId)) {
      const box = document.createElement('div');
      box.id = UI.statusId;
      Object.assign(box.style, {
        position: 'fixed', right: '20px', bottom: '70px', width: '320px',
        maxHeight: '280px', overflow: 'auto', zIndex: 999999,
        background: '#fff', color: '#111', border: '1px solid #ddd',
        borderRadius: '10px', padding: '10px', fontSize: '12px',
        lineHeight: '1.5', boxShadow: '0 4px 12px rgba(0,0,0,.15)'
      });
      box.innerHTML = `<b>SEEK Job Scanner Pro</b><br>Ready.`;
      document.body.appendChild(box);
    }
  }

  function attachBtn(id, label, right, bg, onclick) {
    const btn = document.createElement('button');
    btn.id = id;
    btn.textContent = label;
    Object.assign(btn.style, {
      position: 'fixed', right, bottom: '20px', zIndex: 999999,
      padding: '10px 14px', background: bg, color: '#fff',
      border: 'none', borderRadius: '10px', cursor: 'pointer',
      fontSize: '14px', fontWeight: '700', boxShadow: '0 4px 12px rgba(0,0,0,.2)'
    });
    btn.onclick = onclick;
    document.body.appendChild(btn);
  }

  function setStatus(html) {
    const el = document.getElementById(UI.statusId);
    if (el) el.innerHTML = `<b>SEEK Job Scanner Pro</b><br>${html}`;
  }

  /* ─── job card helpers ──────────────────────────────────────── */

  function getJobLinks() {
    const seen = new Set();
    return [...document.querySelectorAll('a[href*="/job/"]')].filter(a => {
      if (!a.href?.includes('/job/') || seen.has(a.href)) return false;
      seen.add(a.href);
      return true;
    });
  }

  function getCard(link) {
    return link.closest('article') ||
      link.closest('[data-automation*="job"]') ||
      link.parentElement || link;
  }

  function extractCardMeta(card, link) {
    const lines = (card.innerText || '').replace(/\s+/g, ' ').trim()
      .split('\n').map(s => s.trim()).filter(Boolean);
    const title = (link?.innerText || '').replace(/\s+/g, ' ').trim() || lines[0] || '';
    return { title, company: lines[1] || '' };
  }

  function clearCardMark(card) {
    card.style.outline = '';
    card.style.background = '';
    card.querySelectorAll('.tm-seek-badge-wrap').forEach(el => el.remove());
  }

  function addBadge(card, text, bg) {
    let wrap = card.querySelector('.tm-seek-badge-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'tm-seek-badge-wrap';
      Object.assign(wrap.style, { marginTop: '6px', display: 'flex', flexWrap: 'wrap', gap: '6px' });
      card.appendChild(wrap);
    }
    const badge = document.createElement('span');
    badge.textContent = text;
    Object.assign(badge.style, {
      display: 'inline-block', padding: '3px 8px', borderRadius: '999px',
      fontSize: '11px', fontWeight: '700', color: '#fff', background: bg
    });
    wrap.appendChild(badge);
  }

  function markCard(card, positiveHits, negativeHits) {
    clearCardMark(card);
    if (negativeHits.length) {
      card.style.outline = '3px solid #dc2626';
      card.style.background = 'rgba(220,38,38,0.06)';
    } else if (positiveHits.length) {
      card.style.outline = '3px solid #16a34a';
      card.style.background = 'rgba(22,163,74,0.06)';
    } else {
      card.style.outline = '2px solid #9ca3af';
      card.style.background = 'rgba(156,163,175,0.04)';
    }
    if (positiveHits.length) addBadge(card, `MATCH: ${positiveHits.join(', ')}`, '#16a34a');
    if (negativeHits.length) addBadge(card, `RED FLAG: ${negativeHits.join(', ')}`, '#dc2626');
    if (!positiveHits.length && !negativeHits.length) addBadge(card, 'NO MATCH', '#6b7280');
  }

  function findHits(detailText, words) {
    return words.filter(w => new RegExp(`\\b${escRegExp(w)}\\b`, 'i').test(detailText));
  }

  /* ─── scroll loader ─────────────────────────────────────────── */

  async function autoScrollLoad(maxRounds = 20) {
    let prev = 0, same = 0;
    for (let i = 0; i < maxRounds; i++) {
      if (shouldStop) break;
      setStatus(`Loading cards... round ${i + 1}<br>Loaded: ${getJobLinks().length}`);
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      await sleep(1200);
      const now = getJobLinks().length;
      same = now <= prev ? same + 1 : 0;
      prev = now;
      if (same >= 2) break;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await sleep(600);
  }

  /* ─── main scanner ──────────────────────────────────────────── */

  async function runScanner() {
    shouldStop = false;
    clearHighlights();

    const positiveRaw = prompt('Positive keywords (comma-separated):\nCards matching these will be highlighted GREEN.', 'llm, rag, aws, mlops, kubeflow');
    if (!positiveRaw) return;
    const negativeRaw = prompt('Red-flag keywords (comma-separated):\nCards matching these will be highlighted RED. Leave blank if none.', '');
    if (negativeRaw === null) return;

    gPositiveWords = [...new Set(positiveRaw.split(',').map(s => normalizeText(s)).filter(Boolean))];
    gNegativeWords = [...new Set(negativeRaw.split(',').map(s => normalizeText(s)).filter(Boolean))];

    setStatus('Loading more jobs...');
    await autoScrollLoad();

    const links = getJobLinks();
    if (!links.length) { alert('No job cards found. Try navigating to a SEEK search results page first.'); return; }

    const seenUrls = new Set();
    const results = [];
    let concurrentFetches = 0;
    const MAX_CONCURRENT = 3; // polite limit

    for (let i = 0; i < links.length; i++) {
      if (shouldStop) break;

      const link = links[i];
      const url = link.href || '';
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);

      const card = getCard(link);
      const meta = extractCardMeta(card, link);

      setStatus(`Scanning ${i + 1}/${links.length}<br>${meta.title || '(no title)'}`);

      // Wait if too many concurrent fetches in flight
      while (concurrentFetches >= MAX_CONCURRENT) await sleep(100);
      concurrentFetches++;

      // Fetch directly — no SPA clicking, works in background!
      fetchJobText(url).then(detailText => {
        concurrentFetches--;
        const positiveHits = findHits(detailText, gPositiveWords);
        const negativeHits = findHits(detailText, gNegativeWords);
        markCard(card, positiveHits, negativeHits);
        results.push({ index: results.length + 1, title: meta.title, company: meta.company, positiveHits, negativeHits, url });
      }).catch(e => {
        concurrentFetches--;
        console.warn('[SEEK] job scan error:', e.message);
        results.push({ index: results.length + 1, title: meta.title, company: meta.company, positiveHits: [], negativeHits: [], url });
      });

      await sleep(80); // small stagger between fetches
    }

    // Wait for all in-flight fetches to complete
    while (concurrentFetches > 0) await sleep(200);

    const green = results.filter(r => r.positiveHits.length && !r.negativeHits.length).length;
    const red = results.filter(r => r.negativeHits.length).length;
    const neutral = results.length - green - red;

    console.table(results.map(r => ({
      index: r.index, title: r.title, company: r.company,
      positive_hits: r.positiveHits.join(', '),
      negative_hits: r.negativeHits.join(', '), url: r.url
    })));

    setStatus(
      `Done.<br>Total: ${results.length} | 🟢 ${green} | 🔴 ${red} | ⬜ ${neutral}<br>` +
      `<i>Click any card to auto-highlight keywords in the JD</i>`
    );
    alert(`Scan complete!\nTotal: ${results.length}\nGreen (matched): ${green}\nRed (flagged): ${red}\nNeutral: ${neutral}`);
  }

  /* ─── boot ──────────────────────────────────────────────────── */

  createUI();
  startAutoHighlighter(); // highlights keywords whenever user clicks a job card

  new MutationObserver(createUI).observe(document.documentElement, { childList: true, subtree: true });
})();