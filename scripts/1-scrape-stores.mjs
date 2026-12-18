#!/usr/bin/env node
/**
 * 1-scrape-stores.mjs
 * Discovers 100% of HealthKart India physical stores from the official
 * stores.healthkart.com sitemap, extracts store metadata + Google Place IDs + CID URLs,
 * and enriches every store with live Google Places API (New) rating, review count,
 * and operational status.
 *
 * Usage:
 *   node --env-file=.env scripts/1-scrape-stores.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const SNAPSHOTS_DIR = path.join(DATA_DIR, 'snapshots');
fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });

const SNAPSHOT_DATE = process.env.SNAPSHOT_DATE || new Date().toISOString().slice(0, 10);
const GOOGLE_KEY = (process.env.GOOGLE_PLACES_API_KEY || '').trim();
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchWithRetry(url, opts = {}, retries = 3) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { 'User-Agent': UA, ...(opts.headers || {}) },
        signal: AbortSignal.timeout(20000),
      });
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr || new Error(`Failed to fetch ${url}`);
}

async function runPool(items, concurrency, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

function cleanText(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeState(raw) {
  const s = cleanText(raw).replace(/^Sports Nutrition Store in\s*/i, '').trim();
  const map = {
    'delhi': 'Delhi',
    'new delhi': 'Delhi',
    'delhi ncr': 'Delhi',
    'nct of delhi': 'Delhi',
    'jammu and kashmir': 'Jammu & Kashmir',
    'jammu & kashmir': 'Jammu & Kashmir',
    'tamil nadu': 'Tamil Nadu',
    'uttar pradesh': 'Uttar Pradesh',
    'madhya pradesh': 'Madhya Pradesh',
    'andhra pradesh': 'Andhra Pradesh',
    'himachal pradesh': 'Himachal Pradesh',
    'west bengal': 'West Bengal',
    'chandigarh': 'Chandigarh',
    'keralam': 'Kerala',
  };
  return map[s.toLowerCase()] || s;
}

function normalizeCity(raw) {
  const s = cleanText(raw).replace(/^Sports Nutrition Store in\s*/i, '').trim();
  const map = {
    'bangalore': 'Bengaluru',
    'bengaluru': 'Bengaluru',
    'benguluru': 'Bengaluru',
    'gurgaon': 'Gurugram',
    'gurugram': 'Gurugram',
    'new delhi': 'New Delhi',
    'delhi': 'New Delhi',
    'panjim': 'Panaji',
    'panaji': 'Panaji',
    'calcutta': 'Kolkata',
    'bombay': 'Mumbai',
    'trivandrum': 'Thiruvananthapuram',
    'cochin': 'Kochi',
    'ernakulam': 'Kochi',
    'baroda': 'Vadodara',
    'mysore': 'Mysuru',
    'mangalore': 'Mangaluru',
    'allahabad': 'Prayagraj',
    'pondicherry': 'Puducherry',
    'secunderabad': 'Hyderabad',
    'rangareddy': 'Hyderabad',
    'medchal malkajgiri': 'Hyderabad',
    'navi mumbai': 'Navi Mumbai',
    'greater noida': 'Greater Noida',
    'gautam buddha nagar': 'Greater Noida',
    'mohali': 'Mohali',
    'sahibzada ajit singh nagar': 'Mohali',
    'faizabad': 'Ayodhya',
  };
  return map[s.toLowerCase()] || s;
}

function parseCityStateFromGoogleAddress(gAddr) {
  if (!gAddr) return { city: '', state: '' };
  // Format: "... , City, State 500034, India"
  const m = gAddr.match(/,\s*([^,]+),\s*([A-Za-z &]+?)\s+\d{6},\s*India$/i);
  if (m) {
    return { city: normalizeCity(m[1]), state: normalizeState(m[2]) };
  }
  return { city: '', state: '' };
}

