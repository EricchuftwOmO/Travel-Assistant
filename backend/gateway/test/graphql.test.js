// GraphQL tests: stub services that answer like the real REST services, queries sent through the gateway.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp } = require('../src/app');

const token = 'good-token'; // the stub user service accepts this one (as user 7, a regular user)
const adminToken = 'admin-token'; // ... and this one as user 9, an admin

const servers = [];
const seen = []; // every request a stub service received: { service, url, authorization }

function listen(handler) {
    return new Promise((resolve) => {
        const server = http.createServer(handler);
        server.listen(0, '127.0.0.1', () => {
            servers.push(server);
            resolve(`http://127.0.0.1:${server.address().port}`);
        });
    });
}

const readBody = (req) => new Promise((resolve) => {
    let text = '';
    req.on('data', (chunk) => { text += chunk; });
    req.on('end', () => resolve(text ? JSON.parse(text) : {}));
});

const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
};

const FLIGHT = { id: 1, airline: 'ANA', flight_number: 'NH 177', origin: 'SEA', destination: 'HND',
    depart_at: '2026-12-01T19:40:00.000Z', arrive_at: '2026-12-03T00:10:00.000Z', price: '912.00', currency: 'USD', seats_available: 5 };
const HOTEL = { id: 2, name: 'Tokyo Station Hotel', city: 'Tokyo', country: 'Japan', address: null, stars: 5,
    price_per_night: '410.00', currency: 'USD', rating: '9.20', available: true };
const CAR = { id: 3, company: 'Toyota Rent a Car', car_type: 'compact', model: 'Toyota Yaris', pickup_city: 'Tokyo',
    seats: 5, transmission: 'automatic', price_per_day: '61.00', currency: 'USD', available: true };
const ACTIVITY = { id: 4, name: 'Senso-ji Temple', city: 'Tokyo', category: 'sightseeing', description: null,
    price: '0.00', currency: 'USD', duration_minutes: 90, rating: '4.70' };
const USER = { id: 7, firstName: 'Alice', lastName: 'Chen', name: 'Alice Chen', email: 'alice@example.com',
    createdAt: '2026-11-06T18:00:00.000Z', language: 'en', timezone: 'America/Los_Angeles',
    languageSettings: { language: 'en', timezone: 'America/Los_Angeles' },
    travelPreferences: { budgetLevel: 'MODERATE', travelStyles: ['FOOD'] } };
const TRIP_FLIGHT = { id: 3, tripId: 1, flightId: 4, airline: 'ANA', flightNumber: 'NH 177', origin: 'SEA', destination: 'HND',
    departAt: '2027-01-28T19:40:00.000Z', arriveAt: '2027-01-30T00:10:00.000Z', price: 912, currency: 'USD', createdAt: '2026-11-06T18:00:00.000Z' };
const PLACE = { id: 5, googlePlaceId: null, name: 'Senso-ji Temple', city: 'Tokyo', category: 'attraction', address: null, lat: 35.71, lng: 139.79 };
const ITEM = { id: 9, position: 2, place: PLACE };
const DAY = { id: 11, tripId: 1, dayNumber: 1, date: '2027-01-28' };
const NEARBY = { googlePlaceId: 'ChIJabc', name: 'Ichiran', address: '1 Chome', lat: 35.7, lng: 139.7, category: 'food',
    type: 'Ramen restaurant', rating: 4.5, ratingCount: 1200 };
const LOCATED = { name: 'Tokyo', lat: 35.68, lng: 139.69, viewport: { north: 36, east: 140, south: 35, west: 139 } };
const ADVICE = { id: 1, user_id: '7', trip_id: 1, topic: 'packing', prompt: 'What to pack?', content: 'Layers.',
    model: 'sample', source: 'user', created_at: '2026-11-06T18:00:00.000Z' };
const CHECK_ITEM = { id: 5, tripId: 1, category: 'entry', priority: 'high', title: 'Check the entry rules', detail: 'No visa for 90 days.',
    day: null, done: false, createdAt: '2026-12-10T00:00:00.000Z' };
const TRIP = { id: 1, ownerId: 7, title: 'Japan Trip', destination: 'Tokyo', startDate: '2027-01-28', endDate: '2027-02-03',
    createdAt: '2026-11-06T18:00:00.000Z' };

const OUTCOMES = { llm: 2, stub: 0, fallback: 1, failed: 0 };
const AI_USAGE = { since: '2026-12-09T00:00:00.000Z', model: 'openai/gpt-oss-20b', bucketSeconds: 10, requests: 3, outcomes: OUTCOMES,
    avgMs: 1500, p95Ms: 2400, modelCalls: { total: 4, failed: 1, rate_limited: 1, timeout: 0, other: 0 },
    tokens: { prompt: 900, completion: 300, total: 1200 }, validation: { invalid: 2, retried: 2, recovered: 1 },
    features: [{ feature: 'advice', requests: 2, outcomes: OUTCOMES, avgMs: 1800, tokens: 1000 }],
    series: [{ t: '2026-12-09T00:00:00.000Z', requests: 3, failures: 1, tokens: 1200 }] };

function stub(name, listItem, base) {
    return listen((req, res) => {
        seen.push({ service: name, url: req.url, authorization: req.headers.authorization });
        const { pathname } = new URL(req.url, 'http://x');
        if (pathname === base) return json(res, 200, { count: 1, total: 1, data: [listItem] });
        if (pathname === `${base}/${listItem.id}`) return json(res, 200, listItem);
        json(res, 404, { error: { code: 'NOT_FOUND', message: 'not found' } });
    });
}

let gateway;

