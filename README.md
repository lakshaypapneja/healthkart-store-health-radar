# HealthKart Store Rating Audit (`healthkart-store-health-radar`)

An independent public-data **review signal audit** for **HealthKart Marketing & Growth** across **227 active India retail stores** (**90-day review data for 143 stores**, 1,553 newest Google Maps reviews pulled via Apify `compass/google-maps-reviews-scraper`).

Zero build step, zero backend, zero synthetic data — hosted on GitHub Pages.

**Live Dashboard:** https://lakshaypapneja.github.io/healthkart-store-health-radar/

> **Disclaimer:** Independent public-data audit built by Lakshay Papneja (`lakshaypapneja6@gmail.com`). Not affiliated with, sponsored by, or endorsed by Bright Lifecare Pvt. Ltd. (HealthKart). Zero reviewer names or personal identifiers are stored.

## Core Finding — "You Reply to 100% of Low Reviews — Which Is Why the 4.9★ Ceiling Matters" (`2026-12-18`)

- **Leading CX Strength — 100% Owner Reply Rate:** HealthKart replies to **all 45 of 45 1–3★ reviews** (`36/36` on 1–2★) and **95.4% of 5★ reviews** — rare execution discipline in Indian retail.
- **Rating Ceiling Compression (`n = 226` rated stores):** **179 / 226 stores (79.2%)** are pinned between `4.8★` and `5.0★` (national median **4.9★**, 46,274 lifetime reviews), leaving the star score unable to separate stores.
- **Exact 90-Day Review Anatomy (`n = 1,553` across 143 stores with 90d activity; 151 scraped, 8 had 0 reviews in 90d):**
  - **575** thin 5★ (≤5 words) + **496** written 5★ (>5 words) + **394** blank 5★ = **1,465** 5★ (**66.1%** thin / signal-free)
  - **43** 4★ reviews
  - **25** substantive written complaints (of **29** written 1–3★ reviews; **23** tagged qualitatively, **4** too thin/positive to tag) + **16** blank 1–3★ = **45** 1–3★ (`25 + 20 = 45`)
  - Total: `575 + 496 + 394 + 43 + 25 + 20 = 1,553`
- **Why the 143-Store Sample Is Conservative:** Lowest-rated stores were scraped first (`100%` of all `93` stores rated `4.8★` or below, where `46` sit at exact `4.8★` — one decimal under the median — and `47` at `≤4.7★`). All `76` unscraped stores sit at `4.9★–5.0★`, meaning the bottom-weighted 143-store sample understates rather than overstates the ceiling effect.
- **Why 1.6% Isn’t Noise:** Because 79.2% of stores sit between 4.8★ and 5.0★, those **25 substantive complaints (of 29 written 1–3★ reviews) across 143 stores** are the only diagnostic in the data.
- **Thin 5★ Concentration (`n = 44` high-velocity stores with ≥15 5★ in 90d):** **18 of 44 stores (40.9%)** sit at ≥75% thin/signal-free 5★ reviews — led by **Jabalpur (100%, 25/25, 23 blank)**, **Bilaspur (100%, 16/16)**, **Korba (96%, 24/25)**, **Haridwar (96%, 24/25)**, **Gwalior (95.5%, 21/22)**, and **Ghaziabad RDC Raj Nagar (88%, 22/25, 20 blank)**.
- **Methodological Guardrails:** `weekly_trend` and small-`n` complaint theme bar charts/percentages are removed from both UI and `dashboard-data.json`; exact `n` is printed directly on every chart bar; Gemini tagging (`gemini-3.5-flash-lite`) is explicitly disclosed.

## Data Pipeline

```bash
node --env-file=.env scripts/1-scrape-stores.mjs
node --env-file=.env scripts/2-scrape-apify-90d.mjs
node --env-file=.env scripts/3-tag-and-compute.mjs
node scripts/4-verify-privacy-and-data.mjs
```
