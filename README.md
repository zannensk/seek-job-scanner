# SEEK Job Scanner Pro

A Tampermonkey userscript that scans every job card on your [SEEK](https://www.seek.com.au) search results page, matches keywords against each job description, and colour-codes the cards — all **in the background** while you browse elsewhere.

![Demo screenshot](./screenshot.png)

---

## Features

| Feature | Detail |
|---|---|
| 🚀 **Background scanning** | Uses `fetch()` to pull each JD directly — no clicking, no waiting for the panel to render. Switch tabs freely while it runs. |
| 🟢 🔴 **Colour-coded cards** | Green border = positive keyword match. Red border = red-flag keyword found. Grey = no match. |
| 🏷️ **Keyword badges** | Each matched keyword is shown as a pill badge on the card — see at a glance what matched. |
| 🔦 **Auto-highlight in JD** | Click any card after the scan and matched keywords are automatically highlighted inside the right-side job description. |
| ⚡ **Concurrent fetching** | Up to 3 parallel requests — scans dozens of jobs in seconds. |

---

## Installation

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension (Chrome, Edge, Firefox, Safari).
2. Open the [raw script file](https://raw.githubusercontent.com/zannensk/seek-job-scanner/main/seek-job-scanner-pro.user.js).
3. Tampermonkey will prompt you to install — click **Install**.

---

## How to use

1. Go to **[seek.com.au](https://www.seek.com.au)** and run a job search.
2. Click the **"Scan SEEK"** button (bottom-right corner).
3. Enter your **positive keywords** (roles/skills you want — e.g. `python, mlops, remote`).
4. Enter your **red-flag keywords** (things to avoid — e.g. `must be citizen, no sponsorship`). Leave blank if not needed.
5. The scanner scrolls through all results, fetches each JD, and marks every card.
6. **Click any card** to see which specific keywords are highlighted inside the full job description.

> **Tip:** You can switch to another tab straight away. The scan runs in the background and finishes on its own.

---

## Keyword ideas

**Positive keywords** — skills, tools, work arrangements you want:
```
python, sql, aws, azure, gcp, mlops, llm, rag, remote, hybrid, senior
```

**Red-flag keywords** — requirements or conditions you want to avoid:
```
must be citizen, permanent resident only, no sponsorship, must have security clearance
```

---

## How it works

```
1. Scroll load  →  collect all job card links on the page
2. fetch(/job/ID)  →  parse SSR HTML with DOMParser
3. Match keywords  →  badge & colour-code each card
4. MutationObserver  →  whenever you click a card and the JD panel updates,
                        keywords are highlighted using the CSS Custom Highlight API
```

The script targets `seek.com.au` only and makes no external requests.

---

## Browser compatibility

| Browser | Scan | Highlight |
|---|---|---|
| Chrome 105+ | ✅ | ✅ CSS Highlight API |
| Edge 105+ | ✅ | ✅ CSS Highlight API |
| Firefox | ✅ | ⚠️ DOM fallback |
| Safari 17.2+ | ✅ | ✅ CSS Highlight API |

---

## Notes

- SEEK occasionally changes their DOM structure. If scanning stops working, please [open an issue](https://github.com/zannensk/seek-job-scanner/issues).
- Results depend on the text content of each JD. Always read the full posting before applying.
- This script only reads page content — it does not store, transmit, or modify any personal data.

---

## License

MIT — free to use, modify, and share.
