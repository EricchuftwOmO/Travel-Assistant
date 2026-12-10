// The Google Places client with fetch replaced by a fake: request shape, field masks,
// response mapping, caching, error handling, retries and the fallback. No network or API key needed.

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

let calls = [];
let reply = () => ({ status: 200, body: {} });

// reply() may return { status, body, headers }, an Error (fetch throws it: no answer), or 'hang' (no answer
// until the request's timeout aborts it).
global.fetch = async (url, options) => {
  calls.push({ url, ...options, headers: options.headers, body: options.body && JSON.parse(options.body) });
  const answer = reply(url, options, calls.length);
  if (answer instanceof Error) throw answer;
  if (answer === 'hang') {
    return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
  }
  const { status, body, headers = {} } = answer;
  return { ok: status >= 200 && status < 300, status, headers: { get: (name) => headers[name] ?? null }, json: async () => body };
};

// Answers in turn: the nth call gets replies[n - 1] (the last one repeats).
const inTurn = (...replies) => (_url, _options, n) => replies[Math.min(n, replies.length) - 1];

const fresh = () => {
  delete require.cache[require.resolve('../src/helpers/googlePlaces')];
  return require('../src/helpers/googlePlaces');
};

beforeEach(() => {
  calls = [];
  process.env.GOOGLE_PLACES_API_KEY = 'test-key';
  process.env.PLACES_RETRY_DELAY_MS = '1'; // keep the backoff short in tests
  for (const name of ['PLACES_TIMEOUT_MS', 'PLACES_ATTEMPT_TIMEOUT_MS', 'PLACES_RETRIES', 'PLACES_CACHE_TTL_MS']) delete process.env[name];
});

// Silences the client's console output for one test.
const quietly = async (fn) => {
  const saved = { log: console.log, warn: console.warn, error: console.error };
  const lines = [];
  console.log = console.warn = console.error = (line) => lines.push(line);
  try {
    await fn();
  } finally {
    Object.assign(console, saved);
  }
  return lines;
};

const TAIPEI_101 = {
  id: 'ChIJH56c2rarQjQRphD9gvC8BhI',
  displayName: { text: 'Taipei 101' },
  shortFormattedAddress: 'No. 7, Section 5, Xinyi Rd, Xinyi District',
  location: { latitude: 25.0339639, longitude: 121.5644722 },
  types: ['tourist_attraction', 'point_of_interest'],
  primaryTypeDisplayName: { text: 'Tourist attraction' },
  rating: 4.6,
  userRatingCount: 98765,
};

test('without a key every call is a 503, and nothing is sent to Google', async () => {
  process.env.GOOGLE_PLACES_API_KEY = '';
  const google = fresh();
  assert.equal(google.isConfigured(), false);
  await assert.rejects(google.searchNearby({ lat: 25, lng: 121, radius: 1000, language: 'en' }), { status: 503 });
  assert.equal(calls.length, 0);
});

test('nearby search sends the key, a field mask, the types and the circle', async () => {
  reply = () => ({ status: 200, body: { places: [TAIPEI_101] } });
  const google = fresh();
  const results = await google.searchNearby({ lat: 25.03, lng: 121.56, radius: 1500, category: 'attraction', language: 'en' });

  const [call] = calls;
  assert.equal(call.url, 'https://places.googleapis.com/v1/places:searchNearby');
  assert.equal(call.headers['X-Goog-Api-Key'], 'test-key');
  assert.match(call.headers['X-Goog-FieldMask'], /places\.id/);
  assert.deepEqual(call.body.includedTypes, ['tourist_attraction']);
  assert.deepEqual(call.body.excludedPrimaryTypes, ['hotel', 'lodging']);
  assert.deepEqual(call.body.locationRestriction.circle, { center: { latitude: 25.03, longitude: 121.56 }, radius: 1500 });

  assert.deepEqual(results[0], {
    googlePlaceId: TAIPEI_101.id,
    name: 'Taipei 101',
    address: 'No. 7, Section 5, Xinyi Rd, Xinyi District',
    lat: 25.0339639,
    lng: 121.5644722,
    category: 'attraction',
    type: 'Tourist attraction',
    rating: 4.6,
    ratingCount: 98765,
  });
});

test('a department store with a cafe is not a Food result, and is labeled by its primary type', async () => {
  const store = { ...TAIPEI_101, id: 'store', primaryType: 'department_store', types: ['department_store', 'cafe'] };
  reply = () => ({ status: 200, body: { places: [store] } });
  const google = fresh();
  const [place] = await google.searchNearby({ lat: 35.69, lng: 139.7, radius: 1500, category: 'food', language: 'en' });
  assert.ok(calls[0].body.excludedPrimaryTypes.includes('department_store'));
  assert.equal(place.category, 'shopping');
});

