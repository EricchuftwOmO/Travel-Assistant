// The pre-trip notes chain's last step: the validated notes are stored, and after the traveler confirms they go
// to the Trip Service as the trip's checklist. Fake user and trip services, a fake model, an in-memory store.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { notesRouter } = require('../src/notes');
const { memoryNotesStore } = require('../src/notesStore');

// Trip 7 belongs to user 3: Taipei, 3 days, no places planned.
const TRIP = { id: 7, ownerId: 3, title: 'Taipei Trip', destination: 'Taipei', startDate: '2027-01-31', endDate: '2027-02-02', flights: [] };
const DAYS = [1, 2, 3].map((n) => ({ dayNumber: n, date: `2027-0${n === 1 ? '1-31' : `2-0${n - 1}`}`, placeCount: 0 }));
const MODEL_NOTES = [
    { category: 'culture', priority: 'medium', title: 'Queue politely', detail: 'People line up for the MRT.', day: null, item_id: null },
    { category: 'weather', priority: 'low', title: 'Bring a light jacket', detail: 'Evenings are cool in February.', day: 2, item_id: null },
];

// Like the user and trip services. The trip service keeps the checklist titles it was sent, so a second save skips them.
function fakeServices({ checklistStatus = 201, tripDown = false } = {}) {
    const calls = [];
    const titles = new Set();
    const fetchImpl = async (url, init = {}) => {
        const u = new URL(url);
        const body = init.body ? JSON.parse(init.body) : undefined;
        calls.push({ method: init.method || 'GET', path: u.pathname, userId: init.headers?.['X-User-Id'], body });
        const reply = (status, json) => ({ ok: status < 300, status, json: async () => json });
        if (u.pathname === '/api/users/me') return reply(200, { country: 'United States' });
        if (tripDown && init.method === 'POST') throw new Error('connect ECONNREFUSED');
        if (init.headers?.['X-User-Id'] !== '3' || !u.pathname.startsWith('/api/trips/7')) return reply(404, {});
        if (u.pathname === '/api/trips/7') return reply(200, TRIP);
        if (u.pathname === '/api/trips/7/itineraries') return reply(200, DAYS);
        if (u.pathname === '/api/trips/7/checklist' && init.method === 'POST') {
            if (checklistStatus !== 201) return reply(checklistStatus, { error: { code: 'BAD_REQUEST', message: 'Request validation failed' } });
            const fresh = body.items.filter((i) => !titles.has(i.title));
            fresh.forEach((i) => titles.add(i.title));
            return reply(201, { added: fresh.length, skipped: body.items.length - fresh.length, items: [...titles].map((title, i) => ({ id: i + 1, title })) });
        }
        return reply(404, {});
    };
    return { fetchImpl, calls };
}

async function start({ store = memoryNotesStore(), ...options } = {}) {
    const app = express();
    app.use(express.json());
    app.use('/api/advice', notesRouter({
        userServiceUrl: 'http://user', tripServiceUrl: 'http://trip', complete: async () => JSON.stringify({ notes: MODEL_NOTES }), store, ...options,
    }));
    app.use((err, req, res, next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message } }));
    const server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}/api/advice/trip-notes`;
    const post = async (path, body, user = '3') => {
        const res = await fetch(`${base}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(user ? { 'X-User-Id': user } : {}) },
            body: JSON.stringify(body ?? {}),
        });
        return { status: res.status, body: await res.json() };
    };
    return { post, store, close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) };
}

// Silences the chain's step logs for one call, and returns them.
const logged = async (fn) => {
    const saved = { log: console.log, warn: console.warn, error: console.error };
    const lines = [];
    console.log = console.warn = console.error = (line) => lines.push(line);
    try { await fn(); } finally { Object.assign(console, saved); }
    return lines;
};

