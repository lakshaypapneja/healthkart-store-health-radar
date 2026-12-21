#!/usr/bin/env node
/**
 * 4-verify-privacy-and-data.mjs
 * Audits all shipped JSON files in /data for:
 *  1. Zero reviewer PII (no reviewer names, user IDs, profile URLs, avatars, emails, or personal phones).
 *  2. Metric integrity (store counts, review sums, signal anatomy sum, no NaN).
 *  3. Guardrail assertions: zero weekly_trend artefact and zero oversold theme percentage rankings.
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');

const FORBIDDEN_REVIEW_KEYS = new Set([
  'name', 'reviewerName', 'reviewerId', 'reviewerUrl', 'reviewerPhotoUrl',
  'authorAttribution', 'authorName', 'authorUri', 'photoUri', 'reviewerNumberOfReviews',
  'email', 'phone', 'telephone',
]);

function checkFile(relPath, checkReviewsArray = false) {
  const fullPath = path.join(DATA_DIR, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const data = JSON.parse(raw);

  if (/maps\/contrib\//i.test(raw)) throw new Error(`PII violation: maps/contrib URL found in ${relPath}`);
  if (/lh\d\.googleusercontent\.com/i.test(raw)) throw new Error(`PII violation: reviewer avatar URL found in ${relPath}`);

  if (checkReviewsArray) {
    const revs = data.reviews || data.evidence_feed || [];
    for (const r of revs) {
      for (const k of Object.keys(r)) {
        if (FORBIDDEN_REVIEW_KEYS.has(k)) throw new Error(`PII violation: forbidden key "${k}" in ${relPath}`);
      }
    }
  }
  return data;
}

function main() {
  const dash = checkFile('dashboard-data.json', true);
  const revs = checkFile('reviews-90d-latest.json', true);
  const stores = checkFile('stores-latest.json', false);

  if ('weekly_trend' in dash) throw new Error('Artefact guardrail failed: weekly_trend must not exist in dashboard-data.json');
  if ('themes' in dash) throw new Error('Small-n guardrail failed: themes ranking array must not exist in dashboard-data.json');

  if (dash.stores.length !== stores.stores.length) throw new Error(`Store count mismatch: ${dash.stores.length} vs ${stores.stores.length}`);
  const starSum = dash.kpis.star_distribution_90d.reduce((a, x) => a + x.count, 0);
  if (starSum !== dash.meta.total_90d_reviews) throw new Error(`Star sum (${starSum}) != total_90d_reviews (${dash.meta.total_90d_reviews})`);
  const anatomySum = dash.signal_anatomy.reduce((a, x) => a + x.count, 0);
  if (anatomySum !== dash.meta.total_90d_reviews) throw new Error(`Signal anatomy sum (${anatomySum}) != total_90d_reviews (${dash.meta.total_90d_reviews})`);
  if (dash.evidence_feed.length !== dash.kpis.r90_low13_count) throw new Error(`evidence_feed length mismatch`);
  if (/\bNaN\b/.test(JSON.stringify(dash))) throw new Error(`NaN detected in dashboard-data.json`);

  console.log('PRIVACY, INTEGRITY & GUARDRAIL AUDIT PASSED:');
  console.log(`  - Stores verified: ${dash.stores.length} active (${dash.meta.apify_scraped_stores} scraped = ${dash.meta.apify_stores_with_90d_reviews} with 90d rev + ${dash.meta.apify_stores_zero_90d_reviews} with 0 rev)`);
  console.log(`  - 90d reviews verified: ${dash.meta.total_90d_reviews} (signal anatomy sums to exact ${anatomySum}, zero PII)`);
  console.log(`  - Guardrails verified: zero weekly_trend artefact, zero small-n theme rankings.`);
  console.log(`  - Thin 5★ leaderboard: ${dash.thin5_leaderboard.length} high-volume stores (${dash.kpis.high_vol_stores_ge75_thin} at >=75% thin 5★).`);
}

main();
