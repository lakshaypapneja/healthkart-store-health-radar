# HealthKart Store Health Radar

A static, mobile-friendly single-page customer experience (CX) analytics dashboard tracking **all 227 active HealthKart India retail stores** across 101 cities and 24 states — combining live Google Places store health with chronological last-90-days Google Maps reviews pulled via Apify (`compass/google-maps-reviews-scraper`).

Zero build step, zero backend, zero synthetic data — ready for one-click GitHub Pages hosting.

**Live Dashboard (GitHub Pages):** https://lakshaypapneja.github.io/healthkart-store-health-radar/

> **Disclaimer:** Independent public-data analysis built by Lakshay Papneja. Not affiliated with, sponsored by, or endorsed by Bright Lifecare Pvt. Ltd. (HealthKart). Zero reviewer names or personal identifiers are stored.

## Key Findings (Snapshot: `2026-12-18`)

- **National Lifetime Median Rating:** **4.9★** (mean **4.81★** across 226 rated stores out of 227 active, 46,274 total Google reviews).
- **Metro vs. Tier-2 Split:** **93 / 226 stores (41.2%)** sit below the 4.9★ national median — dragged heavily by **Bengaluru (4.6★ median, 12/18 = 66.7% below median)** and **New Delhi (4.8★ median, 18/28 = 64.3% below median)**, while Tier-2 cities (Lucknow, Patna, Ludhiana) and HQ market Gurugram keep the national median inflated.
- **90-Day Review Census (`2026-09-19` → `2026-12-18`):** **1,553** chronological newest-first reviews scraped via Apify across **151 / 227 stores** — covering **100% (93/93)** of every store rated below the 4.9★ median (the 76 unscraped stores all sit at 4.9★–5.0★ and are transparently labeled).
- **5★ Low-Effort Inflation:** **66.2%** (970 / 1,465) of 90-day 5★ reviews are either blank (394) or ≤5 words (576), masking localized store friction.
- **Why Ratings Dropped in the Last 90 Days** (*24 of 25 substantive written 1–3★ complaints tagged = 96% coverage; 36 severe 1–2★ hits across 31 stores; 39 stores dropping below lifetime*):
  1. **Staff attitude & pushy advice:** 10 complaints (40% of written complaints)
  2. **Billing, SMS receipt & return refusal:** 5 complaints (20%)
  3. **Product quality & fake/authenticity doubt:** 5 complaints (20%)
  4. **Prepaid order fulfillment, promo & store ops:** 5 complaints (20%)
  5. **Store vs. online price gap (₹200–₹400 higher in-store):** 4 complaints (16%)
  6. **Store locked during listed operating hours:** 4 complaints (16%)

## Views

1. **National Overview** — KPI strip, 90-day complaint theme breakdown (click any bar to filter Evidence), weekly 1–2★ share + review volume chart, and full sortable/filterable 227-store table with verbatim modal and CSV export.
2. **90-Day Drag & Falling** — Every store dropping below its lifetime rating or taking severe 1–2★ hits in the last 90 days, paired with anonymized 1–3★ customer quotes.
3. **City View** — Metro vs. Tier-2 comparison chart, 90-day star anatomy, and clickable 101-city health band rollup.
4. **90d 1–3★ Evidence** — Complete anonymized verbatim feed of all 45 1–3★ reviews from the last 90 days with strict separation of substantive complaints, rating-only blanks, and positive/neutral text.
5. **Methodology & Privacy** — Full sampling transparency, Apify coverage bounds, two-stage Keyword + Gemini LLM (`gemini-3.5-flash-lite`) pipeline, health score math, and automated zero-PII verification.

## Data Pipeline

```bash
# 1. Discover all active India stores from stores.healthkart.com + enrich live Google Places ratings
node --env-file=.env scripts/1-scrape-stores.mjs

# 2. Pull chronological newest-first 90-day reviews via Apify (personalData=false)
node --env-file=.env scripts/2-scrape-apify-90d.mjs

# 3. Classify 1-3★ complaints (rules + Gemini LLM) and compute dashboard-data.json
node --env-file=.env scripts/3-tag-and-compute.mjs

# 4. Verify zero reviewer PII & full metric reconciliation
node scripts/4-verify-privacy-and-data.mjs
```

## Run Locally

```bash
python3 -m http.server 8080
# Open http://localhost:8080
```
