// Advice belongs to one user: the CRUD routes take the caller from X-User-Id (set by the gateway) and never
// show, change or delete another user's advice. Runs the real app against an in-memory stand-in for PostgreSQL.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const resource = require('../src/resource');

// Understands only the statements crud.js sends; WHERE clauses are "column = $n" joined by AND.
function fakePool(rows) {
    let nextId = Math.max(0, ...rows.map((r) => r.id)) + 1;
    const matches = (where, params) => (row) => !where || where.split(' AND ').every((clause) => {
        const [, col, n] = clause.match(/^(\w+) = \$(\d+)$/);
        return String(row[col]) === String(params[n - 1]);
    });
    const whereOf = (sql) => sql.match(/WHERE (.+?)(?: ORDER BY| RETURNING|$)/)?.[1];
    return {
        async query(sql, params = []) {
            sql = sql.replace(/\s+/g, ' ').trim();
            if (sql.startsWith('SELECT COUNT(*)')) return { rows: [{ n: rows.filter(matches(whereOf(sql), params)).length }] };
            if (sql.startsWith('SELECT *')) return { rows: rows.filter(matches(whereOf(sql), params)) };
            if (sql.startsWith('INSERT')) {
                const cols = sql.match(/\(([^)]+)\) VALUES/)[1].split(', ');
                const row = { id: nextId++, ...Object.fromEntries(cols.map((c, i) => [c, params[i]])), created_at: new Date().toISOString() };
                rows.push(row);
                return { rows: [row] };
            }
            if (sql.startsWith('UPDATE')) {
                const sets = sql.match(/SET (.+) WHERE/)[1].split(', ').map((s) => s.match(/^(\w+) = \$(\d+)$/));
                const id = params[Number(sql.match(/WHERE id = \$(\d+)/)[1]) - 1];
                const row = rows.find((r) => r.id === id);
                for (const [, col, n] of sets) row[col] = params[n - 1];
                return { rows: [row] };
            }
            if (sql.startsWith('DELETE')) {
                const gone = rows.filter(matches(whereOf(sql), params));
                for (const row of gone) rows.splice(rows.indexOf(row), 1);
                return { rowCount: gone.length };
            }
            throw new Error(`fake pool does not understand: ${sql}`);
        },
    };
}

// A real cache shape (Map), so the test can show one user's cached list is never sent to another.
function mapCache() {
    const map = new Map();
    return { enabled: true, get: async (k) => map.get(k) ?? null, set: async (k, v) => { map.set(k, v); }, clear: async () => map.clear() };
}

const ALICE = '1';
const BOB = '2';
let rows;
let base;
let server;

before(async () => {
    rows = [
        { id: 1, user_id: ALICE, trip_id: 1, topic: 'packing', prompt: 'Alice asks', content: 'For Alice', source: 'user' },
        { id: 2, user_id: BOB, trip_id: 9, topic: 'food', prompt: 'Bob asks', content: 'For Bob', source: 'user' },
    ];
    const app = createApp({
        pool: fakePool(rows), cache: mapCache(), resource, serviceName: 'llm-service',
        hooks: { beforeCreate: (values) => Object.assign(values, { model: 'user', source: 'user' }) },
    });
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${server.address().port}/api/advice`;
});
after(() => server.close());

async function call(path, { as, method = 'GET', body } = {}) {
    const headers = { ...(as ? { 'X-User-Id': as } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) };
    const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, cache: res.headers.get('X-Cache'), body: text ? JSON.parse(text) : null };
}

test('every route needs X-User-Id: 401 without it', async () => {
    for (const [method, path] of [['GET', ''], ['GET', '/1'], ['POST', ''], ['PATCH', '/1'], ['PUT', '/1'], ['DELETE', '/1']]) {
        const res = await call(path, { method, body: method === 'GET' || method === 'DELETE' ? undefined : { prompt: 'x' } });
        assert.equal(res.status, 401, `${method} ${path}`);
        assert.equal(res.body.error.code, 'UNAUTHORIZED');
    }
    const forged = await call('', { as: 'u1' });
    assert.equal(forged.status, 401, 'the header must be a user id');
    assert.equal(rows.length, 2);
});

test('the list is only the caller\'s advice, whatever userId asks for, and the cache keeps users apart', async () => {
    const anon = await call('?userId=2');
    assert.equal(anon.status, 401);

    const mine = await call('?userId=2', { as: ALICE });
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.data.map((r) => r.id), [1]);
    assert.equal(mine.body.total, 1);

    // Same URL, other user: not Alice's cached answer.
    const bob = await call('?userId=2', { as: BOB });
    assert.equal(bob.cache, 'MISS');
    assert.deepEqual(bob.body.data.map((r) => r.id), [2]);
    const again = await call('?userId=2', { as: ALICE });
    assert.equal(again.cache, 'HIT');
    assert.deepEqual(again.body.data.map((r) => r.id), [1]);
});

test('another user\'s advice is "not found" for reading, changing and deleting', async () => {
    assert.equal((await call('/1', { as: ALICE })).body.content, 'For Alice');
    for (const [method, body] of [['GET'], ['PATCH', { content: 'hacked' }], ['PUT', { prompt: 'hacked' }], ['DELETE']]) {
        const res = await call('/1', { as: BOB, method, body });
        assert.equal(res.status, 404, method);
        assert.equal(res.body.error.code, 'NOT_FOUND');
        assert.equal(res.body.error.message, 'Advice 1 not found', 'the same answer as a missing id');
    }
    assert.equal(rows.find((r) => r.id === 1).content, 'For Alice');
});

test('a new record belongs to the caller; naming someone else is refused', async () => {
    const created = await call('', { as: ALICE, method: 'POST', body: { prompt: 'Mine', content: 'Saved' } });
    assert.equal(created.status, 201);
    assert.equal(created.body.user_id, ALICE);

    const own = await call('', { as: ALICE, method: 'POST', body: { user_id: ALICE, prompt: 'Also mine', content: 'Saved' } });
    assert.equal(own.status, 201);

    const count = rows.length;
    const forged = await call('', { as: ALICE, method: 'POST', body: { user_id: BOB, prompt: 'As Bob', content: 'x' } });
    assert.equal(forged.status, 403);
    assert.equal(forged.body.error.code, 'FORBIDDEN');
    assert.equal(rows.length, count);

    // Validation still runs, after the owner is filled in.
    const bad = await call('', { as: ALICE, method: 'POST', body: {} });
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.body.error.details.map((d) => d.field), ['prompt']);
});

test('the owner can update and delete; the owner cannot be changed', async () => {
    const moved = await call('/1', { as: ALICE, method: 'PATCH', body: { user_id: BOB } });
    assert.equal(moved.status, 403);
    const replaced = await call('/1', { as: ALICE, method: 'PUT', body: { user_id: BOB, prompt: 'x' } });
    assert.equal(replaced.status, 403);
    assert.equal(rows.find((r) => r.id === 1).user_id, ALICE);

    const patched = await call('/1', { as: ALICE, method: 'PATCH', body: { content: 'Updated' } });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.content, 'Updated');
    const put = await call('/1', { as: ALICE, method: 'PUT', body: { prompt: 'Replaced' } });
    assert.equal(put.status, 200);
    assert.equal(put.body.user_id, ALICE, 'PUT keeps the owner');

    assert.equal((await call('/1', { as: ALICE, method: 'DELETE' })).status, 204);
    assert.equal((await call('/1', { as: ALICE })).status, 404);
    assert.ok(rows.some((r) => r.id === 2), "Bob's advice is untouched");
});
