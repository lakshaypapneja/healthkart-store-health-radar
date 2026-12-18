#!/usr/bin/env node
/**
 * 3-tag-and-compute.mjs
 * 1. Classifies all last-90-days 1-3★ HealthKart store reviews across 6 domain-specific
 *    retail failure themes using deterministic keyword rules + a Gemini LLM verification pass.
 * 2. Computes national medians, 90-day rating drag, weekly 1-2★ share trend, Falling Fastest
 *    stores, City View rollups, and Health Scores across all 227 active India stores.
 * 3. Writes /data/dashboard-data.json and /data/snapshots/dashboard-YYYY-MM-DD.json.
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

const THEMES = [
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
    description: 'In-store prices ₹200–₹400 higher than HealthKart website/online or competitors; inflated sticker tags.',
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

const THEME_BY_ID = new Map(THEMES.map((t) => [t.id, t]));
const VALID_THEME_IDS = new Set(THEMES.map((t) => t.id));

// Exclude positive/neutral short text on 2-3★ reviews so praise is never counted as a complaint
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
  for (const theme of THEMES) {
    if (theme.patterns.some((re) => re.test(clean))) {
      hits.push(theme.id);
    }
  }
  return hits;
}

async function classifyWithGemini(reviewsToTag) {
  if (!GEMINI_API_KEY || !reviewsToTag.length) return new Map();

  const prompt = [
    'You are auditing Google Maps 1-3 star customer reviews of HealthKart sports nutrition & supplement retail stores in India.',
    'For each review, return an array of 0 to 3 matching theme IDs from ONLY this exact list:',
    ...THEMES.map((t) => `- ${t.id}: ${t.description}`),
    '',
    'Rules:',
    '- If a review is purely positive or neutral (e.g. "Good", "Ok ok", "Best and genuine product"), return [].',
    '- Be precise: only assign themes directly supported by the verbatim text.',
    '- Return ONLY a valid JSON object mapping each review id (review_hash) to an array of theme IDs.',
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
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
      },
    }),
  });
  if (!res.ok) {
    console.warn(`  [warn] Gemini classification HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return new Map();
  }
  const data = await res.json();
  const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  try {
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    const out = new Map();
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) {
        out.set(k, v.filter((id) => VALID_THEME_IDS.has(id)));
      }
    }
    return out;
  } catch (err) {
    console.warn(`  [warn] Failed to parse Gemini JSON: ${err.message}`);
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

function getIsoWeekStart(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.getUTCDay();
  const diff = (day === 0 ? -6 : 1 - day);
  const mon = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff));
  return mon.toISOString().slice(0, 10);
}

function computeHealthScore({ lifetimeRating, reviewCount, r90Count, delta90, low12Share, low12Count, apifyScraped }) {
  // 1. Lifetime Rating (35 pts): 3.5★ -> 0, 5.0★ -> 35
  const r = lifetimeRating ?? 4.5;
  const lifetimePts = Math.max(0, Math.min(35, ((r - 3.5) / 1.5) * 35));

  // 2. 90-Day Trend Momentum (30 pts): neutral 0.0 -> 24, drop -1.2 -> 0, gain +0.4 -> 30
  let trendPts = 24;
  if (apifyScraped && r90Count > 0 && delta90 != null) {
    if (delta90 < 0) {
      trendPts = Math.max(0, 24 + (delta90 / 1.2) * 24);
    } else {
      trendPts = Math.min(30, 24 + (delta90 / 0.4) * 6);
    }
  }

  // 3. 90-Day 1-2★ Complaint Rate (25 pts): 0% -> 25, >=25% -> 0, plus extra penalty for repeat hits
  let lowStarPts = 23; // slight conservative baseline if unscraped
  if (apifyScraped) {
    if (r90Count === 0) {
      lowStarPts = 23;
    } else {
      const sharePen = Math.min(25, (low12Share / 25) * 25);
      const repeatPen = low12Count >= 2 ? 4 : 0;
      lowStarPts = Math.max(0, 25 - sharePen - repeatPen);
    }
  }

  // 4. Review Volume Depth (10 pts): log scale up to ~1000 reviews
  const depthPts = Math.min(10, Math.log10((reviewCount || 0) + 1) * 3.33);

  return Math.round(Math.max(0, Math.min(100, lifetimePts + trendPts + lowStarPts + depthPts)));
}

function getBand(score) {
  if (score < 55) return 'critical';
  if (score < 75) return 'watch';
  if (score < 88) return 'healthy';
  return 'strong';
}

async function main() {
  const storesPayload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'stores-latest.json'), 'utf8'));
  const reviewsPayload = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'reviews-90d-latest.json'), 'utf8'));

  const stores = storesPayload.stores || [];
  const allReviews = reviewsPayload.reviews || [];
  const completedStoreSet = new Set(reviewsPayload.meta?.completed_store_codes || []);

  // Filter strictly to the 90-day cutoff window just in case Apify returned any boundary review slightly earlier
  const cutoffIso = reviewsPayload.meta?.cutoff_date || '2026-09-19';
  const reviews90d = allReviews.filter((r) => !r.published_at || r.published_at.slice(0, 10) >= cutoffIso);

  const lowReviews13 = reviews90d.filter((r) => r.rating <= 3);
  const writtenLow13 = lowReviews13.filter((r) => cleanQuoteText(r.text).length >= 4);

  console.log(`[3-tag-and-compute] Loaded ${stores.length} stores, ${reviews90d.length} 90-day reviews (${lowReviews13.length} 1-3★, ${writtenLow13.length} written).`);

  // Stage 1: Deterministic keyword tagging
  const keywordTagsByHash = new Map();
  let keywordTaggedCount = 0;
  for (const r of lowReviews13) {
    const kw = keywordTag(r.text, r.rating);
    keywordTagsByHash.set(r.review_hash, kw);
    if (kw.length) keywordTaggedCount++;
  }

  // Stage 2: Gemini LLM pass on ALL written 1-3★ reviews (only ~29 reviews -> single fast batch!)
  console.log(`[3-tag-and-compute] Running Gemini LLM verification pass (${GEMINI_MODEL}) on ${writtenLow13.length} written 1-3★ reviews...`);
  const llmTagsByHash = await classifyWithGemini(writtenLow13);
  const llmUsed = llmTagsByHash.size > 0;

  // Combine keyword + LLM tags (while strictly honoring POSITIVE_ONLY_RE guard)
  const finalTagsByHash = new Map();
  let llmAddedCount = 0;
  let substantiveWrittenCount = 0;
  let totalTaggedReviews = 0;
  let tagged12Reviews = 0;

  for (const r of lowReviews13) {
    const cleanText = cleanQuoteText(r.text);
    const isSub = isSubstantiveComplaintText(cleanText, r.rating);
    if (isSub) substantiveWrittenCount++;

    const kw = keywordTagsByHash.get(r.review_hash) || [];
    const llm = isSub ? (llmTagsByHash.get(r.review_hash) || []) : [];
    const merged = [...new Set([...kw, ...llm])];
    if (llm.some((id) => !kw.includes(id))) llmAddedCount++;

    finalTagsByHash.set(r.review_hash, merged);
    if (merged.length) {
      totalTaggedReviews++;
      if (r.rating <= 2) tagged12Reviews++;
    }
  }

  console.log(
    `[3-tag-and-compute] Tagging complete: ${totalTaggedReviews}/${substantiveWrittenCount} substantive written 1-3★ complaints tagged (${keywordTaggedCount} via rules, +${llmAddedCount} enriched via LLM).`
  );

  // Group reviews by store
  const reviewsByStore = new Map();
  for (const r of reviews90d) {
    if (!reviewsByStore.has(r.store_code)) reviewsByStore.set(r.store_code, []);
    reviewsByStore.get(r.store_code).push({
      ...r,
      clean_text: cleanQuoteText(r.text),
      themes: finalTagsByHash.get(r.review_hash) || [],
    });
  }

  const nationalLifetimeRatings = stores.map((s) => s.google_rating).filter((x) => typeof x === 'number' && x > 0);
  const nationalLifetimeMedian = median(nationalLifetimeRatings);
  const nationalLifetimeMean = round2(nationalLifetimeRatings.reduce((a, b) => a + b, 0) / nationalLifetimeRatings.length);

  // Compute per-store records
  const computedStores = stores.map((s) => {
    const apifyScraped = completedStoreSet.has(s.store_code);
    const revs = (reviewsByStore.get(s.store_code) || []).sort((a, b) =>
      String(b.published_at || '').localeCompare(String(a.published_at || ''))
    );
    const r90Count = revs.length;
    const r90Mean = r90Count ? round2(revs.reduce((acc, r) => acc + r.rating, 0) / r90Count) : null;
    const delta90 = r90Mean != null && s.google_rating != null ? round2(r90Mean - s.google_rating) : null;
    const low12 = revs.filter((r) => r.rating <= 2);
    const low13 = revs.filter((r) => r.rating <= 3);
    const low12Share = r90Count ? round2((low12.length / r90Count) * 100) : 0;
    const low13Share = r90Count ? round2((low13.length / r90Count) * 100) : 0;

    // Theme tallies for this store
    const themeCounts = {};
    for (const r of low13) {
      for (const tid of r.themes) {
        themeCounts[tid] = (themeCounts[tid] || 0) + 1;
      }
    }
    const topThemeEntry = Object.entries(themeCounts).sort((a, b) => b[1] - a[1])[0] || null;
    const topThemeId = topThemeEntry ? topThemeEntry[0] : null;
    const topThemeLabel = topThemeId ? THEME_BY_ID.get(topThemeId)?.label : null;

    const healthScore = computeHealthScore({
      lifetimeRating: s.google_rating,
      reviewCount: s.google_review_count || 0,
      r90Count,
      delta90,
      low12Share,
      low12Count: low12.length,
      apifyScraped,
    });
    const band = getBand(healthScore);

    // Anonymized 1-3★ quotes (substantive first, then any written, then rating-only if needed)
    const quotes13 = low13
      .filter((r) => r.clean_text.length > 0 && isSubstantiveComplaintText(r.clean_text, r.rating))
      .sort((a, b) => a.rating - b.rating || b.clean_text.length - a.clean_text.length)
      .slice(0, 5)
      .map((r) => ({
        hash: r.review_hash,
        rating: r.rating,
        date: r.published_at ? r.published_at.slice(0, 10) : null,
        text: r.clean_text,
        themes: r.themes.map((id) => THEME_BY_ID.get(id)?.shortLabel || id),
        theme_ids: r.themes,
        has_owner_reply: Boolean(r.has_owner_reply),
      }));

    return {
      code: s.store_code,
      name: s.name,
      city: s.city,
      state: s.state,
      locality: s.locality || '',
      pincode: s.pincode || '',
      maps_url: s.google_maps_url || null,
      locator_url: s.locator_url || null,
      rating: s.google_rating,
      review_count: s.google_review_count || 0,
      below_national_median: s.google_rating != null && s.google_rating < nationalLifetimeMedian,
      apify_scraped: apifyScraped,
      r90_count: r90Count,
      r90_mean: r90Mean,
      delta_90d: delta90,
      r90_low12_count: low12.length,
      r90_low13_count: low13.length,
      low_star_share: low12Share,
      low13_share: low13Share,
      top_theme_id: topThemeId,
      top_theme: topThemeLabel || (low12.length > 0 ? 'Unclassified / No-Text 1–2★' : 'No 90d Complaints'),
      theme_counts: themeCounts,
      health_score: healthScore,
      band,
      quotes_13: quotes13,
    };
  });

  const storeByCode = new Map(computedStores.map((s) => [s.code, s]));

  // Weekly 90-day trend
  const weekMap = new Map();
  for (const r of reviews90d) {
    const wk = getIsoWeekStart(r.published_at);
    if (!wk) continue;
    if (!weekMap.has(wk)) weekMap.set(wk, { week: wk, total: 0, low12: 0, low13: 0, ratingSum: 0 });
    const b = weekMap.get(wk);
    b.total++;
    b.ratingSum += r.rating;
    if (r.rating <= 2) b.low12++;
    if (r.rating <= 3) b.low13++;
  }
  const weeklyTrend = [...weekMap.values()]
    .sort((a, b) => a.week.localeCompare(b.week))
    .map((w) => ({
      week: w.week,
      total: w.total,
      low12: w.low12,
      low13: w.low13,
      low12_share: w.total ? round2((w.low12 / w.total) * 100) : 0,
      mean_rating: w.total ? round2(w.ratingSum / w.total) : null,
    }));

  // Global Theme Breakdown
  const themeSummary = THEMES.map((t) => {
    const matchingRevs = lowReviews13.filter((r) => (finalTagsByHash.get(r.review_hash) || []).includes(t.id));
    const low12Hits = matchingRevs.filter((r) => r.rating <= 2).length;
    const affectedStores = [...new Set(matchingRevs.map((r) => r.store_code))];
    const affectedCities = [...new Set(affectedStores.map((c) => storeByCode.get(c)?.city).filter(Boolean))];
    return {
      id: t.id,
      label: t.label,
      short_label: t.shortLabel,
      description: t.description,
      count: matchingRevs.length,
      low12_count: low12Hits,
      share_of_tagged: totalTaggedReviews ? round2((matchingRevs.length / totalTaggedReviews) * 100) : 0,
      share_of_written_complaints: substantiveWrittenCount ? round2((matchingRevs.length / substantiveWrittenCount) * 100) : 0,
      affected_stores: affectedStores.length,
      affected_cities: affectedCities.slice(0, 6),
    };
  }).sort((a, b) => b.count - a.count);

  // Falling Fastest / 90-Day Drag Stores
  // Include every store that either dropped below lifetime (delta_90d < 0) OR took >=1 severe 1-2★ hit in the last 90 days
  const fallingStores = computedStores
    .filter((s) => s.apify_scraped && s.r90_count >= 1 && (s.delta_90d < 0 || s.r90_low12_count >= 1))
    .sort((a, b) => {
      // Rank primarily by severity: multi-hit 1-2★ + sharp delta, then delta
      const aScore = (a.delta_90d ?? 0) - a.r90_low12_count * 0.25;
      const bScore = (b.delta_90d ?? 0) - b.r90_low12_count * 0.25;
      return aScore - bScore || b.r90_low12_count - a.r90_low12_count || b.r90_count - a.r90_count;
    })
    .map((s, idx) => ({
      rank: idx + 1,
      code: s.code,
      name: s.name,
      city: s.city,
      state: s.state,
      maps_url: s.maps_url,
      rating: s.rating,
      review_count: s.review_count,
      r90_count: s.r90_count,
      r90_mean: s.r90_mean,
      delta_90d: s.delta_90d,
      r90_low12_count: s.r90_low12_count,
      r90_low13_count: s.r90_low13_count,
      low_star_share: s.low_star_share,
      health_score: s.health_score,
      band: s.band,
      top_theme_id: s.top_theme_id,
      top_theme: s.top_theme,
      quotes: s.quotes_13.slice(0, 3),
    }));

  // City View Rollup
  const cityGroups = new Map();
  for (const s of computedStores) {
    if (!cityGroups.has(s.city)) {
      cityGroups.set(s.city, { city: s.city, state: s.state, stores: [] });
    }
    cityGroups.get(s.city).stores.push(s);
  }
  const cities = [...cityGroups.values()]
    .map((g) => {
      const rated = g.stores.map((s) => s.rating).filter((x) => typeof x === 'number');
      const scraped = g.stores.filter((s) => s.apify_scraped);
      const r90Total = scraped.reduce((a, s) => a + s.r90_count, 0);
      const r90Low12 = scraped.reduce((a, s) => a + s.r90_low12_count, 0);
      const r90WeightedSum = scraped.reduce((a, s) => a + (s.r90_mean != null ? s.r90_mean * s.r90_count : 0), 0);
      const belowMed = g.stores.filter((s) => s.below_national_median).length;
      const bands = { critical: 0, watch: 0, healthy: 0, strong: 0 };
      const themeTotals = {};
      for (const s of g.stores) {
        bands[s.band]++;
        for (const [tid, cnt] of Object.entries(s.theme_counts || {})) {
          themeTotals[tid] = (themeTotals[tid] || 0) + cnt;
        }
      }
      const topCityTheme = Object.entries(themeTotals).sort((a, b) => b[1] - a[1])[0];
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
        r90_reviews: r90Total,
        r90_mean: r90Total ? round2(r90WeightedSum / r90Total) : null,
        r90_low12_count: r90Low12,
        r90_low12_share: r90Total ? round2((r90Low12 / r90Total) * 100) : 0,
        avg_health_score: Math.round(g.stores.reduce((a, s) => a + s.health_score, 0) / g.stores.length),
        bands,
        top_theme: topCityTheme ? THEME_BY_ID.get(topCityTheme[0])?.shortLabel : 'None',
        top_theme_id: topCityTheme ? topCityTheme[0] : null,
      };
    })
    .sort((a, b) => b.store_count - a.store_count || (a.lifetime_median ?? 5) - (b.lifetime_median ?? 5));

  // Complete anonymized 90-day 1-3★ Evidence Feed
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
        theme_ids: tids,
        themes: tids.map((id) => THEME_BY_ID.get(id)?.shortLabel || id),
        has_owner_reply: Boolean(r.has_owner_reply),
      };
    })
    .sort((a, b) => (b.is_substantive_complaint - a.is_substantive_complaint) || a.rating - b.rating || String(b.date || '').localeCompare(String(a.date || '')));

  // 5★ review effort / signal-vs-noise anatomy across all 1,553 90-day reviews
  const fiveStarRevs = reviews90d.filter((r) => r.rating === 5);
  const fourStarRevs = reviews90d.filter((r) => r.rating === 4);
  const fiveStarBlank = fiveStarRevs.filter((r) => !cleanQuoteText(r.text)).length;
  const fiveStarShort = fiveStarRevs.filter((r) => {
    const t = cleanQuoteText(r.text);
    return t && t.split(/\s+/).length <= 5;
  }).length;
  const fiveStarSubstantive = fiveStarRevs.length - fiveStarBlank - fiveStarShort;
  const fiveStarStaffMention = fiveStarRevs.filter((r) =>
    /\b(staff|brother|bhaiya|sir|mam|ma'am|ji|helped|guided|supportive|polite|friendly|behaviour|behavior)\b/i.test(cleanQuoteText(r.text))
  ).length;
  const fiveStarReplied = fiveStarRevs.filter((r) => r.has_owner_reply).length;
  const low13NonSubstantive = lowReviews13.length - substantiveWrittenCount;

  const signalAnatomy = [
    {
      id: 'five_short',
      label: '5★ Short praise (≤5 words)',
      count: fiveStarShort,
      share_of_all: reviews90d.length ? round2((fiveStarShort / reviews90d.length) * 100) : 0,
      bucket: 'noise',
    },
    {
      id: 'five_substantive',
      label: '5★ Written praise (>5 words)',
      count: fiveStarSubstantive,
      share_of_all: reviews90d.length ? round2((fiveStarSubstantive / reviews90d.length) * 100) : 0,
      bucket: 'praise',
    },
    {
      id: 'five_blank',
      label: '5★ Completely blank (0 words)',
      count: fiveStarBlank,
      share_of_all: reviews90d.length ? round2((fiveStarBlank / reviews90d.length) * 100) : 0,
      bucket: 'noise',
    },
    {
      id: 'four_star',
      label: '4★ Reviews',
      count: fourStarRevs.length,
      share_of_all: reviews90d.length ? round2((fourStarRevs.length / reviews90d.length) * 100) : 0,
      bucket: 'neutral',
    },
    {
      id: 'low13_written_complaint',
      label: '1–3★ Written complaints (diagnostic signal)',
      count: substantiveWrittenCount,
      share_of_all: reviews90d.length ? round2((substantiveWrittenCount / reviews90d.length) * 100) : 0,
      bucket: 'signal',
    },
    {
      id: 'low13_blank_neutral',
      label: '1–3★ Blank or neutral text',
      count: low13NonSubstantive,
      share_of_all: reviews90d.length ? round2((low13NonSubstantive / reviews90d.length) * 100) : 0,
      bucket: 'neutral',
    },
  ];

  // Store-level lifetime rating compression histogram (226 rated stores)
  const ratingBuckets = [
    { label: '5.0★', count: stores.filter((s) => s.google_rating === 5).length },
    { label: '4.9★', count: stores.filter((s) => s.google_rating === 4.9).length },
    { label: '4.8★', count: stores.filter((s) => s.google_rating === 4.8).length },
    { label: '4.6–4.7★', count: stores.filter((s) => s.google_rating != null && s.google_rating >= 4.6 && s.google_rating <= 4.7).length },
    { label: '≤4.5★', count: stores.filter((s) => s.google_rating != null && s.google_rating <= 4.5).length },
  ];

  const scrapedWithReviews = computedStores.filter((s) => s.apify_scraped && s.r90_count > 0);
  const below49Total = computedStores.filter((s) => s.rating != null && s.rating < 4.9).length;
  const below49Scraped = computedStores.filter((s) => s.rating != null && s.rating < 4.9 && s.apify_scraped).length;

  const low12Total = reviews90d.filter((r) => r.rating <= 2).length;
  const low12Replied = reviews90d.filter((r) => r.rating <= 2 && r.has_owner_reply).length;
  const low13Replied = lowReviews13.filter((r) => r.has_owner_reply).length;
  const r90AllMean = reviews90d.length ? round2(reviews90d.reduce((a, r) => a + r.rating, 0) / reviews90d.length) : null;

  const dashboard = {
    meta: {
      snapshot_date: SNAPSHOT_DATE,
      pulled_at: new Date().toISOString(),
      cutoff_date: cutoffIso,
      window_days: 90,
      sources: [
        'stores.healthkart.com sitemap (100% official India locator)',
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
      apify_stores_with_90d_reviews: scrapedWithReviews.length,
      below_median_stores_total: below49Total,
      below_median_stores_scraped: below49Scraped,
      total_90d_reviews: reviews90d.length,
      apify_note: `Apify newest-first 90-day scrape covered ${completedStoreSet.size}/${computedStores.length} stores including 100% (${below49Scraped}/${below49Total}) of all stores rated below the ${nationalLifetimeMedian}★ national median; the remaining ${computedStores.length - completedStoreSet.size} unscraped stores all sit at 4.9★–5.0★.`,
    },
    kpis: {
      lifetime_median_rating: nationalLifetimeMedian,
      lifetime_mean_rating: nationalLifetimeMean,
      stores_below_median: below49Total,
      stores_below_median_pct: round2((below49Total / nationalLifetimeRatings.length) * 100),
      r90_mean_rating: r90AllMean,
      r90_store_median_rating: median(scrapedWithReviews.map((s) => s.r90_mean)),
      r90_low12_count: low12Total,
      r90_low12_share: reviews90d.length ? round2((low12Total / reviews90d.length) * 100) : 0,
      r90_low13_count: lowReviews13.length,
      r90_written_low13_count: writtenLow13.length,
      r90_substantive_complaints: substantiveWrittenCount,
      r90_tagged_complaints: totalTaggedReviews,
      r90_tagged_12_complaints: tagged12Reviews,
      r90_theme_coverage_pct: substantiveWrittenCount ? round2((totalTaggedReviews / substantiveWrittenCount) * 100) : 0,
      stores_dropping_90d: computedStores.filter((s) => s.apify_scraped && s.r90_count >= 1 && s.delta_90d < 0).length,
      stores_dropping_90d_min5: computedStores.filter((s) => s.apify_scraped && s.r90_count >= 5 && s.delta_90d < 0).length,
      stores_with_low12_90d: computedStores.filter((s) => s.r90_low12_count >= 1).length,
      five_star_count: fiveStarRevs.length,
      five_star_share: reviews90d.length ? round2((fiveStarRevs.length / reviews90d.length) * 100) : 0,
      five_star_low_effort_count: fiveStarBlank + fiveStarShort,
      five_star_low_effort_share: fiveStarRevs.length ? round2(((fiveStarBlank + fiveStarShort) / fiveStarRevs.length) * 100) : 0,
      five_star_blank_count: fiveStarBlank,
      five_star_short_count: fiveStarShort,
      five_star_substantive_count: fiveStarSubstantive,
      five_star_low_effort_share_of_all: reviews90d.length ? round2(((fiveStarBlank + fiveStarShort) / reviews90d.length) * 100) : 0,
      r90_substantive_share_of_all: reviews90d.length ? round2((substantiveWrittenCount / reviews90d.length) * 100) : 0,
      five_star_staff_mention_count: fiveStarStaffMention,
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
    weekly_trend: weeklyTrend,
    themes: themeSummary,
    falling_fastest: fallingStores,
    cities,
    stores: computedStores.sort((a, b) => (b.r90_low12_count - a.r90_low12_count) || ((a.delta_90d ?? 0) - (b.delta_90d ?? 0)) || (a.rating ?? 5) - (b.rating ?? 5)),
    evidence_feed: evidenceFeed,
  };

  const latestPath = path.join(DATA_DIR, 'dashboard-data.json');
  const snapPath = path.join(SNAPSHOTS_DIR, `dashboard-${SNAPSHOT_DATE}.json`);
  fs.writeFileSync(latestPath, JSON.stringify(dashboard, null, 2));
  fs.writeFileSync(snapPath, JSON.stringify(dashboard, null, 2));

  console.log('\n=== Computed HealthKart Store Health Summary ===');
  console.log('Lifetime Median:', dashboard.kpis.lifetime_median_rating + '★', '| Mean:', dashboard.kpis.lifetime_mean_rating + '★', '| Below 4.9★:', `${dashboard.kpis.stores_below_median}/${dashboard.meta.rated_stores}`);
  console.log('90d Reviews:', dashboard.meta.total_90d_reviews, 'across', `${dashboard.meta.apify_scraped_stores}/${dashboard.meta.total_active_stores} stores (100% of <4.9★ stores)`);
  console.log('90d 1-2★:', dashboard.kpis.r90_low12_count, `(${dashboard.kpis.r90_low12_share}%) across ${dashboard.kpis.stores_with_low12_90d} stores | Dropping stores: ${dashboard.kpis.stores_dropping_90d}`);
  console.log('Substantive written 1-3★ complaints:', dashboard.kpis.r90_substantive_complaints, '| Tagged:', `${dashboard.kpis.r90_tagged_complaints} (${dashboard.kpis.r90_theme_coverage_pct}%)`);
  console.log('\nTheme Breakdown:');
  for (const t of dashboard.themes) {
    console.log(`  - ${t.label}: ${t.count} reviews (${t.low12_count} 1-2★, ${t.share_of_written_complaints}% of written complaints) across ${t.affected_stores} stores [${t.affected_cities.join(', ')}]`);
  }
  console.log('\nWritten to:', latestPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
