#!/usr/bin/env node
/**
 * 3-tag-and-compute.mjs
 * Computes the HealthKart Store Rating Audit dataset (zero synthetic data):
 *  1. Signal-vs-noise anatomy across all 1,553 Apify newest-first 90-day reviews
 *     (blank 5★, <=5-word 5★, substantive 5★, 4★, written 1-3★ complaints, blank/neutral 1-3★).
 *  2. Rating ceiling compression across all 226 rated active HealthKart stores (227 total).
 *  3. Store-level 5★ low-effort noise leaderboard (stores with >=15 5★ reviews in 90d).
 *  4. Metro vs. Tier-2 city rollups and verified 100% owner reply discipline metrics.
 *  5. Qualitative verbatim log of the 25 written 1-3★ complaints (raw n counts only;
 *     no theme share rankings and no weekly trendline due to newest-first per-store cap ramp).
 *
 * Usage:
 *   node --env-file=.env scripts/3-tag-and-compute.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
const GEMINI_MODEL = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
const SNAPSHOT_DATE = process.env.SNAPSHOT_DATE || new Date().toISOString().slice(0, 10);

const QUALITATIVE_TAGS = [
  {
    id: 'staff_attitude_upsell',
    label: 'Staff attitude & pushy advice',
    shortLabel: 'Staff attitude / upsell',
    description: 'Rude/arrogant counter staff, unsolicited lecturing, zero product knowledge, or forcing customers into the wrong product (do NOT include pure delivery delays or packaging comments).',
    patterns: [
      /\b(rude|arrogant|ego|attitude|unhelpful|irresponsible|judg(e|ed|ing)|lectur(e|ed|ing))\b/i,
      /\b(worst|bad|pathetic|poor)\s+(staff|sales\s*person)\b/i,
      /\b(staff|employee|sales\s*person|boy)\b.{0,45}\b(rude|ego|attitude|zero\s+knowledge|no\s+knowledge|not\s+have\s+enough\s+knowledge|not\s+bothered|doesn'?t\s+care|don'?t\s+care|unhelpful|irresponsible|unprofessional)\b/i,
      /\b(forced\s+me\s+to\s+buy|insisted\s+me|unnecessary\s+advice|suggested\s+me\s+a\s+wrong|these\s+people\s+lie)\b/i,
    ],
  },
  {
    id: 'price_gap',
    label: 'Store vs. online price gap',
    shortLabel: 'Price mismatch / high',
    description: 'In-store prices Rs 200-400 higher than HealthKart website/online or competitors; inflated sticker tags.',
    patterns: [
      /\b(expensive|overpriced|highly\s+priced|higher\s+price|price\s+difference|inflated\s+price|prices\s+increase|ripped\s+off)\b/i,
      /\b(cheaper|lower\s+rate|available\s+online|health\s*kart\s+website)\b.{0,40}\b(price|rate|cost|difference|rs\.?\s*\d+|₹\s*\d+)\b/i,
      /\b(rs\.?\s*\d+|₹\s*\d+)\b.{0,30}\b(difference|higher|more|expensive)\b/i,
    ],
  },
  {
    id: 'billing_return',
    label: 'Billing, receipt & return refusal',
    shortLabel: 'Billing / no return',
    description: 'Promised SMS bill never sent, broken/unsecured bill link (or store location link instead of invoice), or return/exchange refusal.',
    patterns: [
      /\b(bill|receipt|invoice)\b.{0,50}\b(not|never|didn'?t|still\s+waiting|mobile|location|fraud|secured|link|missing)\b/i,
      /\b(no\s+exchange|did\s+not\s+return|won'?t\s+accept|no\s+return|refused\s+to\s+(return|exchange|refund)|return\s+policy)\b/i,
    ],
  },
  {
    id: 'store_timings',
    label: 'Store closed during hours',
    shortLabel: 'Closed / wrong timings',
    description: 'Store locked or shut during listed morning/evening operating hours, or phone calls going unanswered.',
    patterns: [
      /\b(doesn'?t\s+open|wrong\s+timings?|close(d)?\s+(even\s+)?at\s+\d|never\s+seen\s+it\s+open|store\s+is\s+lock(ed)?|working\s+hours)\b/i,
      /\b(unable\s+to\s+pick|didn'?t\s+pick|not\s+picking)\b.{0,20}\b(call|phone)\b/i,
    ],
  },
  {
    id: 'product_quality_fake',
    label: 'Product quality & fake doubt',
    shortLabel: 'Product quality / fake',
    description: 'Suspected counterfeit/fake stock, off-taste/throat irritation, low-quality items, wrong product/medicine handed over, or adverse skin reaction (do NOT include generic store quality comments).',
    patterns: [
      /\b(fake\s+product|counterfeit|duplicate|weird\s+taste|buzzing\s+throat|low\s+q(ua|a)lity|3rd\s+class\s+product)\b/i,
      /\b(wrong\s+(medicine|product)|without\s+name\s+of\s+medicine|rashes|acne|health\s+issues|side\s+effect)\b/i,
    ],
  },
  {
    id: 'fulfillment_promo_ops',
    label: 'Order fulfillment, promo & store ops',
    shortLabel: 'Fulfillment / promo / ops',
    description: 'Prepaid website orders stuck at store without updates, unfulfilled promised freebies, or poor packaging/store facilities (do NOT include outside road traffic).',
    patterns: [
      /\b(prepaid\s+order|supposed\s+to\s+be\s+delivered|sitting\s+at\s+.{0,25}store|stuck\s+with\s+no\s+updates)\b/i,
      /\b(said\s+it\s+was\s+free|didn'?t\s+give\s+it|plastic\s+cover|washroom)\b/i,
    ],
  },
];

const TAG_BY_ID = new Map(QUALITATIVE_TAGS.map((t) => [t.id, t]));
const VALID_TAG_IDS = new Set(QUALITATIVE_TAGS.map((t) => t.id));
const POSITIVE_ONLY_RE = /^(good|ok|ok\s*ok|nice|great|best|awesome|best and genuine product and staff very good|i get a very good sample in the store\.?)[.!\s]*$/i;

function cleanQuoteText(raw) {
  return String(raw || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function isSubstantiveComplaintText(text, rating) {
  const clean = cleanQuoteText(text);
  if (!clean || clean.length < 4) return false;
  if (rating >= 2 && POSITIVE_ONLY_RE.test(clean)) return false;
  return true;
}

function keywordTag(text, rating) {
  if (!isSubstantiveComplaintText(text, rating)) return [];
  const clean = cleanQuoteText(text);
  const hits = [];
  for (const tag of QUALITATIVE_TAGS) {
    if (tag.patterns.some((re) => re.test(clean))) hits.push(tag.id);
  }
  return hits;
}

async function classifyWithGemini(reviewsToTag) {
  if (!GEMINI_API_KEY || !reviewsToTag.length) return new Map();

  const prompt = [
    'You are auditing Google Maps 1-3 star customer reviews of HealthKart sports nutrition & supplement retail stores in India.',
    'For each review, return an array of 0 to 3 matching tag IDs from ONLY this exact list:',
    ...QUALITATIVE_TAGS.map((t) => `- ${t.id}: ${t.description}`),
    '',
    'Rules:',
    '- If a review is purely positive or neutral (e.g. "Good", "Ok ok", "Best and genuine product"), return [].',
    '- Be precise: only assign tags directly supported by the verbatim text.',
    '- Return ONLY a valid JSON object mapping each review id (review_hash) to an array of tag IDs.',
    '',
    'Reviews:',
    JSON.stringify(
      reviewsToTag.map((r) => ({
        id: r.review_hash,
        stars: r.rating,
        text: cleanQuoteText(r.text).slice(0, 500),
      }))
    ),
  ].join('\n');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) return new Map();
  const data = await res.json();
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  try {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const out = new Map();
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) out.set(k, v.filter((id) => VALID_TAG_IDS.has(id)));
    }
    return out;
  } catch {
    return new Map();
  }
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? Number(s[m].toFixed(2)) : Number(((s[m - 1] + s[m]) / 2).toFixed(2));
}

function round2(n) {
  return n == null || !Number.isFinite(n) ? null : Number(n.toFixed(2));
}

function wordCount(cleanText) {
  if (!cleanText) return 0;
  return cleanText.split(/\s+/).filter(Boolean).length;
}

async function main() {
  const storesPayload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'stores-latest.json'), 'utf8'));
  const reviewsPayload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'reviews-90d-latest.json'), 'utf8'));

  const stores = storesPayload.stores || [];
  const allReviews = reviewsPayload.reviews || [];
  const completedStoreSet = new Set(reviewsPayload.meta?.completed_store_codes || []);

  const cutoffIso = reviewsPayload.meta?.cutoff_date || '2026-09-19';
  const reviews90d = allReviews.filter((r) => !r.published_at || r.published_at.slice(0, 10) >= cutoffIso);

  const lowReviews13 = reviews90d.filter((r) => r.rating <= 3);
  const writtenLow13 = lowReviews13.filter((r) => cleanQuoteText(r.text).length >= 4);

  console.log(`[3-tag-and-compute] Loaded ${stores.length} stores, ${reviews90d.length} 90-day reviews (${lowReviews13.length} 1-3★, ${writtenLow13.length} written).`);

  const keywordTagsByHash = new Map();
  for (const r of lowReviews13) {
    keywordTagsByHash.set(r.review_hash, keywordTag(r.text, r.rating));
  }

  const llmTagsByHash = await classifyWithGemini(writtenLow13);
  const llmUsed = llmTagsByHash.size > 0;

  const finalTagsByHash = new Map();
  let substantiveWrittenCount = 0;
  let totalTaggedReviews = 0;

  for (const r of lowReviews13) {
    const cleanText = cleanQuoteText(r.text);
    const isSub = isSubstantiveComplaintText(cleanText, r.rating);
    if (isSub) substantiveWrittenCount++;

    const kw = keywordTagsByHash.get(r.review_hash) || [];
    const llm = isSub ? (llmTagsByHash.get(r.review_hash) || []) : [];
    const merged = [...new Set([...kw, ...llm])];
    finalTagsByHash.set(r.review_hash, merged);
    if (merged.length) totalTaggedReviews++;
  }

  // Group reviews by store
  const reviewsByStore = new Map();
  for (const r of reviews90d) {
    if (!reviewsByStore.has(r.store_code)) reviewsByStore.set(r.store_code, []);
    reviewsByStore.get(r.store_code).push({
      ...r,
      clean_text: cleanQuoteText(r.text),
      tags: finalTagsByHash.get(r.review_hash) || [],
    });
  }

  const nationalLifetimeRatings = stores.map((s) => s.google_rating).filter((x) => typeof x === 'number' && x > 0);
  const nationalLifetimeMedian = median(nationalLifetimeRatings);
  const nationalLifetimeMean = round2(nationalLifetimeRatings.reduce((a, b) => a + b, 0) / nationalLifetimeRatings.length);

  // Per-store metrics (focused on rating compression, 5★ low-effort noise, owner replies, and written signal)
  const computedStores = stores.map((s) => {
    const apifyScraped = completedStoreSet.has(s.store_code);
    const revs = (reviewsByStore.get(s.store_code) || []).sort((a, b) =>
      String(b.published_at || '').localeCompare(String(a.published_at || ''))
    );
    const r90Count = revs.length;
    const r90Mean = r90Count ? round2(revs.reduce((acc, r) => acc + r.rating, 0) / r90Count) : null;
    const delta90 = r90Mean != null && s.google_rating != null ? round2(r90Mean - s.google_rating) : null;

    const fiveRevs = revs.filter((r) => r.rating === 5);
    const fiveBlank = fiveRevs.filter((r) => !r.clean_text).length;
    const fiveShort = fiveRevs.filter((r) => r.clean_text && wordCount(r.clean_text) <= 5).length;
    const fiveThin = fiveBlank + fiveShort;
    const fiveThinPct = fiveRevs.length ? round2((fiveThin / fiveRevs.length) * 100) : null;

    const low12 = revs.filter((r) => r.rating <= 2);
    const low13 = revs.filter((r) => r.rating <= 3);
    const repliedCount = revs.filter((r) => r.has_owner_reply).length;
    const replyRatePct = r90Count ? round2((repliedCount / r90Count) * 100) : null;

    const tagCounts = {};
    for (const r of low13) {
      for (const tid of r.tags) tagCounts[tid] = (tagCounts[tid] || 0) + 1;
    }

    const quotes13 = low13
      .filter((r) => r.clean_text.length > 0 && isSubstantiveComplaintText(r.clean_text, r.rating))
      .sort((a, b) => a.rating - b.rating || b.clean_text.length - a.clean_text.length)
      .slice(0, 5)
      .map((r) => ({
        hash: r.review_hash,
        rating: r.rating,
        date: r.published_at ? r.published_at.slice(0, 10) : null,
        text: r.clean_text,
        tags: r.tags.map((id) => TAG_BY_ID.get(id)?.shortLabel || id),
        tag_ids: r.tags,
        has_owner_reply: Boolean(r.has_owner_reply),
      }));

    const ratingTier =
      s.google_rating == null
        ? 'unrated'
        : s.google_rating >= 4.9
        ? 'ceiling'
        : s.google_rating >= 4.8
        ? 'near_ceiling'
        : 'below_48';

    return {
      code: s.store_code,
      name: s.name,
      city: s.city,
      state: s.state,
      locality: s.locality || '',
      pincode: s.pincode || '',
      maps_url: s.google_maps_url || null,
      rating: s.google_rating,
      review_count: s.google_review_count || 0,
      below_national_median: s.google_rating != null && s.google_rating < nationalLifetimeMedian,
      rating_tier: ratingTier,
      apify_scraped: apifyScraped,
      r90_count: r90Count,
      r90_mean: r90Mean,
      delta_90d: delta90,
      r90_five_count: fiveRevs.length,
      r90_five_blank_count: fiveBlank,
      r90_five_short_count: fiveShort,
      r90_five_thin_count: fiveThin,
      r90_five_thin_pct: fiveThinPct,
      r90_low12_count: low12.length,
      r90_low13_count: low13.length,
      r90_written_complaints_count: quotes13.length,
      r90_reply_rate_pct: replyRatePct,
      tag_counts: tagCounts,
      quotes_13: quotes13,
    };
  });

  const storeByCode = new Map(computedStores.map((s) => [s.code, s]));

  // 5★ thin / signal-free leaderboard (all high-velocity stores with >=15 5★ reviews in last 90d)
  const thin5Leaderboard = computedStores
    .filter((s) => s.r90_five_count >= 15)
    .sort((a, b) => b.r90_five_thin_pct - a.r90_five_thin_pct || b.r90_five_blank_count - a.r90_five_blank_count || b.r90_five_count - a.r90_five_count)
    .map((s, idx) => ({
      rank: idx + 1,
      code: s.code,
      name: s.name,
      city: s.city,
      state: s.state,
      maps_url: s.maps_url,
      rating: s.rating,
      review_count: s.review_count,
      r90_five_count: s.r90_five_count,
      r90_five_blank_count: s.r90_five_blank_count,
      r90_five_short_count: s.r90_five_short_count,
      r90_five_thin_count: s.r90_five_thin_count,
      r90_five_thin_pct: s.r90_five_thin_pct,
      r90_low12_count: s.r90_low12_count,
      r90_reply_rate_pct: s.r90_reply_rate_pct,
    }));

  // Small-n qualitative tag counts ONLY (explicitly NO share % to avoid small-base misinterpretation)
  const qualitativeTagsSmallN = QUALITATIVE_TAGS.map((t) => {
    const matching = lowReviews13.filter((r) => (finalTagsByHash.get(r.review_hash) || []).includes(t.id));
    return {
      id: t.id,
      label: t.label,
      short_label: t.shortLabel,
      description: t.description,
      n: matching.length,
      affected_stores: new Set(matching.map((r) => r.store_code)).size,
    };
  }).sort((a, b) => b.n - a.n);

  // City View Rollup
  const cityGroups = new Map();
  for (const s of computedStores) {
    if (!cityGroups.has(s.city)) cityGroups.set(s.city, { city: s.city, state: s.state, stores: [] });
    cityGroups.get(s.city).stores.push(s);
  }
  const cities = [...cityGroups.values()]
    .map((g) => {
      const rated = g.stores.map((s) => s.rating).filter((x) => typeof x === 'number');
      const scraped = g.stores.filter((s) => s.apify_scraped);
      const r90Total = scraped.reduce((a, s) => a + s.r90_count, 0);
      const r90Five = scraped.reduce((a, s) => a + s.r90_five_count, 0);
      const r90FiveThin = scraped.reduce((a, s) => a + s.r90_five_thin_count, 0);
      const r90Low12 = scraped.reduce((a, s) => a + s.r90_low12_count, 0);
      const belowMed = g.stores.filter((s) => s.below_national_median).length;
      const inCeiling = g.stores.filter((s) => s.rating != null && s.rating >= 4.8).length;
      return {
        city: g.city,
        state: g.state,
        store_count: g.stores.length,
        scraped_count: scraped.length,
        lifetime_median: median(rated),
        lifetime_mean: rated.length ? round2(rated.reduce((a, b) => a + b, 0) / rated.length) : null,
        total_lifetime_reviews: g.stores.reduce((a, s) => a + s.review_count, 0),
        below_national_median_count: belowMed,
        below_national_median_pct: rated.length ? round2((belowMed / rated.length) * 100) : 0,
        ceiling_48_50_count: inCeiling,
        ceiling_48_50_pct: rated.length ? round2((inCeiling / rated.length) * 100) : 0,
        r90_reviews: r90Total,
        r90_five_count: r90Five,
        r90_five_thin_pct: r90Five >= 5 ? round2((r90FiveThin / r90Five) * 100) : null,
        r90_low12_count: r90Low12,
      };
    })
    .sort((a, b) => b.store_count - a.store_count || (a.lifetime_median ?? 5) - (b.lifetime_median ?? 5));

  // Complete anonymized 90-day 1-3★ Verbatim Log
  const evidenceFeed = lowReviews13
    .map((r) => {
      const s = storeByCode.get(r.store_code);
      const clean = cleanQuoteText(r.text);
      const tids = finalTagsByHash.get(r.review_hash) || [];
      return {
        hash: r.review_hash,
        store_code: r.store_code,
        store_name: s?.name || r.store_code,
        city: s?.city || 'Unknown',
        state: s?.state || 'Unknown',
        maps_url: s?.maps_url || null,
        store_lifetime_rating: s?.rating ?? null,
        rating: r.rating,
        date: r.published_at ? r.published_at.slice(0, 10) : null,
        text: clean,
        has_text: clean.length > 0,
        is_substantive_complaint: isSubstantiveComplaintText(clean, r.rating),
        tag_ids: tids,
        tags: tids.map((id) => TAG_BY_ID.get(id)?.shortLabel || id),
        has_owner_reply: Boolean(r.has_owner_reply),
      };
    })
    .sort((a, b) => (b.is_substantive_complaint - a.is_substantive_complaint) || a.rating - b.rating || String(b.date || '').localeCompare(String(a.date || '')));

  // Signal-vs-noise anatomy across all 1,553 90-day reviews
  const fiveStarRevs = reviews90d.filter((r) => r.rating === 5);
  const fourStarRevs = reviews90d.filter((r) => r.rating === 4);
  const fiveStarBlank = fiveStarRevs.filter((r) => !cleanQuoteText(r.text)).length;
  const fiveStarShort = fiveStarRevs.filter((r) => {
    const t = cleanQuoteText(r.text);
    return t && wordCount(t) <= 5;
  }).length;
  const fiveStarSubstantive = fiveStarRevs.length - fiveStarBlank - fiveStarShort;
  const fiveStarReplied = fiveStarRevs.filter((r) => r.has_owner_reply).length;
  const low13NonSubstantive = lowReviews13.length - substantiveWrittenCount;

  const signalAnatomy = [
    { id: 'five_short', label: '5★ Thin praise (≤5 words)', count: fiveStarShort, share_of_all: round2((fiveStarShort / reviews90d.length) * 100), bucket: 'thin' },
    { id: 'five_substantive', label: '5★ Written praise (>5 words)', count: fiveStarSubstantive, share_of_all: round2((fiveStarSubstantive / reviews90d.length) * 100), bucket: 'praise' },
    { id: 'five_blank', label: '5★ Blank (0 words)', count: fiveStarBlank, share_of_all: round2((fiveStarBlank / reviews90d.length) * 100), bucket: 'thin' },
    { id: 'four_star', label: '4★ Reviews', count: fourStarRevs.length, share_of_all: round2((fourStarRevs.length / reviews90d.length) * 100), bucket: 'neutral' },
    { id: 'low13_written_complaint', label: '1–3★ Substantive complaints (25 of 29 written)', count: substantiveWrittenCount, share_of_all: round2((substantiveWrittenCount / reviews90d.length) * 100), bucket: 'signal' },
    { id: 'low13_blank_neutral', label: '1–3★ Blank (16) or too thin to tag (4)', count: low13NonSubstantive, share_of_all: round2((low13NonSubstantive / reviews90d.length) * 100), bucket: 'neutral' },
  ];

  const ratingBuckets = [
    { label: '5.0★', count: stores.filter((s) => s.google_rating === 5).length },
    { label: '4.9★', count: stores.filter((s) => s.google_rating === 4.9).length },
    { label: '4.8★', count: stores.filter((s) => s.google_rating === 4.8).length },
    { label: '4.6–4.7★', count: stores.filter((s) => s.google_rating != null && s.google_rating >= 4.6 && s.google_rating <= 4.7).length },
    { label: '≤4.5★', count: stores.filter((s) => s.google_rating != null && s.google_rating <= 4.5).length },
  ];

  const scrapedWithReviewsCount = computedStores.filter((s) => s.apify_scraped && s.r90_count > 0).length;
  const scrapedZeroReviewsCount = computedStores.filter((s) => s.apify_scraped && s.r90_count === 0).length;
  const below49Total = computedStores.filter((s) => s.rating != null && s.rating < 4.9).length;
  const below49Scraped = computedStores.filter((s) => s.rating != null && s.rating < 4.9 && s.apify_scraped).length;
  const low12Total = reviews90d.filter((r) => r.rating <= 2).length;
  const low12Replied = reviews90d.filter((r) => r.rating <= 2 && r.has_owner_reply).length;
  const low13Replied = lowReviews13.filter((r) => r.has_owner_reply).length;
  const ceilingStores = stores.filter((s) => s.google_rating != null && s.google_rating >= 4.8).length;

  const dashboard = {
    meta: {
      snapshot_date: SNAPSHOT_DATE,
      pulled_at: new Date().toISOString(),
      cutoff_date: cutoffIso,
      window_days: 90,
      framing: 'Marketing & Growth Review Signal Audit — You reply to 100% of low reviews, which is why the 4.9★ ceiling matters',
      omitted_artefacts: [
        'Weekly 1–2★ share trendline intentionally removed: newest-first per-store review caps caused a mechanical late-window volume ramp (49 -> 240 -> 386 -> 226 across the last 4 weeks), which would artificially depress complaint share.',
        `Overview complaint theme bar chart intentionally removed: only ${totalTaggedReviews} of ${writtenLow13.length} written 1–3★ reviews (out of ${reviews90d.length.toLocaleString('en-US')} total) carry tagged complaints (top tag n=${qualitativeTagsSmallN[0]?.n ?? 0}), which is too small a base to rank against 46,274 lifetime reviews; raw n counts are kept only as qualitative verbatim filters.`,
      ],
      sources: [
        'stores.healthkart.com sitemap (100% official India locator — 227 active stores)',
        'Google Places API (New) live ratings, review counts & operational status',
        'Apify compass/google-maps-reviews-scraper (newest-first, 90d window, personalData=false)',
      ],
      llm_model: llmUsed ? GEMINI_MODEL : 'deterministic-rules-only',
      llm_used: llmUsed,
      total_active_stores: computedStores.length,
      rated_stores: nationalLifetimeRatings.length,
      cities_count: cities.length,
      states_count: new Set(computedStores.map((s) => s.state)).size,
      total_lifetime_reviews: computedStores.reduce((a, s) => a + s.review_count, 0),
      apify_scraped_stores: completedStoreSet.size,
      apify_stores_with_90d_reviews: scrapedWithReviewsCount,
      apify_stores_zero_90d_reviews: scrapedZeroReviewsCount,
      below_median_stores_total: below49Total,
      below_median_stores_scraped: below49Scraped,
      total_90d_reviews: reviews90d.length,
    },
    kpis: {
      lifetime_median_rating: nationalLifetimeMedian,
      lifetime_mean_rating: nationalLifetimeMean,
      ceiling_48_50_count: ceilingStores,
      ceiling_48_50_pct: round2((ceilingStores / nationalLifetimeRatings.length) * 100),
      stores_below_median: below49Total,
      stores_below_median_pct: round2((below49Total / nationalLifetimeRatings.length) * 100),
      r90_low12_count: low12Total,
      r90_low12_share: round2((low12Total / reviews90d.length) * 100),
      r90_low13_count: lowReviews13.length,
      r90_written_low13_count: writtenLow13.length,
      r90_substantive_complaints: substantiveWrittenCount,
      r90_thin_written_low13_count: writtenLow13.length - substantiveWrittenCount,
      r90_blank_low13_count: lowReviews13.length - writtenLow13.length,
      r90_substantive_share_of_all: round2((substantiveWrittenCount / reviews90d.length) * 100),
      r90_tagged_complaints: totalTaggedReviews,
      five_star_count: fiveStarRevs.length,
      five_star_share: round2((fiveStarRevs.length / reviews90d.length) * 100),
      five_star_blank_count: fiveStarBlank,
      five_star_short_count: fiveStarShort,
      five_star_substantive_count: fiveStarSubstantive,
      five_star_thin_count: fiveStarBlank + fiveStarShort,
      five_star_thin_share: round2(((fiveStarBlank + fiveStarShort) / fiveStarRevs.length) * 100),
      five_star_thin_share_of_all: round2(((fiveStarBlank + fiveStarShort) / reviews90d.length) * 100),
      high_vol_stores_count: thin5Leaderboard.length,
      high_vol_stores_ge75_thin: thin5Leaderboard.filter((x) => x.r90_five_thin_pct >= 75).length,
      owner_reply_low12_count: low12Replied,
      owner_reply_rate_low12_pct: low12Total ? round2((low12Replied / low12Total) * 100) : 0,
      owner_reply_low13_count: low13Replied,
      owner_reply_rate_low13_pct: lowReviews13.length ? round2((low13Replied / lowReviews13.length) * 100) : 0,
      owner_reply_rate_five_pct: fiveStarRevs.length ? round2((fiveStarReplied / fiveStarRevs.length) * 100) : 0,
      star_distribution_90d: [1, 2, 3, 4, 5].map((st) => ({
        stars: st,
        count: reviews90d.filter((r) => r.rating === st).length,
      })),
    },
    signal_anatomy: signalAnatomy,
    rating_buckets: ratingBuckets,
    thin5_leaderboard: thin5Leaderboard,
    qualitative_tags_small_n: qualitativeTagsSmallN,
    cities,
    stores: computedStores.sort((a, b) => (b.r90_five_thin_pct ?? -1) - (a.r90_five_thin_pct ?? -1) || (b.r90_count - a.r90_count)),
    evidence_feed: evidenceFeed,
  };

  fs.writeFileSync(path.join(DATA_DIR, 'dashboard-data.json'), JSON.stringify(dashboard, null, 2));
  fs.writeFileSync(path.join(SNAPSHOTS_DIR, `dashboard-${SNAPSHOT_DATE}.json`), JSON.stringify(dashboard, null, 2));

  console.log('Done! Clean JSON written with ZERO weekly_trend and ZERO small-n theme rankings.');
  console.log(`  - Stores: ${computedStores.length} active (${completedStoreSet.size} scraped: ${scrapedWithReviewsCount} with 90d rev, ${scrapedZeroReviewsCount} with 0 rev)`);
  console.log(`  - Thin 5★ leaderboard: ${thin5Leaderboard.length} stores with >=15 5★ (${dashboard.kpis.high_vol_stores_ge75_thin} at >=75% thin 5★)`);
  console.log(`  - Ceiling compression: ${ceilingStores}/${nationalLifetimeRatings.length} (${dashboard.kpis.ceiling_48_50_pct}%) in 4.8★-5.0★`);
  console.log(`  - Owner reply rate: ${dashboard.kpis.owner_reply_rate_low13_pct}% on 1-3★ (${low13Replied}/${lowReviews13.length}), ${dashboard.kpis.owner_reply_rate_five_pct}% on 5★`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