async function gql(query, { auth = true, as = token, variables } = {}) {
    const res = await fetch(`${gateway}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(auth && { Authorization: `Bearer ${as}` }) },
        body: JSON.stringify({ query, variables }),
    });
    return res.json();
}

before(async () => {
    const tripUrl = await listen(async (req, res) => {
        const body = await readBody(req);
        seen.push({ service: 'trip', method: req.method, url: req.url, authorization: req.headers.authorization,
            userId: req.headers['x-user-id'], body });
        // Like the real Trip Service: no X-User-Id, no answer
        if (!req.headers['x-user-id']) return json(res, 401, { error: { code: 'UNAUTHORIZED', message: 'A signed-in user is required' } });
        const { pathname, searchParams } = new URL(req.url, 'http://x');
        const route = `${req.method} ${pathname}`;
        const notFound = (message) => json(res, 404, { error: { code: 'NOT_FOUND', message } });

        // search=many: three trips (two to Tokyo, one to Osaka) for the DataLoader test
        if (route === 'GET /api/trips') {
            return json(res, 200, searchParams.get('search') === 'many'
                ? [TRIP, { ...TRIP, id: 2 }, { ...TRIP, id: 3, destination: 'Osaka' }]
                : [TRIP]);
        }
        // The batch reads the gateway's DataLoaders make; trips 1 to 3 exist
        const batchIds = () => (searchParams.get('tripIds') || '').split(',').map(Number).filter((id) => id >= 1 && id <= 3);
        if (route === 'GET /api/trips/flights') {
            return json(res, 200, batchIds().map((tripId) => ({ tripId, flights: [{ ...TRIP_FLIGHT, tripId }] })));
        }
        if (route === 'GET /api/trips/itineraries') {
            const withItems = searchParams.get('include') === 'items';
            return json(res, 200, batchIds().map((tripId) => ({
                tripId,
                days: [{ ...DAY, id: 10 + tripId, tripId, placeCount: 1, ...(withItems && { items: [{ ...ITEM, id: 100 + tripId }] }) }],
            })));
        }
        if (route === 'POST /api/trips') {
            if (!body.title) return json(res, 400, { error: { code: 'BAD_REQUEST', message: 'Request validation failed', details: ['title is required and must be a non-empty string'] } });
            return json(res, 201, { ...TRIP, ...body, flightId: undefined, flights: body.flightId ? [TRIP_FLIGHT] : [] });
        }
        if (route === 'GET /api/trips/1') return json(res, 200, { ...TRIP, flights: [TRIP_FLIGHT] });
        if (route === 'PUT /api/trips/1') {
            if (body.endDate === '2027-01-29') return json(res, 409, { error: { code: 'CONFLICT', message: 'The new dates would remove days that still have places', details: ['Day 7 has places; remove them first'] } });
            return json(res, 200, { ...TRIP, ...body });
        }
        if (route === 'DELETE /api/trips/1') return (res.writeHead(204), res.end());
        if (route === 'GET /api/trips/1/flights') return json(res, 200, [TRIP_FLIGHT]);
        if (route === 'POST /api/trips/1/flights') {
            if (body.flightId === 5) return json(res, 409, { error: { code: 'CONFLICT', message: 'This flight is already on the trip' } });
            return json(res, 201, TRIP_FLIGHT);
        }
        if (route === 'DELETE /api/trips/1/flights/3') return (res.writeHead(204), res.end());
        if (route === 'GET /api/trips/1/itineraries') return json(res, 200, [{ ...DAY, placeCount: 1 }]);
        if (route === 'GET /api/trips/1/itineraries/1') return json(res, 200, { ...DAY, items: [ITEM] });
        if (route === 'POST /api/trips/1/itineraries/1/items') {
            if (body.placeId !== undefined && body.googlePlaceId !== undefined) {
                return json(res, 400, { error: { code: 'BAD_REQUEST', message: 'Request validation failed', details: ['send either placeId (sample catalog) or googlePlaceId (Google Places), not both'] } });
            }
            return json(res, 201, ITEM);
        }
        if (route === 'PUT /api/trips/1/itineraries/1/items/order') {
            return json(res, 200, { ...DAY, items: [{ ...ITEM, id: 8, position: 1 }, { ...ITEM, id: 9, position: 2 }] });
        }
        if (route === 'DELETE /api/trips/1/itineraries/1/items/9') return (res.writeHead(204), res.end());
        if (route === 'GET /api/trips/1/checklist') return json(res, 200, [CHECK_ITEM]);
        if (route === 'PATCH /api/trips/1/checklist/5') return json(res, 200, { ...CHECK_ITEM, done: body.done });
        if (route === 'DELETE /api/trips/1/checklist/5') return (res.writeHead(204), res.end());
        if (pathname === '/api/places') return json(res, 200, [ITEM.place]);
        if (pathname === '/api/places/config') return json(res, 200, { googlePlaces: true });
        if (pathname === '/api/places/nearby') return json(res, 200, [NEARBY]);
        if (pathname === '/api/places/locate') {
            return searchParams.get('q') === 'Tokyo' ? json(res, 200, LOCATED) : notFound('No location found');
        }
        notFound(pathname.startsWith('/api/trips') ? 'Trip not found' : 'Not found');
    });
    const llmUrl = await listen(async (req, res) => {
        const body = await readBody(req);
        seen.push({ service: 'llm', method: req.method, url: req.url, authorization: req.headers.authorization, userId: req.headers['x-user-id'], body });
        const { pathname } = new URL(req.url, 'http://x');
        if (req.method === 'GET' && pathname === '/api/advice') return json(res, 200, { count: 1, total: 1, data: [ADVICE] });
        if (req.method === 'GET' && pathname === '/metrics') return json(res, 200, AI_USAGE);
        if (req.method === 'POST' && pathname === '/api/advice/trip-notes/4/checklist') {
            return json(res, 201, { notes_id: 4, trip_id: 1, added: 1, skipped: 0, items: [CHECK_ITEM] });
        }
        if (req.method === 'POST' && pathname.startsWith('/api/advice/trip-notes/')) {
            return json(res, 404, { error: { code: 'NOT_FOUND', message: 'Notes 9 not found' } });
        }
        if (req.method === 'POST' && pathname === '/api/advice/trip-notes') {
            if (body.trip_id !== 1) return json(res, 404, { error: { code: 'NOT_FOUND', message: `Trip ${body.trip_id} not found` } });
            return json(res, 200, { id: 4, trip_id: 1, destination: 'Tokyo', start_date: '2027-01-28', end_date: '2027-02-03', source: 'stub', model: 'stub',
                generated_at: '2026-11-21T00:00:00.000Z', notes: [{ category: 'itinerary', priority: 'high', title: 'Too early', detail: 'Move it.', day: 1, item_id: 9 }] });
        }
        if (req.method === 'POST' && pathname === '/api/advice') {
            // "... add it to my trip": the LLM service proposed a change (stored as JSON text) for the user to confirm.
            const pending = /add/i.test(body.prompt)
                ? JSON.stringify({ type: 'add_flight_to_trip', trip_id: 1, trip_title: 'Tokyo', flight: FLIGHT, summary: 'Add ANA NH 177 (SEA → HND, $912.00) to Tokyo' })
                : null;
            return json(res, 201, { ...ADVICE, id: 2, ...body, content: 'Pack layers.', source: 'stub', pending_action: pending });
        }
        json(res, 404, { error: { code: 'NOT_FOUND', message: 'not found' } });
    });
    const userUrl = await listen((req, res) => {
        const bearer = req.headers.authorization;
        seen.push({ service: 'user', method: req.method, url: req.url, authorization: bearer });
        const { pathname } = new URL(req.url, 'http://x');
        const read = () => new Promise((resolve) => {
            let body = '';
            req.on('data', (c) => { body += c; });
            req.on('end', () => resolve(body ? JSON.parse(body) : {}));
        });
        const denied = () => {
            if (bearer === `Bearer ${token}`) return false;
            json(res, 401, { error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required' } });
            return true;
        };

        if (pathname === '/api/auth/validate') {
            if (bearer === `Bearer ${adminToken}`) return json(res, 200, { userId: 9, role: 'admin' });
            return denied() || json(res, 200, { userId: 7, role: 'user' });
        }
        if (pathname === '/api/auth/login') {
            return read().then((b) => b.password === 'Password123!'
                ? json(res, 200, { token, user: { ...USER, languageSettings: undefined, travelPreferences: undefined } })
                : json(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Email or password is incorrect' } }));
        }
        if (pathname === '/api/auth/google') {
            return read().then((b) => b.credential === 'google-ok'
                ? json(res, 200, { token, user: USER })
                : json(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Google token is invalid or expired' } }));
        }
        if (pathname === '/api/users/me' && req.method === 'GET') return denied() || json(res, 200, USER);
        if (pathname === '/api/users/me/basic-info') {
            return denied() || read().then((b) => b.phone === 'call me'
                ? json(res, 400, { error: { code: 'BAD_REQUEST', message: 'Request validation failed', details: ['phone must be a phone number'] } })
                : json(res, 200, { ...USER, ...b }));
        }
        if (pathname === '/api/users/me' && req.method === 'DELETE') return denied() || (res.writeHead(204), res.end());
        json(res, 404, { error: { code: 'NOT_FOUND', message: 'not found' } });
    });
    const config = {
        corsOrigins: [], healthPath: '/health', healthTimeoutMs: 500, logRequests: false,
        services: {
            user: { url: userUrl, timeoutMs: 1000 },
            trip: { url: tripUrl, timeoutMs: 1000 },
            llm: { url: llmUrl, timeoutMs: 1000 },
            flight: { url: await stub('flight', FLIGHT, '/api/flights'), timeoutMs: 1000 },
            hotel: { url: await stub('hotel', HOTEL, '/api/hotels'), timeoutMs: 1000 },
            carRental: { url: await stub('carRental', CAR, '/api/car-rentals'), timeoutMs: 1000 },
            search: { url: await stub('search', ACTIVITY, '/api/activities'), timeoutMs: 1000 },
        },
    };
    gateway = await listen(createApp(config));
});

after(() => {
    for (const server of servers) server.closeAllConnections();
    return Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
});

test('flights: maps snake_case to camelCase and forwards filters (no login needed)', async () => {
    seen.length = 0;
    const { data, errors } = await gql(
        '{ flights(origin: "SEA", maxPrice: 1000, sort: departAt, order: desc) { flightNumber departAt price seatsAvailable } }',
        { auth: false });
    assert.equal(errors, undefined);
    assert.deepEqual(data.flights, [{ flightNumber: 'NH 177', departAt: FLIGHT.depart_at, price: 912, seatsAvailable: 5 }]);
    const url = new URL(seen[0].url, 'http://x');
    assert.equal(url.searchParams.get('origin'), 'SEA');
    assert.equal(url.searchParams.get('maxPrice'), '1000');
    assert.equal(url.searchParams.get('sort'), 'depart_at');
    assert.equal(url.searchParams.get('order'), 'desc');
});

test('one query combines hotels, car rentals and activities', async () => {
    const { data, errors } = await gql(`{
        hotel(id: 2) { name pricePerNight rating }
        carRental(id: 3) { carType pickupCity pricePerDay }
        activity(id: 4) { name durationMinutes }
    }`, { auth: false });
    assert.equal(errors, undefined);
    assert.deepEqual(data, {
        hotel: { name: 'Tokyo Station Hotel', pricePerNight: 410, rating: 9.2 },
        carRental: { carType: 'compact', pickupCity: 'Tokyo', pricePerDay: 61 },
        activity: { name: 'Senso-ji Temple', durationMinutes: 90 },
    });
});

test('a missing item is null, not an error', async () => {
    const { data, errors } = await gql('{ flight(id: 999) { id } }', { auth: false });
    assert.equal(errors, undefined);
    assert.equal(data.flight, null);
});

test('trip fans out to the hotel, activity and car rental services by destination city', async () => {
    seen.length = 0;
    const { data, errors } = await gql(`{
        trip(id: 1) {
            title destination
            hotels(minStars: 4) { name }
            activities { name }
            carRentals { model }
        }
    }`);
    assert.equal(errors, undefined);
    assert.deepEqual(data.trip, {
        title: 'Japan Trip', destination: 'Tokyo',
        hotels: [{ name: 'Tokyo Station Hotel' }],
        activities: [{ name: 'Senso-ji Temple' }],
        carRentals: [{ model: 'Toyota Yaris' }],
    });
    const hotelCall = new URL(seen.find((r) => r.service === 'hotel').url, 'http://x');
    assert.equal(hotelCall.searchParams.get('city'), 'Tokyo');
    assert.equal(hotelCall.searchParams.get('minStars'), '4');
    const tripCall = seen.find((r) => r.service === 'trip');
    assert.equal(tripCall.userId, '7');              // the user service said who the caller is
    assert.equal(tripCall.authorization, undefined); // the token itself is not passed to the Trip Service
});

test('myTrips without a token is UNAUTHENTICATED', async () => {
    const { data, errors } = await gql('{ myTrips { id } }', { auth: false });
    assert.equal(data, null);
    assert.equal(errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('a service that is down gives UPSTREAM_UNAVAILABLE on that field only', async () => {
    const dead = await listen(() => {});
    const server = servers.pop();
    await new Promise((resolve) => server.close(resolve));
    const gw = await listen(createApp({
        corsOrigins: [], healthPath: '/health', healthTimeoutMs: 500, logRequests: false,
        services: {
            flight: { url: dead, timeoutMs: 1000 },
            hotel: { url: await stub('hotel', HOTEL, '/api/hotels'), timeoutMs: 1000 },
        },
    }));
    const res = await fetch(`${gw}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '{ flights { id } hotels { name } }' }),
    });
    const { data, errors } = await res.json();
    assert.equal(errors[0].extensions.code, 'UPSTREAM_UNAVAILABLE');
    assert.deepEqual(errors[0].path, ['flights']);
    assert.deepEqual(data.hotels, [{ name: 'Tokyo Station Hotel' }]);
});

