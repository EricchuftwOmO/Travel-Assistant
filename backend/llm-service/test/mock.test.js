// Mock mode: realistic sample answers through the same tool-calling chain, no model calls.

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { isMockMode, readPrompt, findAirports, subjectOf, wantsToAdd, CANNED } = require('../src/mock');
const { generateAdvice } = require('../src/llm');

const saved = {};
beforeEach(() => { for (const k of ['AI_MOCK', 'GROQ_API_KEY']) saved[k] = process.env[k]; });
afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
});

const TRIP_NOTE = '\n\n(Trip: Winter trip, Kyoto, Japan, 2027-01-28 to 2027-02-03)';
const FLIGHTS = [
    { id: 7, airline: 'ANA', flight_number: 'NH 177', origin: 'SEA', destination: 'HND', depart_local: '2027-01-28 19:40',
        arrive_local: '2027-01-30 00:10', stops: 0, price: '912.00' },
    { id: 8, airline: 'JAL', flight_number: 'JL 67', origin: 'SEA', destination: 'HND', depart_local: '2027-01-28 13:00',
        arrive_local: '2027-01-29 16:00', stops: 1, price: '1040.00' },
];
const flightService = (flights, seen = []) => async (url) => {
    seen.push(String(url));
    return { ok: true, json: async () => ({ data: flights }), headers: { get: () => 'catalog' } };
};

test('mock mode is on with AI_MOCK=true, or without an API key', () => {
    process.env.GROQ_API_KEY = 'gsk_test';
    process.env.AI_MOCK = 'true';
    assert.equal(isMockMode(), true);
    process.env.AI_MOCK = 'false';
    assert.equal(isMockMode(), false);
    delete process.env.GROQ_API_KEY;
    assert.equal(isMockMode(), true);
});

test('reads the question and the trip the chat adds, even when the destination has a comma', () => {
    const read = readPrompt(`Topic: general\nQuestion: What should I pack?${TRIP_NOTE}`);
    assert.equal(read.question, 'What should I pack?');
    assert.equal(read.topic, 'general');
    assert.deepEqual(read.trip, { title: 'Winter trip', destination: 'Kyoto, Japan', start: '2027-01-28', end: '2027-02-03' });
    assert.equal(readPrompt('Topic: food\nQuestion: Best ramen?').trip, null);
});

test('finds two airports from codes or city names', () => {
    assert.deepEqual(findAirports('Flights from SEA to HND on 2027-01-28'), ['SEA', 'HND']);
    assert.deepEqual(findAirports('flights from New York to Tokyo'), ['JFK', 'HND']);
    assert.deepEqual(findAirports('How do I find cheap flights for the trip?'), []);
});

test('picks the subject from the question, then from the topic', () => {
    assert.equal(subjectOf('What should I pack for Tokyo?', 'general'), 'packing');
    assert.equal(subjectOf('Must-try food in Osaka?', 'general'), 'food');
    assert.equal(subjectOf('How should I get around Seoul?', 'general'), 'transport');
    assert.equal(subjectOf('Do I need a visa?', 'general'), 'entry');
    assert.equal(subjectOf('Any tips?', 'budget'), 'budget');
    assert.equal(subjectOf('Hello', 'general'), 'general');
});

test('canned answers are real advice: several lines, no prices or jokes', () => {
    for (const [subject, write] of Object.entries(CANNED)) {
        const text = write('Tokyo', { start: '2027-01-28', end: '2027-02-03' }).join('\n');
        assert.ok(text.split('\n').length >= 4, subject);
        assert.doesNotMatch(text, /\$\d/, subject);
        assert.match(text, /Tokyo/, subject);
    }
});

test('a packing question gets a sample answer for the trip, labelled stub, without calling the model', async () => {
    process.env.GROQ_API_KEY = 'gsk_test';
    process.env.AI_MOCK = 'true';
    const answer = await generateAdvice({ topic: 'general', prompt: `What should I pack?${TRIP_NOTE}` });
    assert.equal(answer.source, 'stub');
    assert.equal(answer.model, 'stub');
    assert.match(answer.content, /packing list for Kyoto, Japan in January/);
    assert.match(answer.content, /7 days/);
    assert.equal(answer.tool_steps, null);
});

