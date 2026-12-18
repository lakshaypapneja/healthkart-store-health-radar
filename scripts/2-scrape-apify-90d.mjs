#!/usr/bin/env node
/**
 * 2-scrape-apify-90d.mjs
 * Scrapes newest Google Maps reviews from the last 90 days across all active
 * HealthKart India stores using Apify's compass/google-maps-reviews-scraper
 * (reviewsSort="newest", reviewsStartDate=90d ago, personalData=false).
 *
 * Privacy:
 *  - Sets personalData=false on Apify AND strips all reviewer-identifying fields
 *    immediately upon ingestion (zero reviewer names, URLs, or IDs saved).
 *
 * Cost-safe & Resumable:
 *  - Checkpoints after every completed chunk to data/snapshots/.checkpoint-apify-90d-YYYY-MM-DD.json
 *  - Supports --probe N (stratified sample of N stores across review-count tiers, saved to checkpoint)
 *  - Checks live Apify credit before launching chunks and stops cleanly if below MIN_BUDGET_USD.
 *
 * Usage:
 *   node --env-file=.env scripts/2-scrape-apify-90d.mjs --probe 15
 *   node --env-file=.env scripts/2-scrape-apify-90d.mjs
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });

const args = process.argv.slice(2);
const probeIdx = args.indexOf('--probe');
const PROBE_N = probeIdx >= 0 ? Number(args[probeIdx + 1] || 15) : 0;

const SNAPSHOT_DATE = process.env.SNAPSHOT_DATE || new Date().toISOString().slice(0, 10);
const MAX_REVIEWS = Number(process.env.APIFY_MAX_REVIEWS || 50);
const CHUNK_SIZE = Number(process.env.APIFY_CHUNK_SIZE || 40);
const CONCURRENCY = Number(process.env.APIFY_CONCURRENCY || 3);
const MIN_BUDGET_USD = Number(process.env.APIFY_MIN_BUDGET_USD || 0.08);
const REVIEWS_SORT = process.env.APIFY_REVIEWS_SORT || 'newest';

// Exact 90-day cutoff date (YYYY-MM-DD)
const cutoffDateObj = new Date(Date.parse(`${SNAPSHOT_DATE}T00:00:00Z`) - 90 * 24 * 60 * 60 * 1000);
const CUTOFF_DATE = cutoffDateObj.toISOString().slice(0, 10);

function getApifyTokens() {
  const raw = (process.env.APIFY_TOKENS || process.env.APIFY_TOKEN || '').trim().replace(/^["']|["']$/g, '');
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

async function getTokenBudget(token) {
  const res = await fetch(`https://api.apify.com/v2/users/me/limits?token=${encodeURIComponent(token)}`);
  if (!res.ok) return { remaining: 0, used: 0, max: 0 };
  const d = await res.json();
  const max = d.data?.limits?.maxMonthlyUsageUsd ?? 0;
  const used = d.data?.current?.monthlyUsageUsd ?? 0;
  return { max, used, remaining: max - used };
}

function makeReviewHash(storeCode, publishTime, rating, text) {
  const h = crypto.createHash('sha256');
  h.update(`${storeCode}|${publishTime || ''}|${rating ?? ''}|${(text || '').slice(0, 120)}`);
  return h.digest('hex').slice(0, 16);
}

function sanitizeApifyReview(r, fallbackStoreCode) {
  const storeCode = String(r.userData?.store_code || fallbackStoreCode || '').trim().toUpperCase();
  const publishedAt = r.publishedAtDate || r.publishAt || null;
  const rating = typeof r.stars === 'number' ? r.stars : (typeof r.rating === 'number' ? r.rating : null);
  const text = String(r.textTranslated || r.text || '').trim();
  const ownerReply = String(r.responseFromOwnerText || '').trim() || null;
  const ownerReplyDate = r.responseFromOwnerDate || null;
  return {
    review_hash: makeReviewHash(storeCode, publishedAt, rating, text),
    store_code: storeCode,
    place_id: r.placeId || null,
    rating,
    published_at: publishedAt,
    text,
    has_owner_reply: Boolean(ownerReply),
    owner_reply_date: ownerReplyDate,
    language: r.originalLanguage || r.translatedLanguage || null,
    source: `apify_90d_${REVIEWS_SORT}`,
  };
}

async function runApifyChunk(token, chunk, chunkIdx, totalChunks) {
  const startUrls = chunk.map((s) => ({
    url: s.google_maps_url || `https://www.google.com/maps/place/?q=place_id:${s.place_id}`,
    userData: { store_code: s.store_code },
  }));

  const input = {
    startUrls,
    maxReviews: MAX_REVIEWS,
    reviewsSort: REVIEWS_SORT,
    reviewsStartDate: CUTOFF_DATE,
    language: 'en',
    personalData: false,
  };

  const startRes = await fetch(
    `https://api.apify.com/v2/acts/compass~google-maps-reviews-scraper/runs?token=${encodeURIComponent(token)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
  if (!startRes.ok) {
    const errTxt = await startRes.text();
    throw new Error(`Apify start failed (HTTP ${startRes.status}): ${errTxt.slice(0, 200)}`);
  }
  const runData = (await startRes.json()).data;
  const runId = runData.id;
  const datasetId = runData.defaultDatasetId;

  const pollStart = Date.now();
  let status = runData.status;
  while (status === 'READY' || status === 'RUNNING') {
    if (Date.now() - pollStart > 15 * 60 * 1000) {
      throw new Error(`Chunk ${chunkIdx + 1} timed out after 15m (runId=${runId})`);
    }
    await new Promise((r) => setTimeout(r, 5000));
    const checkRes = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?token=${encodeURIComponent(token)}`);
    if (!checkRes.ok) continue;
    const checkJson = await checkRes.json();
    status = checkJson.data?.status;
  }

  if (status !== 'SUCCEEDED') {
    throw new Error(`Chunk ${chunkIdx + 1} ended with status=${status} (runId=${runId})`);
  }

  const runFinalRes = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?token=${encodeURIComponent(token)}`);
  const runFinal = runFinalRes.ok ? (await runFinalRes.json()).data : null;
  const runUsd = runFinal?.usageTotalUsd ?? null;

  const itemsRes = await fetch(
    `https://api.apify.com/v2/datasets/${datasetId}/items?clean=true&format=json&token=${encodeURIComponent(token)}`
  );
  if (!itemsRes.ok) {
    throw new Error(`Failed to download dataset ${datasetId} (HTTP ${itemsRes.status})`);
  }
  const items = await itemsRes.json();

  const codeByUrl = new Map();
  const codeByCid = new Map();
  const codeByPlaceId = new Map();
  const getCid = (u) => (u ? String(u).match(/[?&]cid=(\d+)/i)?.[1] || null : null);
  for (const s of chunk) {
    if (s.google_maps_url) {
      codeByUrl.set(s.google_maps_url, s.store_code);
      const cid = getCid(s.google_maps_url);
      if (cid) codeByCid.set(cid, s.store_code);
    }
    if (s.place_id) codeByPlaceId.set(s.place_id, s.store_code);
  }

  const sanitized = [];
  const storeHits = new Map();
  for (const item of items) {
    const itemCid = item.cid || getCid(item.url) || getCid(item.searchPageUrl);
    const fallbackCode =
      item.userData?.store_code ||
      codeByUrl.get(item.url) ||
      (itemCid ? codeByCid.get(String(itemCid)) : null) ||
      codeByPlaceId.get(item.placeId) ||
      null;
    if (item.error) continue;
    const clean = sanitizeApifyReview(item, fallbackCode);
    if (clean.store_code && clean.rating != null) {
      sanitized.push(clean);
      storeHits.set(clean.store_code, (storeHits.get(clean.store_code) || 0) + 1);
    }
  }

  const cappedStores = [...storeHits.values()].filter((v) => v >= MAX_REVIEWS).length;
  console.log(
    `  [chunk ${chunkIdx + 1}/${totalChunks}] SUCCEEDED — ${chunk.length} stores -> ${sanitized.length} reviews (${storeHits.size} stores had >=1 review, ${cappedStores} hit cap=${MAX_REVIEWS}) | cost=$${runUsd != null ? runUsd.toFixed(4) : '?'}`
  );
  return {
    runId,
    runUsd,
    storeCodes: chunk.map((s) => s.store_code),
    reviews: sanitized,
  };
}

async function main() {
  const tokens = getApifyTokens();
  if (!tokens.length) {
    console.error('Error: APIFY_TOKENS required in .env');
    process.exit(1);
  }

  let chosenToken = null;
  let chosenBudget = null;
  for (let i = 0; i < tokens.length; i++) {
    const b = await getTokenBudget(tokens[i]);
    console.log(`  Token #${i + 1}: $${b.used.toFixed(4)} / $${b.max.toFixed(2)} ($${b.remaining.toFixed(4)} remaining)`);
    if (!chosenBudget || b.remaining > chosenBudget.remaining) {
      chosenToken = tokens[i];
      chosenBudget = b;
    }
  }

  if (!chosenToken || chosenBudget.remaining < MIN_BUDGET_USD) {
    console.error(`Error: Insufficient Apify credit remaining ($${chosenBudget?.remaining?.toFixed(4) || 0}).`);
    process.exit(1);
  }

  const storesPayload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'stores-latest.json'), 'utf8'));
  const allStores = (storesPayload.stores || []).filter((s) => s.google_maps_url || s.place_id);

  const checkpointPath = path.join(SNAPSHOTS_DIR, `.checkpoint-apify-90d-${SNAPSHOT_DATE}.json`);
  let checkpoint = { completed_store_codes: [], reviews: [], chunk_runs: [] };
  if (fs.existsSync(checkpointPath)) {
    try {
      checkpoint = JSON.parse(fs.readFileSync(checkpointPath, 'utf8'));
      console.log(
        `[2-scrape-apify-90d] Resuming from checkpoint: ${checkpoint.completed_store_codes.length} stores done, ${checkpoint.reviews.length} reviews saved.`
      );
    } catch {
      checkpoint = { completed_store_codes: [], reviews: [], chunk_runs: [] };
    }
  }

  const doneSet = new Set(checkpoint.completed_store_codes);
  let todo = allStores.filter((s) => !doneSet.has(s.store_code));

  if (PROBE_N > 0) {
    // Stratified sample across review counts so probe estimates full-fleet 90d volume accurately
    const sorted = [...todo].sort((a, b) => (b.google_review_count || 0) - (a.google_review_count || 0));
    const step = Math.max(1, Math.floor(sorted.length / PROBE_N));
    todo = [];
    for (let i = 0; i < sorted.length && todo.length < PROBE_N; i += step) {
      todo.push(sorted[i]);
    }
    console.log(`[2-scrape-apify-90d] PROBE MODE: running stratified sample of ${todo.length} stores (maxReviews=${MAX_REVIEWS}, cutoff=${CUTOFF_DATE})...`);
  } else {
    // Process lowest-rated and highest-volume stores first so high-signal stores are never missed
    todo.sort((a, b) => (a.google_rating ?? 5) - (b.google_rating ?? 5) || (b.google_review_count || 0) - (a.google_review_count || 0));
  }

  const chunks = [];
  for (let i = 0; i < todo.length; i += CHUNK_SIZE) {
    chunks.push(todo.slice(i, i + CHUNK_SIZE));
  }

  console.log(
    `[2-scrape-apify-90d] Scraping newest reviews since ${CUTOFF_DATE} (maxReviews=${MAX_REVIEWS}/store) for ${todo.length} / ${allStores.length} stores in ${chunks.length} chunks (concurrency=${CONCURRENCY})...`
  );

  let chunkCursor = 0;
  let stopForBudget = false;

  function saveCheckpoint() {
    fs.writeFileSync(checkpointPath, JSON.stringify(checkpoint));
  }

  async function worker() {
    while (chunkCursor < chunks.length && !stopForBudget) {
      const myIdx = chunkCursor++;
      const chunk = chunks[myIdx];

      const b = await getTokenBudget(chosenToken);
      if (b.remaining < MIN_BUDGET_USD) {
        console.warn(`  [budget guard] Remaining credit ($${b.remaining.toFixed(4)}) below $${MIN_BUDGET_USD}. Stopping cleanly.`);
        stopForBudget = true;
        return;
      }

      try {
        const result = await runApifyChunk(chosenToken, chunk, myIdx, chunks.length);
        checkpoint.completed_store_codes.push(...result.storeCodes);
        checkpoint.reviews.push(...result.reviews);
        checkpoint.chunk_runs.push({
          runId: result.runId,
          stores: result.storeCodes.length,
          reviews: result.reviews.length,
          usd: result.runUsd,
          maxReviews: MAX_REVIEWS,
        });
        saveCheckpoint();
      } catch (err) {
        console.warn(`  [warn] Chunk ${myIdx + 1} failed: ${err.message}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, chunks.length)) }, () => worker()));

  const seen = new Set();
  const dedupedReviews = [];
  for (const r of checkpoint.reviews) {
    if (!seen.has(r.review_hash)) {
      seen.add(r.review_hash);
      dedupedReviews.push(r);
    }
  }

  const finalBudget = await getTokenBudget(chosenToken);
  const completedUnique = new Set(checkpoint.completed_store_codes).size;

  const payload = {
    meta: {
      snapshot_date: SNAPSHOT_DATE,
      pulled_at: new Date().toISOString(),
      source: `Apify compass/google-maps-reviews-scraper (reviewsSort=${REVIEWS_SORT}, personalData=false)`,
      cutoff_date: CUTOFF_DATE,
      max_reviews_per_store: MAX_REVIEWS,
      target_stores: allStores.length,
      completed_stores: completedUnique,
      total_90d_reviews: dedupedReviews.length,
      avg_reviews_per_completed_store: completedUnique ? Number((dedupedReviews.length / completedUnique).toFixed(2)) : 0,
      apify_usd_used_total: Number(finalBudget.used.toFixed(4)),
      apify_usd_remaining: Number(finalBudget.remaining.toFixed(4)),
      stopped_for_budget: stopForBudget,
      probe_mode: PROBE_N > 0,
    },
    reviews: dedupedReviews,
  };

  const datedPath = path.join(SNAPSHOTS_DIR, `reviews-90d-${SNAPSHOT_DATE}.json`);
  const latestPath = path.join(DATA_DIR, 'reviews-90d-latest.json');
  fs.writeFileSync(datedPath, JSON.stringify(payload));
  fs.writeFileSync(latestPath, JSON.stringify(payload));

  if (PROBE_N === 0 && !stopForBudget && completedUnique >= allStores.length && fs.existsSync(checkpointPath)) {
    fs.unlinkSync(checkpointPath);
  }

  console.log(`\nDone! ${dedupedReviews.length} 90-day reviews across ${completedUnique}/${allStores.length} stores (avg ${payload.meta.avg_reviews_per_completed_store}/store).`);
  console.log(`  - Apify credit used: $${finalBudget.used.toFixed(4)} | remaining: $${finalBudget.remaining.toFixed(4)}`);
  if (PROBE_N > 0 && completedUnique > 0) {
    const projectedReviews = Math.round((dedupedReviews.length / completedUnique) * (allStores.length - completedUnique));
    const projectedUsd = projectedReviews * 0.0006;
    console.log(`  - Projected remaining (${allStores.length - completedUnique} stores): ~${projectedReviews} reviews (~$${projectedUsd.toFixed(2)} vs $${finalBudget.remaining.toFixed(2)} remaining)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