function parseStorePage(url, html) {
  const idMatch = url.match(/-(\d+)\/Home$/i);
  const locatorId = idMatch ? idMatch[1] : null;
  const storeCode = locatorId ? `HK-${locatorId}` : null;

  let breadcrumb = null;
  let localBusiness = null;
  const ldBlocks = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)];
  for (const m of ldBlocks) {
    try {
      const parsed = JSON.parse(m[1]);
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const obj of arr) {
        if (obj['@type'] === 'BreadcrumbList') breadcrumb = obj;
        if (obj['@type'] === 'LocalBusiness' || obj['@type'] === 'Store') localBusiness = obj;
      }
    } catch {
      // ignore malformed block
    }
  }

  const bcItems = breadcrumb?.itemListElement || [];
  const stateRaw = bcItems[1]?.item?.name || '';
  const cityRaw = bcItems[2]?.item?.name || '';
  const localityRaw = bcItems[3]?.item?.name || '';
  const storeNameRaw = bcItems[4]?.item?.name || localBusiness?.name || '';

  const addrObj = Array.isArray(localBusiness?.address) ? localBusiness.address[0] : (localBusiness?.address || {});
  const state = normalizeState(stateRaw || addrObj.addressRegion || '');
  const city = normalizeCity(cityRaw || addrObj.addressRegion || '');
  const locality = cleanText(localityRaw.replace(/^Sports Nutrition Store in\s+/i, '') || addrObj.addressLocality || '');
  const name = cleanText(storeNameRaw) || `HealthKart - ${locality || city}`;

  const streetAddress = cleanText(addrObj.streetAddress || '');
  const postalCode = cleanText(addrObj.postalCode || '');
  const fullAddress = [streetAddress, locality, city, state, postalCode].filter(Boolean).join(', ');

  const lat = localBusiness?.geo?.latitude != null ? Number(localBusiness.geo.latitude) : null;
  const lng = localBusiness?.geo?.longitude != null ? Number(localBusiness.geo.longitude) : null;

  const agg = localBusiness?.aggregateRating || {};
  const locatorRating = agg.ratingValue != null ? Number(agg.ratingValue) : null;
  const locatorReviews = agg.reviewCount != null ? Number(agg.reviewCount) : (agg.ratingCount != null ? Number(agg.ratingCount) : null);

  const placeIdMatch = html.match(/ChIJ[A-Za-z0-9_-]{20,35}/);
  const placeId = placeIdMatch ? placeIdMatch[0] : null;
  const cidMatch = html.match(/https?:\/\/(?:www\.)?maps\.google\.com\/maps\?cid=\d+/i);
  const mapsUrl = cidMatch ? cidMatch[0] : (placeId ? `https://www.google.com/maps/place/?q=place_id:${placeId}` : null);

  return {
    store_code: storeCode,
    locator_id: locatorId,
    name,
    state,
    city,
    locality,
    address: fullAddress,
    pincode: postalCode || null,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
    locator_url: url,
    place_id: placeId,
    google_maps_url: mapsUrl,
    locator_rating: Number.isFinite(locatorRating) ? locatorRating : null,
    locator_review_count: Number.isFinite(locatorReviews) ? locatorReviews : null,
  };
}

async function enrichViaGooglePlaces(store) {
  if (!GOOGLE_KEY) return store;

  // 1. Direct lookup by place_id
  if (store.place_id) {
    try {
      const res = await fetchWithRetry(
        `https://places.googleapis.com/v1/places/${encodeURIComponent(store.place_id)}`,
        {
          headers: {
            'X-Goog-Api-Key': GOOGLE_KEY,
            'X-Goog-FieldMask': 'id,displayName,rating,userRatingCount,businessStatus,googleMapsUri,formattedAddress',
          },
        }
      );
      if (res.ok) {
        const d = await res.json();
        return {
          ...store,
          place_id: d.id || store.place_id,
          google_display_name: d.displayName?.text || null,
          google_formatted_address: d.formattedAddress || null,
          google_maps_url: d.googleMapsUri || store.google_maps_url,
          google_rating: typeof d.rating === 'number' ? d.rating : store.locator_rating,
          google_review_count: typeof d.userRatingCount === 'number' ? d.userRatingCount : store.locator_review_count,
          business_status: d.businessStatus || 'UNKNOWN',
          places_enriched: true,
        };
      }
    } catch {
      // fall through to text search
    }
  }

  // 2. Fallback text search if place_id missing or lookup failed
  try {
    const query = `HealthKart ${store.locality || ''} ${store.city || ''} ${store.pincode || ''}`.replace(/\s+/g, ' ').trim();
    const body = { textQuery: query, maxResultCount: 1 };
    if (store.lat != null && store.lng != null) {
      body.locationBias = { circle: { center: { latitude: store.lat, longitude: store.lng }, radius: 1500.0 } };
    }
    const res = await fetchWithRetry('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': GOOGLE_KEY,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.rating,places.userRatingCount,places.businessStatus,places.googleMapsUri,places.formattedAddress',
      },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      const data = await res.json();
      const d = data.places?.[0];
      if (d && /healthkart|health kart/i.test(d.displayName?.text || '')) {
        return {
          ...store,
          place_id: d.id || store.place_id,
          google_display_name: d.displayName?.text || null,
          google_formatted_address: d.formattedAddress || null,
          google_maps_url: d.googleMapsUri || store.google_maps_url,
          google_rating: typeof d.rating === 'number' ? d.rating : store.locator_rating,
          google_review_count: typeof d.userRatingCount === 'number' ? d.userRatingCount : store.locator_review_count,
          business_status: d.businessStatus || 'UNKNOWN',
          places_enriched: true,
        };
      }
    }
  } catch {
    // ignore
  }

  return {
    ...store,
    google_rating: store.locator_rating,
    google_review_count: store.locator_review_count,
    business_status: 'UNVERIFIED',
    places_enriched: false,
  };
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Number(((s[m - 1] + s[m]) / 2).toFixed(2));
}

