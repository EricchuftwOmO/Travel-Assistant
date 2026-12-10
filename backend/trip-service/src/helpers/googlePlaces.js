// Client for Google Places API (New). The key stays here on the server; the browser only
// talks to this service. Docs: https://developers.google.com/maps/documentation/places/web-service
//
// Google bills by the fields requested, so every call sends a field mask with only what the app shows.
//
// Reliability:
//   - Time budget: a call to Google may take PLACES_TIMEOUT_MS in all (default 4 s, under the gateway's 5 s to
//     this service), and each attempt at most PLACES_ATTEMPT_TIMEOUT_MS (default 2 s).
//   - Retries: a failure that may pass on another try (no answer, a timeout, 429, a 5xx) is retried up to
//     PLACES_RETRIES times (default 2) with exponential backoff and jitter (PLACES_RETRY_DELAY_MS, default
//     250 ms: about 250 ms, then 500 ms), while the budget lasts. A definite answer (400, 401, 403, 404) is not.
//   - Fallback: nearby searches and locate keep their last answer. When Google still fails, that answer is used
//     even if it is older than the 5-minute cache time (up to a day), instead of an error.

const ApiError = require('./ApiError');

const BASE_URL = 'https://places.googleapis.com/v1';
const numberFromEnv = (name, fallback) => {
  const value = Number(process.env[name]);
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(value) && value >= 0 ? value : fallback;
};
const BUDGET_MS = numberFromEnv('PLACES_TIMEOUT_MS', 4000);
const ATTEMPT_TIMEOUT_MS = numberFromEnv('PLACES_ATTEMPT_TIMEOUT_MS', 2000);
const RETRIES = numberFromEnv('PLACES_RETRIES', 2);
const RETRY_DELAY_MS = numberFromEnv('PLACES_RETRY_DELAY_MS', 250);
const MIN_ATTEMPT_MS = 300; // no new attempt with less time than this left
const CACHE_TTL_MS = numberFromEnv('PLACES_CACHE_TTL_MS', 5 * 60 * 1000);
const STALE_MAX_MS = 24 * 60 * 60 * 1000; // the oldest answer the fallback still uses
const CACHE_MAX_ENTRIES = 500;

const apiKey = () => process.env.GOOGLE_PLACES_API_KEY || '';
const isConfigured = () => Boolean(apiKey());

// The app's categories and the Google place types each one searches for.
const CATEGORY_TYPES = {
  attraction: ['tourist_attraction'],
  food: ['restaurant', 'cafe'],
  museum: ['museum', 'art_gallery'],
  nature: ['park', 'national_park'],
  shopping: ['shopping_mall', 'department_store'],
};
const CATEGORIES = Object.keys(CATEGORY_TYPES);

// Google matches a type anywhere in a place's list, so a department store with a cafe inside counts
// as "cafe". These primary types are excluded so each category shows what it says.
const NOT_FOR_TRAVEL = ['hotel', 'lodging'];
const EXCLUDED_PRIMARY_TYPES = {
  all: NOT_FOR_TRAVEL,
  attraction: NOT_FOR_TRAVEL,
  food: [...NOT_FOR_TRAVEL, 'department_store', 'shopping_mall', 'movie_theater', 'supermarket', 'grocery_store', 'convenience_store'],
  museum: NOT_FOR_TRAVEL,
  nature: NOT_FOR_TRAVEL,
  shopping: NOT_FOR_TRAVEL,
};

// The other way: a Google place's types -> one of the app's categories (its primary type first).
const categoryOf = (types = [], primaryType) => {
  const primary = CATEGORIES.find((category) => CATEGORY_TYPES[category].includes(primaryType));
  if (primary) return primary;
  for (const category of CATEGORIES) {
    if (CATEGORY_TYPES[category].some((type) => types.includes(type))) return category;
  }
  if (types.some((type) => /restaurant|food|cafe|bakery|bar$/.test(type))) return 'food';
  if (types.some((type) => /store|shop|market/.test(type))) return 'shopping';
  return 'attraction';
};

// A small in-memory cache, so panning back and forth over the same area does not call Google again.
// Expired answers are kept (the least recently stored go first once it is full) for the fallback below.
const cache = new Map();
const cached = async (key, load) => {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  try {
    const value = await load();
    cache.delete(key);
    if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value);
    cache.set(key, { value, storedAt: Date.now(), expires: Date.now() + CACHE_TTL_MS });
    return value;
  } catch (err) {
    // Fallback: Google failed even after the retries, so the last answer for the same search beats an error.
    if (!hit || Date.now() - hit.storedAt > STALE_MAX_MS) throw err;
    const minutes = Math.round((Date.now() - hit.storedAt) / 60000);
    console.warn(`[google-places] ${err.message}; using the answer from ${minutes} min ago for ${key.split('|')[0]}`);
    return hit.value;
  }
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Exponential backoff with jitter: about RETRY_DELAY_MS, then twice that, ... (each 75-125%), so clients that
// failed together do not all retry at the same moment.
const backoff = (attempt) => RETRY_DELAY_MS * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);

