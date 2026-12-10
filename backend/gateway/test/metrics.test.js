// The gateway's traffic counter: buckets, the window and what counts as an error.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createMetrics } = require('../src/metrics');

test('counts calls per service: 5xx and unreachable are errors, 4xx are client errors', () => {
    let clock = 1_000_000;
    const metrics = createMetrics({ now: () => clock });
    metrics.record('trip', 200, 10);
    metrics.record('trip', 404, 20);
    metrics.record('trip', 502, 30);
    metrics.record('trip', 0, 40);      // timed out / down
    metrics.record('unknown', 200, 5);  // not a service the dashboard shows: ignored

    const trip = metrics.snapshot().services.find((s) => s.name === 'trip');
    assert.equal(trip.requests, 4);
    assert.equal(trip.errors, 2);
    assert.equal(trip.errorRate, 0.5);
    assert.equal(trip.totalClientErrors, 1);
    assert.equal(trip.avgMs, 25);
    assert.equal(trip.p95Ms, 40);
    assert.equal(metrics.snapshot().services.some((s) => s.name === 'unknown'), false);
});

test('the window is the last 60 buckets of 10 seconds; older calls only stay in the totals', () => {
    let clock = 0;
    const metrics = createMetrics({ now: () => clock });
    metrics.record('flight', 200, 100);
    clock += 15_000;
    metrics.record('flight', 500, 300);

    let flight = metrics.snapshot().services.find((s) => s.name === 'flight');
    assert.equal(flight.series.length, 60);
    assert.deepEqual(flight.series.slice(-2).map((p) => [p.requests, p.errors]), [[1, 0], [1, 1]]);

    clock += 600_000; // ten minutes later
    flight = metrics.snapshot().services.find((s) => s.name === 'flight');
    assert.equal(flight.requests, 0);
    assert.equal(flight.avgMs, null);
    assert.equal(flight.p95Ms, null);
    assert.equal(flight.totalRequests, 2);
    assert.equal(flight.totalErrors, 1);
});

test('timed() records the status of a response, and 0 for a call that threw', async () => {
    const metrics = createMetrics();
    await metrics.timed('hotel', async () => ({ status: 503 }));
    await assert.rejects(metrics.timed('hotel', async () => { throw new Error('ECONNREFUSED'); }));
    const hotel = metrics.snapshot().services.find((s) => s.name === 'hotel');
    assert.equal(hotel.requests, 2);
    assert.equal(hotel.errors, 2);
});