async function main() {
  console.log('[1-scrape-stores] Fetching stores.healthkart.com/sitemap.xml...');
  const idxRes = await fetchWithRetry('https://stores.healthkart.com/sitemap.xml');
  const idxXml = await idxRes.text();
  const citySitemaps = [...idxXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  console.log(`[1-scrape-stores] Found ${citySitemaps.length} city sitemaps.`);

  const storeHomeUrls = new Set();
  await runPool(citySitemaps, 10, async (loc) => {
    try {
      const res = await fetchWithRetry(loc);
      const buf = Buffer.from(await res.arrayBuffer());
      const xml = loc.endsWith('.gz') ? zlib.gunzipSync(buf).toString('utf8') : buf.toString('utf8');
      for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
        const u = m[1].trim();
        if (/\/Home$/i.test(u)) storeHomeUrls.add(u);
      }
    } catch (err) {
      console.warn(`  [warn] Failed city sitemap ${loc}: ${err.message}`);
    }
  });

  const urls = [...storeHomeUrls].sort();
  console.log(`[1-scrape-stores] Found ${urls.length} unique store /Home URLs. Scraping store metadata...`);

  let parsedCount = 0;
  const rawStores = await runPool(urls, 12, async (url) => {
    try {
      const res = await fetchWithRetry(url);
      if (!res.ok) return null;
      const html = await res.text();
      const s = parseStorePage(url, html);
      parsedCount++;
      if (parsedCount % 50 === 0) console.log(`  ...parsed ${parsedCount}/${urls.length} locator pages`);
      return s;
    } catch (err) {
      console.warn(`  [warn] Failed store page ${url}: ${err.message}`);
      return null;
    }
  });

  const validStores = rawStores.filter(Boolean);
  console.log(`[1-scrape-stores] Parsed ${validStores.length}/${urls.length} store pages (${validStores.filter((s) => s.place_id).length} already have Google Place IDs).`);

  console.log('[1-scrape-stores] Enriching with live Google Places API (New)...');
  let enrichedCount = 0;
  const enriched = await runPool(validStores, 12, async (s) => {
    const out = await enrichViaGooglePlaces(s);
    enrichedCount++;
    if (enrichedCount % 50 === 0) console.log(`  ...enriched ${enrichedCount}/${validStores.length} stores`);
    return out;
  });

  // Deduplicate by place_id and repair any blank/malformed city/state from Google formatted address
  const byPlaceId = new Map();
  const deduped = [];
  let dupesRemoved = 0;
  for (const s of enriched) {
    if (s.place_id) {
      if (byPlaceId.has(s.place_id)) {
        dupesRemoved++;
        continue;
      }
      byPlaceId.set(s.place_id, s);
    }
    const parsed = parseCityStateFromGoogleAddress(s.google_formatted_address);
    const city = normalizeCity(s.city) || parsed.city || 'Unknown';
    const state = normalizeState(s.state) || parsed.state || 'Unknown';
    deduped.push({ ...s, city, state });
  }

  // Flag operational vs permanently closed
  const operational = deduped.filter((s) => s.business_status !== 'CLOSED_PERMANENTLY');
  const closed = deduped.filter((s) => s.business_status === 'CLOSED_PERMANENTLY');

  const ratings = operational.map((s) => s.google_rating).filter((x) => typeof x === 'number' && x > 0);
  const totalReviews = operational.reduce((acc, s) => acc + (s.google_review_count || 0), 0);
  const cities = new Set(operational.map((s) => s.city).filter(Boolean));
  const states = new Set(operational.map((s) => s.state).filter(Boolean));

  const payload = {
    meta: {
      snapshot_date: SNAPSHOT_DATE,
      pulled_at: new Date().toISOString(),
      source: 'stores.healthkart.com sitemap + Google Places API (New)',
      city_sitemaps_count: citySitemaps.length,
      locator_pages_found: urls.length,
      locator_pages_parsed: validStores.length,
      duplicate_place_ids_removed: dupesRemoved,
      closed_permanently_excluded: closed.length,
      active_stores: operational.length,
      stores_with_place_id: operational.filter((s) => s.place_id).length,
      stores_with_google_rating: ratings.length,
      cities_count: cities.size,
      states_count: states.size,
      overall_median_rating: median(ratings),
      overall_mean_rating: ratings.length ? Number((ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(2)) : null,
      total_google_review_count: totalReviews,
    },
    stores: operational,
    closed_stores: closed,
  };

  const datedPath = path.join(SNAPSHOTS_DIR, `stores-${SNAPSHOT_DATE}.json`);
  const latestPath = path.join(DATA_DIR, 'stores-latest.json');
  fs.writeFileSync(datedPath, JSON.stringify(payload, null, 2));
  fs.writeFileSync(latestPath, JSON.stringify(payload, null, 2));

  console.log('\n=== HealthKart Store Census Summary ===');
  console.log(JSON.stringify(payload.meta, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