test('a slow service gives UPSTREAM_TIMEOUT', async () => {
    const slow = await listen(() => {});
    const gw = await listen(createApp({
        corsOrigins: [], healthPath: '/health', healthTimeoutMs: 500, logRequests: false,
        services: { flight: { url: slow, timeoutMs: 150 } },
    }));
    const res = await fetch(`${gw}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '{ flights { id } }' }),
    });
    assert.equal((await res.json()).errors[0].extensions.code, 'UPSTREAM_TIMEOUT');
});

test('GraphQL responses carry the gateway request ID and CORS headers', async () => {
    const res = await fetch(`${gateway}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5173', 'X-Request-Id': 'gql-1' },
        body: JSON.stringify({ query: '{ __typename }' }),
    });
    assert.equal(res.headers.get('x-request-id'), 'gql-1');
    assert.equal(res.headers.get('access-control-allow-origin'), null); // corsOrigins is empty in this test config
});

test('login: returns the token and the full profile (re-read with the new token)', async () => {
    seen.length = 0;
    const { data, errors } = await gql(
        `mutation { login(email: "alice@example.com", password: "Password123!") {
            token user { name email languageSettings { timezone } travelPreferences { budgetLevel travelStyles } } } }`,
        { auth: false });
    assert.equal(errors, undefined);
    assert.equal(data.login.token, token);
    assert.deepEqual(data.login.user, {
        name: 'Alice Chen', email: 'alice@example.com',
        languageSettings: { timezone: 'America/Los_Angeles' },
        travelPreferences: { budgetLevel: 'MODERATE', travelStyles: ['FOOD'] },
    });
    assert.equal(seen.find((r) => r.url === '/api/users/me').authorization, `Bearer ${token}`);
});

