// The tool-calling chain with a scripted fake model and a fake flight service (no network, no key).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runAgent, readArgs, MAX_TOOL_CALLS } = require('../src/agent');
const { generateAdvice } = require('../src/llm');

const quiet = { log() {}, warn() {}, error() {} };
const NOW = () => new Date('2026-11-21T12:00:00Z');

const FLIGHTS = [
    { id: 41, airline: 'Alaska', flight_number: 'AS 123', origin: 'SEA', destination: 'NRT', depart_at: '2026-12-25T19:55:00Z',
      arrive_at: '2026-12-26T06:25:00Z', depart_local: '2026-12-25 11:55', arrive_local: '2026-12-26 15:25', stops: 0, price: '802.00', source: 'serpapi' },
    { id: 42, airline: 'Alaska', flight_number: 'AS 2262', origin: 'SEA', destination: 'NRT', depart_at: '2026-12-25T18:03:00Z',
      arrive_at: '2026-12-26T07:00:00Z', depart_local: '2026-12-25 10:03', arrive_local: '2026-12-26 16:00', stops: 1, price: '578.00', source: 'serpapi' },
];

// A fake model that plays back the given replies and records what it was sent.
function scriptedModel(replies) {
    const sent = [];
    const complete = async (params) => {
        sent.push(JSON.parse(JSON.stringify(params)));
        return replies.shift() || { content: 'done' };
    };
    return { complete, sent };
}

const toolCall = (id, args) => ({ id, type: 'function', function: { name: 'search_flights', arguments: JSON.stringify(args) } });

// A fake flight service answering GET /api/flights.
function fakeFlightService({ flights = FLIGHTS, status = 200, source = 'live' } = {}) {
    const urls = [];
    const fetchImpl = async (url) => {
        urls.push(new URL(url));
        return { ok: status < 300, status, headers: { get: (h) => (h === 'X-Flight-Source' ? source : null) }, json: async () => ({ data: flights }) };
    };
    return { fetchImpl, urls };
}

test('the model searches once, then answers; the flights come back cheapest first', async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'sea', destination: 'NRT', departDate: '2026-12-25' })] },
        { content: 'The cheapest is Alaska AS 2262 at $578 with one stop.' },
    ]);
    const service = fakeFlightService();
    const result = await runAgent({ prompt: 'Cheapest flight Seattle to Tokyo on Dec 25?', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: service.fetchImpl, now: NOW, log: quiet });

    assert.equal(result.content, 'The cheapest is Alaska AS 2262 at $578 with one stop.');
    assert.deepEqual(result.flights.map((f) => f.id), [42, 41]);
    assert.equal(result.steps.length, 1);
    assert.match(result.steps[0].summary, /SEA → NRT on 2026-12-25 \(live\): 2 found/);

    // The search used the model's arguments, upper-cased and sorted by price.
    const url = service.urls[0];
    assert.equal(url.pathname, '/api/flights');
    assert.equal(url.searchParams.get('origin'), 'SEA');
    assert.equal(url.searchParams.get('departDate'), '2026-12-25');
    assert.equal(url.searchParams.get('sort'), 'price');

    // The model was told today's date, and the tool result it saw has real prices only.
    assert.match(model.sent[0].messages[0].content, /Today is 2026-11-21/);
    const toolMessage = model.sent[1].messages.find((m) => m.role === 'tool');
    assert.equal(JSON.parse(toolMessage.content).flights[0].price_usd, 802);
});

test(`the cap: after ${MAX_TOOL_CALLS} searches the model must answer`, async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'SEA', destination: 'NRT', departDate: '2026-12-25' })] },
        { content: '', tool_calls: [toolCall('c2', { origin: 'SEA', destination: 'HND', departDate: '2026-12-25' }), toolCall('c3', { origin: 'SEA', destination: 'KIX', departDate: '2026-12-25' })] },
        { content: 'Here is what I found.' },
    ]);
    const service = fakeFlightService();
    const result = await runAgent({ prompt: 'Compare Tokyo airports', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: service.fetchImpl, now: NOW, log: quiet });

    assert.equal(service.urls.length, MAX_TOOL_CALLS); // the third search was not run
    assert.match(result.steps.at(-1).summary, /limit reached/);
    // After the cap, search_flights is no longer offered (only the proposal tool, since flights were found).
    assert.deepEqual(model.sent.at(-1).tools.map((t) => t.function.name), ['add_flight_to_trip']);
    assert.equal(result.content, 'Here is what I found.');
});

test('a failed search is passed to the model, which explains it', async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'SEA', destination: 'NRT', departDate: '2026-12-25' })] },
        { content: 'Flight search is unavailable right now.' },
    ]);
    const service = fakeFlightService({ status: 502 });
    const result = await runAgent({ prompt: 'Flights?', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: service.fetchImpl, now: NOW, log: quiet });

    const toolMessage = model.sent[1].messages.find((m) => m.role === 'tool');
    assert.match(JSON.parse(toolMessage.content).error, /502/);
    assert.equal(result.flights.length, 0);
    assert.match(result.steps[0].summary, /502/);
});