test('the same area is answered from the cache', async () => {
  reply = () => ({ status: 200, body: { places: [TAIPEI_101] } });
  const google = fresh();
  const query = { lat: 25.03, lng: 121.56, radius: 1500, category: 'food', language: 'en' };
  await google.searchNearby(query);
  await google.searchNearby({ ...query, lat: 25.0301 }); // a few meters away
  assert.equal(calls.length, 1);
});

test('a rejected key becomes 502 and a quota error 503, without Google details', async () => {
  const google = fresh();
  reply = () => ({ status: 403, body: { error: { message: 'API key not valid' } } });
  await quietly(() => assert.rejects(google.searchNearby({ lat: 1, lng: 1, radius: 500, language: 'en' }),
    { status: 502, message: 'Google Places rejected the API key (check that Places API (New) is enabled for it)' }));
  reply = () => ({ status: 429, body: { error: { message: 'quota' } } });
  await quietly(() => assert.rejects(google.searchNearby({ lat: 2, lng: 2, radius: 500, language: 'en' }),
    { status: 503, message: 'Google Places quota exceeded; try again later' }));
});

// ---------- Retries ----------

const NEARBY = { lat: 25.03, lng: 121.56, radius: 1500, category: 'attraction', language: 'en' };
const OK = { status: 200, body: { places: [TAIPEI_101] } };

test('a 5xx, a 429 or no answer is retried, and the next good answer is used', async () => {
  for (const failure of [{ status: 503, body: {} }, { status: 500, body: {} }, { status: 429, body: {} }, new TypeError('fetch failed')]) {
    calls = [];
    reply = inTurn(failure, OK);
    const lines = await quietly(async () => {
      const [place] = await fresh().searchNearby(NEARBY);
      assert.equal(place.name, 'Taipei 101');
    });
    assert.equal(calls.length, 2, String(failure.status ?? failure.message));
    assert.match(lines.join('\n'), /failed \(attempt 1\)[\s\S]*worked on attempt 2/);
  }
});

test('at most PLACES_RETRIES retries (2 by default: 3 attempts), then the error', async () => {
  reply = () => ({ status: 503, body: { error: { message: 'backend error' } } });
  await quietly(() => assert.rejects(fresh().searchNearby(NEARBY), { status: 502, message: 'Google Places request failed' }));
  assert.equal(calls.length, 3);

  calls = [];
  process.env.PLACES_RETRIES = '0';
  await quietly(() => assert.rejects(fresh().searchNearby(NEARBY), { status: 502 }));
  assert.equal(calls.length, 1);
});

test('a definite answer is not retried: a rejected key, a bad request, an unknown place', async () => {
  for (const status of [400, 401, 403]) {
    calls = [];
    reply = () => ({ status, body: {} });
    await quietly(() => assert.rejects(fresh().searchNearby(NEARBY), { status: 502 }));
    assert.equal(calls.length, 1, String(status));
  }
  calls = [];
  reply = () => ({ status: 404, body: {} });
  assert.equal(await quietly(() => fresh().getPlace('ChIJ_does_not_exist', 'en')).then(() => calls.length), 1);
});

test('the backoff grows between attempts, and a longer Retry-After is respected', async () => {
  process.env.PLACES_RETRY_DELAY_MS = '40';
  const times = [];
  reply = (_u, _o, n) => {
    times.push(Date.now());
    return n < 3 ? { status: 503, body: {} } : OK;
  };
  await quietly(() => fresh().searchNearby(NEARBY));
  const [first, second] = [times[1] - times[0], times[2] - times[1]];
  assert.ok(first >= 25 && second >= 50, `waits ${first} ms then ${second} ms`); // ~40 then ~80 (each 75-125%)

  times.length = 0;
  calls = [];
  process.env.PLACES_RETRY_DELAY_MS = '1';
  reply = (_u, _o, n) => {
    times.push(Date.now());
    return n < 2 ? { status: 429, body: {}, headers: { 'retry-after': '0.2' } } : OK;
  };
  await quietly(() => fresh().searchNearby({ ...NEARBY, lat: 1 }));
  assert.ok(times[1] - times[0] >= 180, `waited ${times[1] - times[0]} ms for Retry-After 0.2 s`);
});

