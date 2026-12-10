// The zod schemas the model's output must pass.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkModelNotes, SearchFlightsArgs, AgentResult } = require('../src/schemas');

const facts = { plan: [{ day: 1, items: [{ item_id: 11 }] }, { day: 2, items: [] }, { day: 3, items: [{ item_id: 12 }] }] };

test('notes: not JSON, wrong shape and no notes are invalid, with a reason', () => {
    assert.deepEqual(checkModelNotes('Sure! Here you go', facts), { notes: null, problems: ['reply: is not valid JSON'], dropped: 0 });
    assert.deepEqual(checkModelNotes('[1]', facts).problems, ['reply: must be a JSON object with a "notes" array']);
    assert.deepEqual(checkModelNotes('{"notes":"x"}', facts).problems, ['notes: "notes" must be an array']);
    assert.deepEqual(checkModelNotes('{"notes":[]}', facts).problems, ['notes: has no notes']);
});

test('notes: each note is normalised, and bad ones are dropped with a reason', () => {
    const { notes, problems, dropped } = checkModelNotes({
        notes: [
            { category: ' Culture ', priority: 'URGENT', title: '  Tipping   is rare ', detail: 'Not expected.' },
            { category: 'itinerary', title: 'Night market', detail: 'Go hungry.', day: 1, item_id: '12' },
            { category: 'parties', title: 'x', detail: 'y' },
            { category: 'weather', title: 'x'.repeat(81), detail: 'y' },
            { category: 'itinerary', title: 'x', detail: 'y', item_id: 999 },
            { category: 'itinerary', title: 'x', detail: 'y', day: 1.5 },
            { category: 'weather', detail: 'no title' },
        ],
    }, facts);
    assert.equal(dropped, 5);
    assert.deepEqual(notes, [
        { category: 'culture', priority: 'medium', title: 'Tipping is rare', detail: 'Not expected.', day: null, item_id: null },
        { category: 'itinerary', priority: 'medium', title: 'Night market', detail: 'Go hungry.', day: 3, item_id: 12 },
    ]);
    assert.deepEqual(problems, [
        'notes.2.category: must be one of entry, culture, weather, money, transport, electricity, health, safety, itinerary',
        'notes.3.title: is longer than 80 characters',
        'notes.4.item_id: the trip has no place 999',
        'notes.5.day: must be a whole number',
        'notes.6.title: is missing',
    ]);
});

test('search_flights arguments: codes upper-cased, empty values dropped, bad values explained', () => {
    const args = SearchFlightsArgs.parse({ origin: ' sea', destination: 'nrt', departDate: '', maxPrice: '700' });
    assert.deepEqual(JSON.parse(JSON.stringify(args)), { origin: 'SEA', destination: 'NRT', maxPrice: 700 });
    const bad = SearchFlightsArgs.safeParse({ origin: 'SEA', destination: 42, departDate: 'tomorrow' });
    assert.deepEqual(bad.error.issues.map((i) => i.message), ['destination must be a 3-letter IATA code', 'departDate must be YYYY-MM-DD']);
});

test('the advice result: an answer, known tool steps and at most 5 flights', () => {
    const flight = { id: 1, airline: 'ANA', flight_number: 'NH 177', origin: 'SEA', destination: 'HND', price: '912.00', depart_local: '2027-01-28 19:40' };
    const ok = AgentResult.parse({ content: ' Hi ', steps: [{ tool: 'search_flights', summary: 'Searched', count: 1 }], flights: [flight], pending_action: null });
    assert.equal(ok.content, 'Hi');
    assert.equal(ok.flights[0].depart_local, '2027-01-28 19:40'); // extra fields are kept for the cards
    assert.equal(AgentResult.safeParse({ content: 'x', steps: [{ tool: 'drop_table', summary: 'x', count: 0 }], flights: [], pending_action: null }).success, false);
    assert.equal(AgentResult.safeParse({ content: 'x', steps: [], flights: Array(6).fill(flight), pending_action: null }).success, false);
    const pending = { type: 'add_flight_to_trip', trip_id: 1, trip_title: 'Japan Trip', flight, summary: 'Add ANA NH 177 to Japan Trip' };
    assert.equal(AgentResult.safeParse({ content: 'x', steps: [], flights: [flight], pending_action: pending }).success, true);
    assert.equal(AgentResult.safeParse({ content: 'x', steps: [], flights: [], pending_action: { ...pending, type: 'delete_trip' } }).success, false);
});