test('bad arguments from the model are rejected before any search', async () => {
    assert.match(readArgs('{"origin":"Seattle","destination":"NRT"}').error, /IATA/);
    assert.match(readArgs('{"origin":"SEA","destination":"NRT","departDate":"Dec 25"}').error, /YYYY-MM-DD/);
    assert.match(readArgs('not json').error, /JSON/);
    assert.deepEqual(readArgs('{"origin":"sea","destination":"nrt","maxPrice":700}').query.maxPrice, '700');
});

test('an answer with no flight question uses no tools', async () => {
    const model = scriptedModel([{ content: 'Pack layers for Tokyo in winter.' }]);
    const service = fakeFlightService();
    const result = await runAgent({ prompt: 'What to pack for Tokyo?', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: service.fetchImpl, now: NOW, log: quiet });
    assert.equal(service.urls.length, 0);
    assert.deepEqual(result.steps, []);
    assert.equal(model.sent[0].tool_choice, 'auto');
});

test('generateAdvice saves the steps and flights as JSON with the answer', async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'SEA', destination: 'NRT', departDate: '2026-12-25' })] },
        { content: 'Try AS 2262.' },
    ]);
    const service = fakeFlightService();
    const advice = await generateAdvice({ topic: 'general', prompt: 'Flights to Tokyo?' }, { complete: model.complete, fetchImpl: service.fetchImpl });
    assert.equal(advice.source, 'llm');
    assert.equal(JSON.parse(advice.flights)[0].flight_number, 'AS 2262');
    assert.equal(JSON.parse(advice.tool_steps)[0].tool, 'search_flights');
});

// ---------- zod validation and the one retry ----------

test('an empty final answer is retried once, without tools; the second answer is used', async () => {
    const model = scriptedModel([{ content: '   ' }, { content: 'Pack layers for Tokyo in winter.' }]);
    const service = fakeFlightService();
    const result = await runAgent({ prompt: 'What to pack?', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: service.fetchImpl, now: NOW, log: quiet });
    assert.equal(result.content, 'Pack layers for Tokyo in winter.');
    assert.equal(model.sent.length, 2);
    assert.equal(model.sent[1].tool_choice, 'none');
    assert.match(model.sent[1].messages.at(-1).content, /did not pass validation \(answer: is empty\)/);
});

test('two unusable final answers: the chain fails (the service then answers 502 LLM_UNAVAILABLE)', async () => {
    const model = scriptedModel([{ content: '' }, { content: null }]);
    await assert.rejects(
        runAgent({ prompt: 'Hi', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: fakeFlightService().fetchImpl, now: NOW, log: quiet }),
        /no usable answer after a retry/,
    );
    assert.equal(model.sent.length, 2);
    await assert.rejects(
        generateAdvice({ topic: 'general', prompt: 'Hi' }, { complete: scriptedModel([{ content: '' }, { content: '' }]).complete }),
        (err) => err.status === 502 && err.code === 'LLM_UNAVAILABLE',
    );
});

test('search_flights arguments that fail the schema are not run; the model gets the problems back', async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'Seattle', destination: 'NRT', maxPrice: -5 })] },
        { content: 'Which airport do you fly from?' },
    ]);
    const service = fakeFlightService();
    const result = await runAgent({ prompt: 'Flights to Tokyo', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: service.fetchImpl, now: NOW, log: quiet });
    assert.equal(service.urls.length, 0);
    const toolReply = JSON.parse(model.sent[1].messages.at(-1).content);
    assert.match(toolReply.error, /origin must be a 3-letter IATA code; maxPrice must be a positive number/);
    assert.match(result.steps[0].summary, /Search not run/);
});

// ---------- add_flight_to_trip: the second tool only proposes; the user confirms in the app ----------

const addCall = (id, args) => ({ id, type: 'function', function: { name: 'add_flight_to_trip', arguments: JSON.stringify(args) } });
const TRIPS = {
    5: { id: 5, title: 'Japan Trip', role: 'owner' },
    9: { id: 9, title: "Bob's trip", role: 'member' },
};
// A fake trip reader (llm.js reads the trip service as the caller); records the ids it was asked for.
function fakeTrips() {
    const asked = [];
    const getTrip = async (id) => {
        asked.push(Number(id));
        return TRIPS[id] ? { trip: TRIPS[id] } : { error: `trip ${id} was not found among the traveler's trips` };
    };
    return { getTrip, asked };
}
const run = (model, extra = {}) =>
    runAgent({ prompt: 'Find SEA to NRT on Dec 25 and add the cheapest to my trip', complete: model.complete, flightServiceUrl: 'http://flights:3004', fetchImpl: fakeFlightService().fetchImpl, now: NOW, log: quiet, ...extra });

