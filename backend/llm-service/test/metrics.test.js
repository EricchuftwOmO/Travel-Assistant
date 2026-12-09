// AI usage counter: outcomes, model calls, tokens and failure kinds.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAiMetrics, failureKind } = require('../src/metrics');

test('counts requests by feature and outcome, and failures per bucket', () => {
    const clock = 50_000;
    const m = createAiMetrics({ now: () => clock });
    m.recordRequest('advice', 'llm', 1000);
    m.recordRequest('advice', 'failed', 3000);
    m.recordRequest('trip-notes', 'fallback', 2000);
    m.recordRequest('trip-notes', 'stub', 10);
    m.recordRequest('other', 'llm', 1);     // unknown feature: ignored

    const s = m.snapshot();
    assert.equal(s.requests, 4);
    assert.deepEqual(s.outcomes, { llm: 1, stub: 1, fallback: 1, failed: 1 });
    assert.equal(s.avgMs, 1502.5);
    assert.equal(s.series.length, 60);
    assert.deepEqual(s.series.at(-1), { t: new Date(50_000).toISOString(), requests: 4, failures: 2, tokens: 0 });
    assert.deepEqual(s.features.map((f) => [f.feature, f.requests]), [['advice', 2], ['trip-notes', 2]]);
});

test('model calls add up tokens; failed calls are sorted by kind', async () => {
    const m = createAiMetrics();
    await m.modelCall('advice', async () => ({ usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 } }));
    await m.modelCall('trip-notes', async () => ({ usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    await assert.rejects(m.modelCall('advice', async () => { throw Object.assign(new Error('Rate limit reached'), { status: 429 }); }));
    await assert.rejects(m.modelCall('advice', async () => { throw Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' }); }));

    const s = m.snapshot();
    assert.deepEqual(s.tokens, { prompt: 110, completion: 45, total: 155 });
    assert.deepEqual(s.modelCalls, { total: 4, failed: 2, rate_limited: 1, timeout: 1, other: 0 });
    assert.deepEqual(s.features.map((f) => f.tokens), [140, 15]);
});

test('failureKind', () => {
    assert.equal(failureKind({ status: 429 }), 'rate_limited');
    assert.equal(failureKind(Object.assign(new Error('x'), { name: 'TimeoutError' })), 'timeout');
    assert.equal(failureKind(new Error('Connection error.')), 'other');
});