test('a hanging Google is cut off by the time budget (no attempt starts without enough time left)', async () => {
  process.env.PLACES_TIMEOUT_MS = '600';
  process.env.PLACES_ATTEMPT_TIMEOUT_MS = '200';
  reply = () => 'hang';
  const started = Date.now();
  const lines = await quietly(() => assert.rejects(fresh().searchNearby(NEARBY), { status: 502, message: 'Google Places did not respond' }));
  const took = Date.now() - started;
  assert.ok(took < 800, `took ${took} ms`);
  // 0-200 ms first attempt, 200-400 ms second; a third would start with under 300 ms of the 600 left
  assert.equal(calls.length, 2);
  assert.match(lines[0], /no answer in 200 ms/);
});

test('place details (adding a place to a day) are retried too', async () => {
  reply = inTurn(new TypeError('fetch failed'), { status: 200, body: { ...TAIPEI_101, addressComponents: [{ longText: 'Taipei', types: ['locality'] }] } });
  let city;
  await quietly(async () => { city = (await fresh().getPlace(TAIPEI_101.id, 'en')).city; });
  assert.equal(city, 'Taipei');
  assert.equal(calls.length, 2);
});

// ---------- Fallback ----------

test('when Google still fails, the last answer for the same search is used (even past the cache time)', async () => {
  process.env.PLACES_CACHE_TTL_MS = '1';
  const google = fresh();
  reply = () => OK;
  await google.searchNearby(NEARBY);
  await new Promise((resolve) => setTimeout(resolve, 5)); // the cached answer is now expired

  reply = () => ({ status: 503, body: {} });
  calls = [];
  let results;
  const lines = await quietly(async () => { results = await google.searchNearby(NEARBY); });
  assert.equal(calls.length, 3, 'Google was tried (with retries) before falling back');
  assert.equal(results[0].name, 'Taipei 101');
  assert.match(lines.at(-1), /using the answer from 0 min ago for nearby/);

  // A search never answered before has nothing to fall back on
  await quietly(() => assert.rejects(google.searchNearby({ ...NEARBY, lat: 48.85 }), { status: 502 }));
});

test('locate falls back the same way; place details never use an old answer', async () => {
  process.env.PLACES_CACHE_TTL_MS = '1';
  const google = fresh();
  reply = () => ({ status: 200, body: { places: [{ id: 'x', displayName: { text: 'Tokyo' }, location: { latitude: 35.68, longitude: 139.76 } }] } });
  await google.locate('Tokyo', 'en');
  await google.getPlace(TAIPEI_101.id, 'en');
  await new Promise((resolve) => setTimeout(resolve, 5));

  reply = () => new TypeError('fetch failed');
  let tokyo;
  await quietly(async () => { tokyo = await google.locate('Tokyo', 'en'); });
  assert.equal(tokyo.name, 'Tokyo');
  await quietly(() => assert.rejects(google.getPlace(TAIPEI_101.id, 'en'), { status: 502 }));
});

test('place details give the city from the address components', async () => {
  reply = () => ({
    status: 200,
    body: {
      ...TAIPEI_101,
      formattedAddress: 'No. 7, Section 5, Xinyi Rd, Xinyi District, Taipei City, Taiwan 110',
      addressComponents: [
        { longText: 'Xinyi District', types: ['administrative_area_level_2'] },
        { longText: 'Taipei City', types: ['administrative_area_level_1'] },
        { longText: 'Taiwan', types: ['country'] },
      ],
    },
  });
  const place = await fresh().getPlace(TAIPEI_101.id, 'en');
  assert.equal(place.city, 'Taipei City');
  assert.equal(place.address, 'No. 7, Section 5, Xinyi Rd, Xinyi District, Taipei City, Taiwan 110');
  assert.match(calls[0].url, /\/places\/ChIJH56c2rarQjQRphD9gvC8BhI\?languageCode=en$/);
});

test('an unknown place ID gives null (the caller answers 400)', async () => {
  reply = () => ({ status: 404, body: { error: { message: 'not found' } } });
  assert.equal(await fresh().getPlace('ChIJ_does_not_exist', 'en'), null);
});

test('locate returns the location and viewport of a destination', async () => {
  reply = () => ({
    status: 200,
    body: {
      places: [{
        id: 'x', displayName: { text: 'Tokyo' }, location: { latitude: 35.68, longitude: 139.76 },
        viewport: { low: { latitude: 35.5, longitude: 139.5 }, high: { latitude: 35.8, longitude: 139.9 } },
      }],
    },
  });
  const location = await fresh().locate('Tokyo', 'en');
  assert.deepEqual(location, {
    name: 'Tokyo', lat: 35.68, lng: 139.76,
    viewport: { north: 35.8, east: 139.9, south: 35.5, west: 139.5 },
  });
  assert.equal(calls[0].body.textQuery, 'Tokyo');
});
