# HealthKart Store Rating Audit (`healthkart-store-health-radar`)

An independent public-data **review signal audit** for **HealthKart Marketing & Growth** across **all 227 active HealthKart India retail stores** (101 cities, 24 states) and **1,553 newest 90-day Google Maps reviews** pulled via Apify (`compass/google-maps-reviews-scraper`).

Zero build step, zero backend, zero synthetic data — hosted on GitHub Pages.

**Live Dashboard:** https://lakshaypapneja.github.io/healthkart-store-health-radar/

> **Disclaimer:** Independent public-data audit built by Lakshay Papneja (`lakshaypapneja6@gmail.com`). Not affiliated with, sponsored by, or endorsed by Bright Lifecare Pvt. Ltd. (HealthKart). Zero reviewer names or personal identifiers are stored.

## Core Finding — "Your 4.9★ Store Rating Cannot See Your Problems" (`2026-12-18`)

- **Rating Ceiling Compression (`n = 226` rated stores):** **179 / 226 stores (79.2%)** sit inside a narrow `4.8★–5.0★` band (national median **4.9★**, 46,274 lifetime reviews).
- **66.1% Low-Effort 5★ Noise (`n = 1,553` newest 90d reviews):** Out of 1,465 5★ reviews, **394 are completely blank** and **575 are ≤5 words** (62.4% of all 90-day reviews carry zero diagnostic text).
- **Store-Level 5★ Noise Concentration (`n = 44` high-velocity stores with ≥15 5★ in 90d):** **18 of 44 stores (40.9%)** sit at ≥75% low-effort 5★ reviews — led by **Jabalpur (100%, 25/25, 23 blank)**, **Bilaspur (100%, 16/16)**, **Korba (96%, 24/25)**, **Haridwar (96%, 24/25)**, **Gwalior (95.5%, 21/22)**, and **Ghaziabad RDC Raj Nagar (88%, 22/25, 20 blank)**.
- **Verified CX Strength — 100% Owner Reply Rate:** HealthKart replies to **100% of 1–3★ complaints (45/45; 36/36 on 1–2★)** and **95.4% of 5★ reviews**.
- **Strict Methodological Guardrails:**
  - `weekly_trend` is **completely removed** from both the UI and `dashboard-data.json` (newest-first per-store review caps ramped weekly counts `49 → 240 → 386 → 226` mechanically across the final four weeks).
  - Complaint theme bar charts and share percentages are **completely removed** from both UI and JSON (`n = 24` tagged out of 25 written complaints is too small a base vs. 46,274 lifetime reviews); raw `n` counts appear only as verbatim log filter pills.
  - Exact `n` is printed directly on every chart bar.

## Data Pipeline

```bash
node --env-file=.env scripts/1-scrape-stores.mjs
node --env-file=.env scripts/2-scrape-apify-90d.mjs
node --env-file=.env scripts/3-tag-and-compute.mjs
node scripts/4-verify-privacy-and-data.mjs
```