test('login with a wrong password is UNAUTHENTICATED, with the REST status', async () => {
    const { data, errors } = await gql(
        'mutation { login(email: "alice@example.com", password: "nope") { token } }', { auth: false });
    assert.equal(data, null);
    assert.equal(errors[0].extensions.code, 'UNAUTHENTICATED');
    assert.equal(errors[0].extensions.status, 401);
});

test('loginWithGoogle passes the Google credential to the user service', async () => {
    const ok = await gql('mutation { loginWithGoogle(credential: "google-ok") { token user { email } } }', { auth: false });
    assert.equal(ok.errors, undefined);
    assert.equal(ok.data.loginWithGoogle.user.email, 'alice@example.com');

    const bad = await gql('mutation { loginWithGoogle(credential: "forged") { token } }', { auth: false });
    assert.equal(bad.errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('me is the signed-in user, or null when signed out', async () => {
    assert.deepEqual((await gql('{ me { name role } }')).data.me, { name: 'Alice Chen', role: 'user' });
    const signedOut = await gql('{ me { name } myTravelPreferences { budgetLevel } }', { auth: false });
    assert.equal(signedOut.errors, undefined);
    assert.deepEqual(signedOut.data, { me: null, myTravelPreferences: null });
});

test('a profile update forwards the token and shows validation details', async () => {
    const ok = await gql('mutation { updateBasicInfo(input: { country: "Japan" }) { country } }');
    assert.equal(ok.data.updateBasicInfo.country, 'Japan');

    const bad = await gql('mutation { updateBasicInfo(input: { phone: "call me" }) { country } }');
    assert.equal(bad.errors[0].extensions.code, 'BAD_USER_INPUT');
    assert.deepEqual(bad.errors[0].extensions.details, ['phone must be a phone number']);

    const anon = await gql('mutation { updateBasicInfo(input: { country: "Japan" }) { country } }', { auth: false });
    assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('deleteMe returns true once the user service answers 204', async () => {
    assert.equal((await gql('mutation { deleteMe }')).data.deleteMe, true);
});

test('trips are checked through the user service: a bad token never reaches the Trip Service', async () => {
    seen.length = 0;
    const res = await fetch(`${gateway}/api/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer forged' },
        body: JSON.stringify({ query: '{ myTrips { id } }' }),
    });
    const { data, errors } = await res.json();
    assert.equal(data, null);
    assert.equal(errors[0].extensions.code, 'UNAUTHENTICATED');
    assert.equal(seen.filter((r) => r.service === 'trip').length, 0);
});

test('a query that does not fit the schema is HTTP 400; a failing field stays 200', async () => {
    const bad = await fetch(`${gateway}/api/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: '{ me { nope } }' }),
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).errors[0].extensions.code, 'GRAPHQL_VALIDATION_FAILED');

    const failed = await fetch(`${gateway}/api/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'mutation { login(email: "a@b.co", password: "nope") { token } }' }),
    });
    assert.equal(failed.status, 200);
});

// ---------- Trips, itineraries, places and advice ----------

const tripCalls = () => seen.filter((r) => r.service === 'trip');

test('trip details in one query: flights, days, and the places of a day', async () => {
    seen.length = 0;
    const { data, errors } = await gql(`{
        trip(id: 1) { id ownerId title flights { id flightNumber departAt price } itineraries { dayNumber date placeCount } }
        itineraryDay(tripId: 1, dayNumber: 1) { date items { id position place { name city lat } } }
    }`);
    assert.equal(errors, undefined);
    assert.equal(data.trip.ownerId, '7');
    assert.deepEqual(data.trip.flights, [{ id: '3', flightNumber: 'NH 177', departAt: '2027-01-28T19:40:00.000Z', price: 912 }]);
    assert.deepEqual(data.trip.itineraries, [{ dayNumber: 1, date: '2027-01-28', placeCount: 1 }]);
    assert.deepEqual(data.itineraryDay.items, [{ id: '9', position: 2, place: { name: 'Senso-ji Temple', city: 'Tokyo', lat: 35.71 } }]);
    assert.ok(tripCalls().every((r) => r.userId === '7'));
});

test('myTrips has flights too (read when asked for) and a missing day is null', async () => {
    const { data, errors } = await gql('{ myTrips(status: upcoming) { title flights { airline } } itineraryDay(tripId: 1, dayNumber: 2) { date } }');
    assert.equal(errors, undefined);
    assert.equal(data.myTrips[0].flights[0].airline, 'ANA');
    assert.equal(data.itineraryDay, null);
});

test('DataLoader: trips with flights, days, places and hotels cost a fixed number of calls (no N+1)', async () => {
    seen.length = 0;
    const { data, errors } = await gql(`{ myTrips(search: "many") {
        id flights { airline } itineraries { dayNumber items { id place { name } } } hotels { name }
    } }`);
    assert.equal(errors, undefined);
    assert.deepEqual(data.myTrips.map((t) => t.id), ['1', '2', '3']);
    assert.deepEqual(data.myTrips.map((t) => t.itineraries[0].items[0].id), ['101', '102', '103']);
    assert.ok(data.myTrips.every((t) => t.flights[0].airline === 'ANA' && t.hotels.length === 1));

    // 3 trips: 1 call for the list + 1 batch each for flights, days and places (without loaders: 1 + 3 + 3 + 3)
    const tripUrls = tripCalls().map((r) => decodeURIComponent(r.url)).sort();
    assert.deepEqual(tripUrls, [
        '/api/trips/flights?tripIds=1,2,3',
        '/api/trips/itineraries?tripIds=1,2,3',
        '/api/trips/itineraries?tripIds=1,2,3&include=items',
        '/api/trips?search=many',
    ]);
    assert.ok(tripCalls().every((r) => r.userId === '7'), 'batch calls carry the caller');
    // Hotels: one search per distinct city (Tokyo twice, Osaka once)
    assert.deepEqual(seen.filter((r) => r.service === 'hotel').map((r) => new URL(r.url, 'http://x').searchParams.get('city')).sort(),
        ['Osaka', 'Tokyo']);
});

test('query limits: too many fields (aliases) is HTTP 400 QUERY_TOO_LARGE, before any service is called', async () => {
    seen.length = 0;
    const query = `{ ${Array.from({ length: 151 }, (_, i) => `t${i}: myTrips { id }`).join(' ')} }`; // 302 fields
    const res = await fetch(`${gateway}/graphql`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ query }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.data, undefined);
    assert.equal(body.errors[0].extensions.code, 'QUERY_TOO_LARGE');
    assert.equal(body.errors[0].message, 'The query asks for 302 fields; the limit is 300');
    assert.equal(seen.length, 0, 'no service was called');

    // Too deep (nesting below a scalar is also invalid, but the depth error is reported too)
    const deep = await gql('{ myTrips { itineraries { items { place { name { a { b } } } } } } }');
    assert.ok(deep.errors.some((e) => e.extensions.code === 'QUERY_TOO_DEEP'));

    // The deepest real query (5 levels) and GraphiQL's introspection still pass
    const ok = await gql('{ myTrips { itineraries { items { place { name } } } } }');
    assert.equal(ok.errors, undefined);
    const schema = await gql('{ __schema { types { name fields { name type { name ofType { name ofType { name } } } } } } }');
    assert.equal(schema.errors, undefined);
});

test('createTrip: sends the validated user, converts the flight id, and lists validation problems', async () => {
    seen.length = 0;
    const input = '{ title: "Japan Trip", destination: "Tokyo", startDate: "2027-01-28", endDate: "2027-02-03", flightId: "4" }';
    const ok = await gql(`mutation { createTrip(input: ${input}) { title flights { id } } }`);
    assert.equal(ok.errors, undefined);
    assert.equal(ok.data.createTrip.flights.length, 1);
    const call = tripCalls().find((r) => r.method === 'POST');
    assert.equal(call.userId, '7');
    assert.equal(call.body.flightId, 4); // a number, as the Trip Service requires

    const bad = await gql('mutation { createTrip(input: { title: "", destination: "T", startDate: "2027-01-28", endDate: "2027-02-03" }) { id } }');
    assert.equal(bad.errors[0].extensions.code, 'BAD_USER_INPUT');
    assert.deepEqual(bad.errors[0].extensions.details, ['title is required and must be a non-empty string']);

    const anon = await gql('mutation { createTrip(input: { title: "x", destination: "T", startDate: "2027-01-28", endDate: "2027-02-03" }) { id } }', { auth: false });
    assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('updateTrip, deleteTrip: conflict, not found and success', async () => {
    const ok = await gql('mutation { updateTrip(id: 1, input: { title: "New", destination: "Tokyo", startDate: "2027-01-28", endDate: "2027-02-03" }) { title } }');
    assert.equal(ok.data.updateTrip.title, 'New');

    const conflict = await gql('mutation { updateTrip(id: 1, input: { title: "New", destination: "Tokyo", startDate: "2027-01-28", endDate: "2027-01-29" }) { title } }');
    assert.equal(conflict.errors[0].extensions.code, 'CONFLICT');
    assert.deepEqual(conflict.errors[0].extensions.details, ['Day 7 has places; remove them first']);

    const missing = await gql('mutation { updateTrip(id: 99, input: { title: "New", destination: "Tokyo", startDate: "2027-01-28", endDate: "2027-02-03" }) { title } }');
    assert.equal(missing.errors[0].extensions.code, 'NOT_FOUND');
    assert.equal(missing.errors[0].extensions.status, 404);

    assert.equal((await gql('mutation { deleteTrip(id: 1) }')).data.deleteTrip, true);
    assert.equal((await gql('mutation { deleteTrip(id: 99) }')).errors[0].extensions.code, 'NOT_FOUND');
    assert.equal((await gql('mutation { deleteTrip(id: 1) }', { auth: false })).errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('attachFlight / detachFlight', async () => {
    seen.length = 0;
    const ok = await gql('mutation { attachFlight(tripId: 1, flightId: "4") { id flightId airline } }');
    assert.deepEqual(ok.data.attachFlight, { id: '3', flightId: '4', airline: 'ANA' });
    assert.equal(tripCalls().find((r) => r.method === 'POST').body.flightId, 4);

    const dup = await gql('mutation { attachFlight(tripId: 1, flightId: 5) { id } }');
    assert.equal(dup.errors[0].extensions.code, 'CONFLICT');

    assert.equal((await gql('mutation { detachFlight(tripId: 1, tripFlightId: 3) }')).data.detachFlight, true);
    assert.equal((await gql('mutation { detachFlight(tripId: 1, tripFlightId: 4) }')).errors[0].extensions.code, 'NOT_FOUND');
    assert.equal((await gql('mutation { detachFlight(tripId: 1, tripFlightId: 3) }', { auth: false })).errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('itinerary items: add (sample or Google place), reorder, remove', async () => {
    seen.length = 0;
    const added = await gql('mutation { addItineraryItem(tripId: 1, dayNumber: 1, input: { placeId: "5", position: 2 }) { id position place { name } } }');
    assert.equal(added.errors, undefined);
    assert.equal(added.data.addItineraryItem.place.name, 'Senso-ji Temple');
    const post = tripCalls().find((r) => r.method === 'POST');
    assert.deepEqual(post.body, { placeId: 5, position: 2 }); // nulls are not sent

    seen.length = 0;
    await gql('mutation { addItineraryItem(tripId: 1, dayNumber: 1, input: { googlePlaceId: "ChIJabc", language: "en" }) { id } }');
    assert.deepEqual(tripCalls().find((r) => r.method === 'POST').body, { googlePlaceId: 'ChIJabc', language: 'en' });

    const both = await gql('mutation { addItineraryItem(tripId: 1, dayNumber: 1, input: { placeId: 5, googlePlaceId: "ChIJabc" }) { id } }');
    assert.equal(both.errors[0].extensions.code, 'BAD_USER_INPUT');

    const reordered = await gql('mutation { reorderItineraryItems(tripId: 1, dayNumber: 1, itemIds: ["8", "9"]) { placeCount items { id position } } }');
    assert.deepEqual(reordered.data.reorderItineraryItems, { placeCount: 2, items: [{ id: '8', position: 1 }, { id: '9', position: 2 }] });
    assert.deepEqual(tripCalls().find((r) => r.method === 'PUT').body, { itemIds: [8, 9] });

    assert.equal((await gql('mutation { removeItineraryItem(tripId: 1, dayNumber: 1, itemId: 9) }')).data.removeItineraryItem, true);
    assert.equal((await gql('mutation { removeItineraryItem(tripId: 1, dayNumber: 1, itemId: 10) }')).errors[0].extensions.code, 'NOT_FOUND');
    const anon = await gql('mutation { removeItineraryItem(tripId: 1, dayNumber: 1, itemId: 9) }', { auth: false });
    assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('places: catalog, config, nearby and locate (null when Google finds nothing)', async () => {
    seen.length = 0;
    const { data, errors } = await gql(`{
        places(city: "Tokyo", category: attraction) { id name category }
        placesConfig { googlePlaces }
        nearbyPlaces(lat: 35.7, lng: 139.7, radius: 1500, category: food) { googlePlaceId name type rating ratingCount }
        locatePlace(query: "Tokyo") { name viewport { north west } }
        nowhere: locatePlace(query: "Atlantis") { name }
    }`);
    assert.equal(errors, undefined);
    assert.deepEqual(data.places, [{ id: '5', name: 'Senso-ji Temple', category: 'attraction' }]);
    assert.equal(data.placesConfig.googlePlaces, true);
    assert.deepEqual(data.nearbyPlaces[0], { googlePlaceId: 'ChIJabc', name: 'Ichiran', type: 'Ramen restaurant', rating: 4.5, ratingCount: 1200 });
    assert.deepEqual(data.locatePlace, { name: 'Tokyo', viewport: { north: 36, west: 139 } });
    assert.equal(data.nowhere, null);
    const nearby = new URL(tripCalls().find((r) => r.url.startsWith('/api/places/nearby')).url, 'http://x');
    assert.equal(nearby.searchParams.get('radius'), '1500');
    assert.equal(nearby.searchParams.get('category'), 'food');

    const anon = await gql('{ places { id } }', { auth: false });
    assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('tripNotes: the LLM service gets the trip id, the user id from the user service and the caller token', async () => {
    seen.length = 0;
    const { data, errors } = await gql('{ tripNotes(tripId: 1) { tripId destination startDate source generatedAt notes { category priority title day itemId } } }');
    assert.equal(errors, undefined);
    assert.deepEqual(data.tripNotes.notes, [{ category: 'itinerary', priority: 'high', title: 'Too early', day: 1, itemId: '9' }]);
    assert.equal(data.tripNotes.tripId, '1');
    assert.equal(data.tripNotes.startDate, '2027-01-28');
    const call = seen.find((r) => r.service === 'llm');
    assert.deepEqual(call.body, { trip_id: 1 });
    assert.equal(call.userId, '7');
    assert.equal(call.authorization, `Bearer ${token}`);

    const missing = await gql('{ tripNotes(tripId: 99) { tripId } }');
    assert.equal(missing.errors[0].extensions.code, 'NOT_FOUND');
    const anon = await gql('{ tripNotes(tripId: 1) { tripId } }', { auth: false });
    assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('advice: the user id comes from the user service, never from the client', async () => {
    seen.length = 0;
    const list = await gql('{ myAdvice(tripId: 1, limit: 5) { id tripId topic prompt content source createdAt } }');
    assert.equal(list.errors, undefined);
    assert.deepEqual(list.data.myAdvice, [{ id: '1', tripId: '1', topic: 'packing', prompt: 'What to pack?', content: 'Layers.',
        source: 'user', createdAt: '2026-11-06T18:00:00.000Z' }]);
    const listReq = seen.find((r) => r.service === 'llm');
    assert.equal(listReq.userId, '7'); // the caller goes as X-User-Id; the LLM service lists only that user's advice
    const listCall = new URL(listReq.url, 'http://x');
    assert.equal(listCall.searchParams.get('userId'), null);
    assert.equal(listCall.searchParams.get('tripId'), '1');
    assert.equal(listCall.searchParams.get('sort'), 'created_at');
    assert.equal(listCall.searchParams.get('order'), 'desc');
    assert.equal(listCall.searchParams.get('limit'), '5');

    seen.length = 0;
    const asked = await gql('mutation { askAdvice(tripId: 1, topic: packing, prompt: "What to pack?") { id content source tripId } }');
    assert.equal(asked.errors, undefined);
    assert.deepEqual(asked.data.askAdvice, { id: '2', content: 'Pack layers.', source: 'stub', tripId: '1' });
    const askReq = seen.find((r) => r.service === 'llm');
    assert.equal(askReq.userId, '7'); // the LLM service sets user_id from this header
    assert.deepEqual(askReq.body, { trip_id: 1, topic: 'packing', prompt: 'What to pack?' });

    // A proposed change comes back for the confirm card; nothing was added (no call to the trip service).
    seen.length = 0;
    const proposed = await gql('mutation { askAdvice(tripId: 1, prompt: "Find SEA to HND and add it to my trip") { pendingAction { type tripId tripTitle summary flight { id flightNumber } } } }');
    assert.equal(proposed.errors, undefined);
    assert.deepEqual(proposed.data.askAdvice.pendingAction, { type: 'add_flight_to_trip', tripId: '1', tripTitle: 'Tokyo',
        summary: 'Add ANA NH 177 (SEA → HND, $912.00) to Tokyo', flight: { id: '1', flightNumber: 'NH 177' } });
    assert.equal(seen.filter((r) => r.service === 'trip').length, 0);
    const plain = await gql('mutation { askAdvice(prompt: "What to pack?") { pendingAction { type } } }');
    assert.equal(plain.data.askAdvice.pendingAction, null);

    // The schema has no way to pass a user id at all
    const forged = await gql('mutation { askAdvice(userId: "99", prompt: "x") { id } }');
    assert.equal(forged.errors[0].extensions.code, 'GRAPHQL_VALIDATION_FAILED');

    seen.length = 0;
    for (const query of ['{ myAdvice { id } }', 'mutation { askAdvice(prompt: "x") { id } }']) {
        const anon = await gql(query, { auth: false });
        assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED', query);
    }
    assert.equal(seen.filter((r) => r.service === 'llm').length, 0);
});

test('pre-trip notes chain, last step: saveTripNotesToChecklist asks the LLM service, as the caller, to hand the notes over', async () => {
    const notes = await gql('{ tripNotes(tripId: 1) { id tripId } }');
    assert.equal(notes.errors, undefined);
    assert.deepEqual(notes.data.tripNotes, { id: '4', tripId: '1' });

    seen.length = 0;
    const saved = await gql('mutation { saveTripNotesToChecklist(notesId: 4) { added skipped items { id title priority done day } } }');
    assert.equal(saved.errors, undefined);
    assert.deepEqual(saved.data.saveTripNotesToChecklist, {
        added: 1, skipped: 0, items: [{ id: '5', title: 'Check the entry rules', priority: 'high', done: false, day: null }],
    });
    const [call] = seen.filter((r) => r.service === 'llm');
    assert.equal(call.method, 'POST');
    assert.equal(call.url, '/api/advice/trip-notes/4/checklist');
    assert.equal(call.userId, '7');
    assert.equal(seen.filter((r) => r.service === 'trip').length, 0, 'the gateway does not write the checklist itself');

    const missing = await gql('mutation { saveTripNotesToChecklist(notesId: 9) { added } }');
    assert.equal(missing.errors[0].extensions.code, 'NOT_FOUND');
    const anon = await gql('mutation { saveTripNotesToChecklist(notesId: 4) { added } }', { auth: false });
    assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED');
});

test('checklist: read on the trip, ticked and removed through the Trip Service as the caller', async () => {
    seen.length = 0;
    const { data, errors } = await gql('{ trip(id: 1) { checklist { id category priority title detail day done createdAt } } }');
    assert.equal(errors, undefined);
    const { tripId, ...asked } = CHECK_ITEM; // tripId was not asked for
    assert.deepEqual(data.trip.checklist, [{ ...asked, id: '5' }]);

    const ticked = await gql('mutation { setChecklistItemDone(tripId: 1, itemId: 5, done: true) { id done } }');
    assert.deepEqual(ticked.data.setChecklistItemDone, { id: '5', done: true });
    const removed = await gql('mutation { removeChecklistItem(tripId: 1, itemId: 5) }');
    assert.equal(removed.data.removeChecklistItem, true);

    const calls = tripCalls().filter((r) => r.url.includes('/checklist'));
    assert.deepEqual(calls.map((r) => `${r.method} ${r.url}`), [
        'GET /api/trips/1/checklist', 'PATCH /api/trips/1/checklist/5', 'DELETE /api/trips/1/checklist/5',
    ]);
    assert.deepEqual(calls[1].body, { done: true });
    assert.ok(calls.every((r) => r.userId === '7'));
});

test('metrics: admins only, counts the calls to each service and adds the AI usage from the LLM service', async () => {
    const anon = await gql('{ metrics { since } }', { auth: false });
    assert.equal(anon.errors[0].extensions.code, 'UNAUTHENTICATED');
    const regular = await gql('{ metrics { since } }');
    assert.equal(regular.errors[0].extensions.code, 'FORBIDDEN');
    assert.equal(regular.errors[0].extensions.status, 403);
    assert.equal(regular.errors[0].message, 'Only admins can see the system dashboard');
    assert.equal(regular.data, null);

    // The earlier tests went through the gateway, so the flight service has traffic, including 404s
    const { data, errors } = await gql(`{ metrics {
        bucketSeconds windowSeconds
        services { name label requests errors errorRate totalClientErrors series { requests } }
        ai { model requests outcomes { llm fallback } modelCalls { total rateLimited } tokens { total } validation { invalid retried recovered } features { feature tokens } }
        aiError
    } }`, { as: adminToken });
    assert.equal(errors, undefined);
    const m = data.metrics;
    assert.equal(m.bucketSeconds, 10);
    assert.equal(m.windowSeconds, 600);
    assert.deepEqual(m.services.map((s) => s.name), ['user', 'trip', 'flight', 'hotel', 'carRental', 'search', 'llm']);
    const flight = m.services.find((s) => s.name === 'flight');
    assert.ok(flight.requests > 0);
    assert.ok(flight.totalClientErrors > 0, 'flight(id: 999) was a 404');
    assert.equal(flight.series.length, 60);
    assert.equal(flight.series.reduce((sum, p) => sum + p.requests, 0), flight.requests);
    assert.ok(m.services.find((s) => s.name === 'user').requests > 0, 'login checks are counted too');
    assert.equal(m.aiError, null);
    assert.deepEqual(m.ai.modelCalls, { total: 4, rateLimited: 1 });
    assert.equal(m.ai.tokens.total, 1200);
    assert.deepEqual(m.ai.validation, { invalid: 2, retried: 2, recovered: 1 });
    assert.deepEqual(m.ai.features, [{ feature: 'advice', tokens: 1000 }]);
});