test('a flight question really searches the flight service and answers from the results', async () => {
    delete process.env.GROQ_API_KEY;
    const seen = [];
    const answer = await generateAdvice(
        { topic: 'general', prompt: 'Find flights from SEA to HND on 2027-01-28' },
        { fetchImpl: flightService(FLIGHTS, seen) },
    );
    const url = new URL(seen[0]);
    assert.equal(url.pathname, '/api/flights');
    assert.equal(url.searchParams.get('origin'), 'SEA');
    assert.equal(url.searchParams.get('destination'), 'HND');
    assert.equal(url.searchParams.get('departDate'), '2027-01-28');
    assert.equal(answer.source, 'stub');
    assert.match(answer.content, /found 2/);
    assert.match(answer.content, /\*\*ANA NH 177\*\* at \*\*\$912\.00\*\*, departing 2027-01-28 19:40/);
    assert.equal(JSON.parse(answer.tool_steps).length, 1);
    assert.deepEqual(JSON.parse(answer.flights).map((f) => f.id), [7, 8]);
});

test('a search that finds nothing says so and suggests another date or airport', async () => {
    delete process.env.GROQ_API_KEY;
    const answer = await generateAdvice({ topic: 'general', prompt: 'flights SEA to CDG' }, { fetchImpl: flightService([]) });
    assert.match(answer.content, /found none/);
    assert.match(answer.content, /another date/);
});

test('a flight question without two airports asks for them', async () => {
    delete process.env.GROQ_API_KEY;
    const answer = await generateAdvice({ topic: 'general', prompt: `Find me a flight${TRIP_NOTE}` });
    assert.match(answer.content, /tell me where you are flying from/);
    assert.match(answer.content, /2027-01-28/);
});

test('catalog flights (UTC times only) are named without times, which the cards show in local time', async () => {
    delete process.env.GROQ_API_KEY;
    const catalog = [{ id: 1, airline: 'Alaska Airlines', flight_number: 'AS 21', origin: 'SEA', destination: 'HND',
        depart_at: '2026-12-01T10:15:00.000Z', arrive_at: '2026-12-02T14:05:00.000Z', stops: 0, price: '845.50' }];
    const answer = await generateAdvice({ topic: 'general', prompt: 'Flights from Seattle to Tokyo' }, { fetchImpl: flightService(catalog) });
    assert.match(answer.content, /\*\*Alaska Airlines AS 21\*\* at \*\*\$845\.50\*\* \(nonstop\)/);
    assert.doesNotMatch(answer.content, /departing/);
});

test('"... and add it to my trip": the mock searches, then proposes the cheapest flight for the open trip', async () => {
    delete process.env.GROQ_API_KEY;
    assert.equal(wantsToAdd('Find flights from SEA to HND and add the cheapest to my trip'), true);
    assert.equal(wantsToAdd('Find flights from SEA to HND'), false);
    const answer = await generateAdvice(
        { topic: 'general', prompt: 'Find flights from SEA to HND on 2027-01-28 and add the cheapest to my trip' + TRIP_NOTE, userId: '1', tripId: 3 },
        { fetchImpl: flightService(FLIGHTS), getTrip: async () => ({ trip: { id: 3, title: 'Winter trip', role: 'owner' } }) },
    );
    assert.equal(answer.source, 'stub');
    const pending = JSON.parse(answer.pending_action);
    assert.equal(pending.flight.id, 7); // the cheapest
    assert.equal(pending.trip_title, 'Winter trip');
    assert.deepEqual(JSON.parse(answer.tool_steps).map((s) => s.tool), ['search_flights', 'add_flight_to_trip']);
    assert.match(answer.content, /confirm it in the card below/);
});

test('the mock says why it could not propose (no trip open) and leaves Add to Trip to the user', async () => {
    delete process.env.GROQ_API_KEY;
    const answer = await generateAdvice(
        { topic: 'general', prompt: 'Find flights from SEA to HND and add the cheapest to my trip', userId: '1' },
        { fetchImpl: flightService(FLIGHTS), getTrip: async () => ({ error: 'unused' }) },
    );
    assert.equal(answer.pending_action, null);
    assert.match(answer.content, /couldn't set it up for your trip: no trip is open/);
});