test('search, then add_flight_to_trip: a pending action for the open trip, nothing changed', async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'SEA', destination: 'NRT', departDate: '2026-12-25' })] },
        { content: '', tool_calls: [addCall('c2', { flight_id: 42 })] },
        { content: 'I found Alaska AS 2262 for $578. Confirm it below to add it to Japan Trip.' },
    ]);
    const trips = fakeTrips();
    const result = await run(model, { tripId: 5, getTrip: trips.getTrip });

    assert.deepEqual(trips.asked, [5]); // the trip is read (as the caller), never written
    assert.equal(result.pending_action.type, 'add_flight_to_trip');
    assert.equal(result.pending_action.trip_id, 5);
    assert.equal(result.pending_action.flight.flight_number, 'AS 2262');
    assert.match(result.pending_action.summary, /Add Alaska AS 2262 \(SEA → NRT, \$578\.00\) to Japan Trip/);
    assert.equal(result.steps[1].tool, 'add_flight_to_trip');
    assert.match(result.steps[1].summary, /waiting for your confirmation/);
    // The model was told it has not been added yet.
    const toolMessage = model.sent[2].messages.findLast((m) => m.role === 'tool');
    assert.match(JSON.parse(toolMessage.content).message, /Nothing was added yet.*Do not say it was added/);
});

test('add_flight_to_trip is only offered after a search found flights', async () => {
    const model = scriptedModel([{ content: 'Which airports?' }]);
    await run(model, { tripId: 5, getTrip: fakeTrips().getTrip });
    assert.deepEqual(model.sent[0].tools.map((t) => t.function.name), ['search_flights']);
});

test('a flight the searches did not find, a trip that is not yours, or a member trip is refused', async () => {
    const cases = [
        [{ flight_id: 999 }, 5, /not one of the flights search_flights found/],
        [{ flight_id: 42, trip_id: 77 }, 5, /not found among the traveler's trips/],
        [{ flight_id: 42, trip_id: 9 }, 5, /only the owner/],
        [{ flight_id: 42 }, null, /no trip is open/],
        [{ flight_id: 'abc' }, 5, /flight_id/],
    ];
    for (const [args, tripId, error] of cases) {
        const model = scriptedModel([
            { content: '', tool_calls: [toolCall('c1', { origin: 'SEA', destination: 'NRT', departDate: '2026-12-25' })] },
            { content: '', tool_calls: [addCall('c2', args)] },
            { content: 'I could not set that up.' },
        ]);
        const result = await run(model, { tripId, getTrip: fakeTrips().getTrip });
        assert.equal(result.pending_action, null, JSON.stringify(args));
        assert.match(result.steps[1].summary, /^Not proposed:/);
        assert.match(JSON.parse(model.sent[2].messages.findLast((m) => m.role === 'tool').content).error, error);
    }
});

test('only one proposal per question, and unknown tools are refused', async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'SEA', destination: 'NRT', departDate: '2026-12-25' })] },
        { content: '', tool_calls: [addCall('c2', { flight_id: 42 }), addCall('c3', { flight_id: 41 }),
            { id: 'c4', type: 'function', function: { name: 'delete_trip', arguments: '{"trip_id":5}' } }] },
        { content: 'Confirm it below.' },
    ]);
    const result = await run(model, { tripId: 5, getTrip: fakeTrips().getTrip });
    assert.equal(result.pending_action.flight.id, 42);
    const results = model.sent[2].messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
    assert.match(results[2].error, /only one flight/);
    assert.match(results[3].error, /unknown tool delete_trip/);
    // After the proposal no tool but search is offered (and searches are left), so the model has to answer next.
    assert.deepEqual(model.sent[2].tools.map((t) => t.function.name), ['search_flights']);
});

test('generateAdvice reads the trip as the caller and saves the pending action as JSON', async () => {
    const model = scriptedModel([
        { content: '', tool_calls: [toolCall('c1', { origin: 'SEA', destination: 'NRT', departDate: '2026-12-25' })] },
        { content: '', tool_calls: [addCall('c2', { flight_id: 42 })] },
        { content: 'Confirm it below.' },
    ]);
    const service = fakeFlightService();
    const tripCalls = [];
    const fetchImpl = async (url, options) => {
        if (String(url).includes('/api/trips/')) {
            tripCalls.push({ url: String(url), user: options.headers['X-User-Id'] });
            return { ok: true, status: 200, json: async () => TRIPS[5] };
        }
        return service.fetchImpl(url, options);
    };
    const advice = await generateAdvice({ topic: 'general', prompt: 'Add the cheapest to my trip', userId: '3', tripId: 5 }, { complete: model.complete, fetchImpl });
    assert.equal(tripCalls.length, 1);
    assert.match(tripCalls[0].url, /\/api\/trips\/5$/);
    assert.equal(tripCalls[0].user, '3'); // as the caller, so only their own and shared trips are visible
    const pending = JSON.parse(advice.pending_action);
    assert.equal(pending.trip_title, 'Japan Trip');
    assert.equal(pending.flight.id, 42);
});
