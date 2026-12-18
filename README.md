# HealthKart Store Rating Audit (HealthKart Store Health Radar)

An independent public-data **review signal audit** across **all 227 active HealthKart India retail stores** (101 cities, 24 states) and **1,553 newest 90-day Google Maps reviews** pulled via Apify (`compass/google-maps-reviews-scraper`).

Zero build step, zero backend, zero synthetic data — hosted on GitHub Pages.

**Live Dashboard:** https://lakshaypapneja.github.io/healthkart-store-health-radar/

> **Disclaimer:** Independent public-data audit built by Lakshay Papneja (`lakshaypapneja6@gmail.com`). Not affiliated with, sponsored by, or endorsed by Bright Lifecare Pvt. Ltd. (HealthKart). Zero reviewer names or personal identifiers are stored.

## Core Measurement Finding — "Your 4.9★ Rating Cannot See Your Problems" (`2026-12-18`)

- **Saturated Star Scale:** HealthKart’s **226 rated stores** hold a **4.9★ lifetime median** (46,274 total reviews), with **179 / 226 stores (79.2%) compressed into 4.8★–5.0★**.
- **66.1% Low-Effort 5★ Noise (Last 90 Days):** Across **1,553 newest 90-day reviews** (151/227 stores, covering **100% of all 93 stores below 4.9★**), **394 5★ reviews are completely blank** and **575 are ≤5 words** — 969 of 1,465 5★ reviews (62.4% of all 90-day reviews) carry virtually zero diagnostic text.
- **Verified CX Strength — 100% Owner Reply Rate:** HealthKart replies to **100% of 1–3★ complaints (45/45; 36/36 on 1–2★)** and **95.4% of 5★ reviews**. Response discipline is already strong; the blind spot is the rating instrument itself.
- **Tiny Diagnostic Base:** Only **25 of 1,553 reviews (1.6%)** contain written complaints (24 tagged qualitatively; top tag `n=10`), so those 25 quotes are practically all the problem signal HealthKart has. Every qualitative tag displays its exact `n` and is never presented as a fleet-wide statistical ranking.
- **Metro vs. Tier-2 Split (Full 226-Store Census):** **Bengaluru sits at a 4.6★ median (12/18 = 66.7% below 4.9★)** and **New Delhi at 4.8★ (18/28 = 64.3% below 4.9★)**, while Tier-2 cities (Lucknow, Patna, Ludhiana) sit at 4.9★.
- **No Weekly Cap Artefact:** Weekly 1–2★ share trendlines are intentionally excluded because newest-first per-store review caps concentrate volume into December (847 reviews in Dec 1–18 vs. 706 across the prior 73 days), which would mechanically depress late-window complaint share.

## Data Pipeline

```bash
node --env-file=.env scripts/1-scrape-stores.mjs
node --env-file=.env scripts/2-scrape-apify-90d.mjs
node --env-file=.env scripts/3-tag-and-compute.mjs
node scripts/4-verify-privacy-and-data.mjs
```