// One attempt. Returns { data } on success, or { error, retry } where retry says whether another try may help.
const attempt = async (path, { method, fieldMask, body, notFoundOk }, timeoutMs) => {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey(),
        'X-Goog-FieldMask': fieldMask,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = err.name === 'TimeoutError' ? `no answer in ${timeoutMs} ms` : 'no answer';
    return { reason, retry: true, error: new ApiError(502, 'Google Places did not respond') };
  }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return { data };

  const reason = data.error?.message || `status ${response.status}`;
  // An unknown or malformed place ID comes back as 404 or 400.
  if (notFoundOk && (response.status === 404 || response.status === 400)) return { data: null, reason };
  if (response.status === 403 || response.status === 401) {
    const error = new ApiError(502, 'Google Places rejected the API key (check that Places API (New) is enabled for it)');
    return { reason, retry: false, error };
  }
  if (response.status === 429) {
    const retryAfterMs = Number(response.headers?.get?.('retry-after')) * 1000 || 0;
    return { reason, retry: true, retryAfterMs, error: new ApiError(503, 'Google Places quota exceeded; try again later') };
  }
  return { reason, retry: response.status >= 500, error: new ApiError(502, 'Google Places request failed') };
};

// Calls Google with retries (see the top of this file). Resolves with the JSON body (null for a place ID that
// Google does not know, with notFoundOk), or rejects with an ApiError once no attempt is left.
const call = async (path, { method = 'GET', fieldMask, body, notFoundOk = false }) => {
  if (!isConfigured()) {
    throw new ApiError(503, 'Google Places is not configured on the server (GOOGLE_PLACES_API_KEY)');
  }
  const deadline = Date.now() + BUDGET_MS;
  for (let n = 1; ; n += 1) {
    const timeoutMs = Math.max(1, Math.min(ATTEMPT_TIMEOUT_MS, deadline - Date.now()));
    const result = await attempt(path, { method, fieldMask, body, notFoundOk }, timeoutMs);
    if (!result.error) {
      if (n > 1) console.log(`[google-places] ${method} ${path} worked on attempt ${n}`);
      return result.data;
    }
    // Logged for the developer; the client gets a short message without Google's details.
    console.error(`[google-places] ${method} ${path} failed (attempt ${n}): ${result.reason}`);
    const wait = Math.max(backoff(n), result.retryAfterMs || 0);
    if (!result.retry || n > RETRIES || Date.now() + wait + MIN_ATTEMPT_MS > deadline) throw result.error;
    await sleep(wait);
  }
};

// Google's place -> the shape this API returns.
const toPlace = (p) => ({
  googlePlaceId: p.id,
  name: p.displayName?.text || 'Unnamed place',
  address: p.formattedAddress || p.shortFormattedAddress || null,
  lat: p.location?.latitude ?? null,
  lng: p.location?.longitude ?? null,
  category: categoryOf(p.types, p.primaryType),
  type: p.primaryTypeDisplayName?.text || null,
  rating: p.rating ?? null,
  ratingCount: p.userRatingCount ?? null,
});

const LIST_FIELDS = [
  'places.id',
  'places.displayName',
  'places.shortFormattedAddress',
  'places.location',
  'places.types',
  'places.primaryType',
  'places.primaryTypeDisplayName',
  'places.rating',
  'places.userRatingCount',
].join(',');

// Popular places of a category within a circle (the visible map area).
const searchNearby = ({ lat, lng, radius, category, language }) => {
  // Rounded to ~100 m and the radius to 10%, so tiny map moves reuse the cached answer.
  const key = ['nearby', lat.toFixed(3), lng.toFixed(3), Math.round(Math.log(radius) * 10), category || 'all', language].join('|');
  return cached(key, async () => {
    const includedTypes = category ? CATEGORY_TYPES[category] : CATEGORIES.flatMap((c) => CATEGORY_TYPES[c]);
    const data = await call('/places:searchNearby', {
      method: 'POST',
      fieldMask: LIST_FIELDS,
      body: {
        includedTypes,
        excludedPrimaryTypes: EXCLUDED_PRIMARY_TYPES[category || 'all'],
        maxResultCount: 20,
        rankPreference: 'POPULARITY',
        languageCode: language,
        locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
      },
    });
    return (data?.places || []).map(toPlace);
  });
};

// Where a destination such as "Tokyo" is, to center the map. Null when Google finds nothing.
const locate = (query, language) =>
  cached(['locate', query.toLowerCase(), language].join('|'), async () => {
    const data = await call('/places:searchText', {
      method: 'POST',
      fieldMask: 'places.id,places.displayName,places.location,places.viewport',
      body: { textQuery: query, pageSize: 1, languageCode: language },
    });
    const place = data?.places?.[0];
    if (!place?.location) return null;
    return {
      name: place.displayName?.text || query,
      lat: place.location.latitude,
      lng: place.location.longitude,
      viewport: place.viewport
        ? {
            north: place.viewport.high.latitude,
            east: place.viewport.high.longitude,
            south: place.viewport.low.latitude,
            west: place.viewport.low.longitude,
          }
        : null,
    };
  });

// One place's details, read when it is added to an itinerary (so the client cannot send made-up data).
// Null when Google does not know the ID.
const getPlace = async (googlePlaceId, language) => {
  const data = await call(`/places/${encodeURIComponent(googlePlaceId)}?languageCode=${encodeURIComponent(language)}`, {
    fieldMask: 'id,displayName,formattedAddress,location,types,primaryType,addressComponents',
    notFoundOk: true,
  });
  if (!data) return null;
  const components = data.addressComponents || [];
  const component = (type) => components.find((c) => c.types?.includes(type))?.longText;
  return {
    ...toPlace(data),
    city:
      component('locality') ||
      component('postal_town') ||
      component('administrative_area_level_1') ||
      component('administrative_area_level_2') ||
      component('country') ||
      'Unknown',
  };
};

module.exports = { isConfigured, searchNearby, locate, getPlace, CATEGORIES };