test('the notes come back with an id, and exactly those notes are stored for the user and trip', async () => {
    const { fetchImpl } = fakeServices();
    const app = await start({ fetchImpl });
    try {
        let res;
        const lines = await logged(async () => { res = await app.post('', { trip_id: 7 }); });
        assert.equal(res.status, 200);
        assert.equal(res.body.id, 1);
        const [row] = app.store.rows;
        assert.equal(row.user_id, 3);
        assert.equal(row.trip_id, 7);
        assert.equal(row.source, 'llm');
        assert.deepEqual(row.notes, res.body.notes);
        assert.ok(row.notes.some((n) => n.title === 'Queue politely'));
        // each step is logged with its result and latency
        assert.match(lines.join('\n'), /trip 7: user-service \+ trip-service \((no )?profile\) -> ok in \d+ ms/);
        assert.match(lines.join('\n'), /trip 7: model \+ validation -> llm, \d+ notes in \d+ ms/);
    } finally { await app.close(); }
});

test('POST /trip-notes/:id/checklist sends the stored notes to the Trip Service as the user, then marks them saved', async () => {
    const { fetchImpl, calls } = fakeServices();
    const app = await start({ fetchImpl });
    try {
        let created;
        await logged(async () => { created = (await app.post('', { trip_id: 7 })).body; });
        calls.length = 0;

        let res;
        const lines = await logged(async () => { res = await app.post(`/${created.id}/checklist`); });
        assert.equal(res.status, 201);
        assert.equal(res.body.notes_id, created.id);
        assert.equal(res.body.trip_id, 7);
        assert.equal(res.body.added, created.notes.length);
        assert.equal(res.body.skipped, 0);

        // one call: POST to the trip's checklist, as user 3, with the stored notes (category, priority, title, detail, day)
        assert.equal(calls.length, 1);
        const [call] = calls;
        assert.equal(call.method, 'POST');
        assert.equal(call.path, '/api/trips/7/checklist');
        assert.equal(call.userId, '3');
        assert.deepEqual(call.body.items, created.notes.map(({ category, priority, title, detail, day }) => ({ category, priority, title, detail, day })));
        assert.ok(app.store.rows[0].saved_at);
        assert.match(lines.join('\n'), /trip 7: trip-service POST checklist \(notes 1\) -> 201, added \d+, skipped 0 in \d+ ms/);

        // Saving again adds nothing: the Trip Service skips the titles it has
        let again;
        await logged(async () => { again = await app.post(`/${created.id}/checklist`); });
        assert.equal(again.status, 201);
        assert.equal(again.body.added, 0);
        assert.equal(again.body.skipped, created.notes.length);
    } finally { await app.close(); }
});

test("another user's notes, a missing id or no signed-in user: nothing is sent to the Trip Service", async () => {
    const { fetchImpl, calls } = fakeServices();
    const app = await start({ fetchImpl });
    try {
        let created;
        await logged(async () => { created = (await app.post('', { trip_id: 7 })).body; });
        calls.length = 0;
        assert.equal((await app.post(`/${created.id}/checklist`, {}, '4')).status, 404);
        assert.equal((await app.post('/999/checklist')).status, 404);
        assert.equal((await app.post('/abc/checklist')).status, 400);
        assert.equal((await app.post(`/${created.id}/checklist`, {}, null)).status, 401);
        assert.equal(calls.length, 0);
        assert.equal(app.store.rows[0].saved_at, null);
    } finally { await app.close(); }
});

test('a Trip Service that is down or refuses the notes is a 502, and the notes are not marked saved', async () => {
    for (const options of [{ tripDown: true }, { checklistStatus: 400 }]) {
        const app = await start({ fetchImpl: fakeServices(options).fetchImpl });
        try {
            let created;
            await logged(async () => { created = (await app.post('', { trip_id: 7 })).body; });
            let res;
            await logged(async () => { res = await app.post(`/${created.id}/checklist`); });
            assert.equal(res.status, 502, JSON.stringify(options));
            assert.equal(res.body.error.code, 'SERVICE_UNAVAILABLE');
            assert.equal(app.store.rows[0].saved_at, null);
        } finally { await app.close(); }
    }
});

test('without a store the notes still work (id null) and the checklist step is 503', async () => {
    const app = await start({ fetchImpl: fakeServices().fetchImpl, store: null });
    try {
        let res;
        await logged(async () => { res = await app.post('', { trip_id: 7 }); });
        assert.equal(res.status, 200);
        assert.equal(res.body.id, null);
        assert.equal((await app.post('/1/checklist')).status, 503);
    } finally { await app.close(); }
});
