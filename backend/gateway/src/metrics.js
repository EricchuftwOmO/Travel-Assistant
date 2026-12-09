// Traffic the gateway sends to each service, kept in memory for the analytics dashboard.
// Every call is counted: REST requests the proxy forwards, the GraphQL resolvers' calls and the
// login checks. Counts are per 10-second bucket for the last 10 minutes, plus totals since the gateway started.
// A server error (5xx, timeout, service down) counts as an error; a 4xx is the client's mistake, counted apart.

const BUCKET_MS = 10_000;
const BUCKETS = 60;
const LATENCY_SAMPLES = 500; // p95 over the most recent calls

// The gateway's config names, as people know the services. Budget and planner have no service.
const SERVICES = [
    ['user', 'User'],
    ['trip', 'Trip'],
    ['flight', 'Flight'],
    ['hotel', 'Hotel'],
    ['carRental', 'Car rental'],
    ['search', 'Activity'],
    ['llm', 'LLM'],
];

const percentile = (values, p) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

function createMetrics({ now = Date.now } = {}) {
    const startedAt = now();
    const stats = new Map(SERVICES.map(([name]) => [name, {
        total: { requests: 0, errors: 0, clientErrors: 0 },
        buckets: new Map(), // bucket number -> { requests, errors, ms }
        latencies: [],
    }]));

    // status: the HTTP status the caller got, or 0 when the service could not be reached in time.
    function record(service, status, ms) {
        const s = stats.get(service);
        if (!s) return;
        const error = status === 0 || status >= 500;
        const clientError = status >= 400 && status < 500;
        s.total.requests += 1;
        if (error) s.total.errors += 1;
        if (clientError) s.total.clientErrors += 1;

        const n = Math.floor(now() / BUCKET_MS);
        const b = s.buckets.get(n) || { requests: 0, errors: 0, ms: 0 };
        b.requests += 1;
        if (error) b.errors += 1;
        b.ms += ms;
        s.buckets.set(n, b);
        for (const key of s.buckets.keys()) if (key <= n - BUCKETS) s.buckets.delete(key);

        s.latencies.push({ n, ms });
        if (s.latencies.length > LATENCY_SAMPLES) s.latencies.shift();
    }

    // Wraps fetch: records the call and passes on the response or the error.
    async function timed(service, call) {
        const start = performance.now();
        try {
            const res = await call();
            record(service, res.status, performance.now() - start);
            return res;
        } catch (err) {
            record(service, 0, performance.now() - start);
            throw err;
        }
    }

    function snapshot() {
        const last = Math.floor(now() / BUCKET_MS);
        const first = last - BUCKETS + 1;
        const services = SERVICES.map(([name, label]) => {
            const s = stats.get(name);
            const series = [];
            let requests = 0;
            let errors = 0;
            let ms = 0;
            for (let n = first; n <= last; n += 1) {
                const b = s.buckets.get(n) || { requests: 0, errors: 0, ms: 0 };
                series.push({ t: new Date(n * BUCKET_MS).toISOString(), requests: b.requests, errors: b.errors });
                requests += b.requests;
                errors += b.errors;
                ms += b.ms;
            }
            const recent = s.latencies.filter((l) => l.n >= first).map((l) => l.ms);
            return {
                name,
                label,
                requests,
                errors,
                errorRate: requests ? errors / requests : 0,
                avgMs: requests ? round1(ms / requests) : null,
                p95Ms: round1(percentile(recent, 95)),
                totalRequests: s.total.requests,
                totalErrors: s.total.errors,
                totalClientErrors: s.total.clientErrors,
                series,
            };
        });
        return {
            generatedAt: new Date(now()).toISOString(),
            since: new Date(startedAt).toISOString(),
            bucketSeconds: BUCKET_MS / 1000,
            windowSeconds: (BUCKET_MS * BUCKETS) / 1000,
            services,
        };
    }

    return { record, timed, snapshot };
}

module.exports = { createMetrics, SERVICES, BUCKET_MS, BUCKETS };
