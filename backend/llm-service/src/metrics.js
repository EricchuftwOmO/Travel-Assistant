// AI usage, kept in memory since the service started and served at GET /metrics for the analytics dashboard.
//
// Two levels are counted:
//   - requests: one per question (advice) or per trip-notes call, with how it was answered:
//       llm      the model answered
//       stub     mock mode (AI_MOCK=true or no API key): the mock answered
//       fallback the model failed or answered badly, so the rule-based answer was used (trip notes)
//       failed   the model failed and there was nothing to fall back to (advice: 502)
//   - model calls: every call to Groq (one question can make several while the agent searches flights),
//     with its latency, tokens and, when it failed, why (rate_limited, timeout, other).
//   - validation: model output that failed its zod schema (invalid), how often the model was asked again
//     (retried), and how often that second answer passed (recovered).

const { isMockMode } = require('./mock');

const BUCKET_MS = 10_000;
const BUCKETS = 60;
const LATENCY_SAMPLES = 500;
const FEATURES = ['advice', 'trip-notes'];
const OUTCOMES = ['llm', 'stub', 'fallback', 'failed'];

const percentile = (values, p) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const round1 = (n) => (n == null ? null : Math.round(n * 10) / 10);
const emptyFeature = () => ({
    requests: 0, outcomes: Object.fromEntries(OUTCOMES.map((o) => [o, 0])), ms: 0, tokens: 0,
});

// Why a Groq call failed: the SDK gives status 429 for rate limits and a connection-timeout error for timeouts.
function failureKind(err) {
    if (err?.status === 429) return 'rate_limited';
    if (err?.name === 'APIConnectionTimeoutError' || err?.name === 'TimeoutError' || /timed? ?out/i.test(err?.message || '')) {
        return 'timeout';
    }
    return 'other';
}

function createAiMetrics({ now = Date.now } = {}) {
    const startedAt = now();
    const features = new Map(FEATURES.map((f) => [f, emptyFeature()]));
    const calls = { total: 0, failed: 0, rate_limited: 0, timeout: 0, other: 0 };
    const tokens = { prompt: 0, completion: 0, total: 0 };
    const validation = { invalid: 0, retried: 0, recovered: 0 };
    const buckets = new Map(); // bucket number -> { requests, failures, tokens }
    const latencies = [];

    const bucket = () => {
        const n = Math.floor(now() / BUCKET_MS);
        for (const key of buckets.keys()) if (key <= n - BUCKETS) buckets.delete(key);
        if (!buckets.has(n)) buckets.set(n, { requests: 0, failures: 0, tokens: 0 });
        return buckets.get(n);
    };

    function recordRequest(feature, outcome, ms) {
        const f = features.get(feature);
        if (!f || !OUTCOMES.includes(outcome)) return;
        f.requests += 1;
        f.outcomes[outcome] += 1;
        f.ms += ms;
        const b = bucket();
        b.requests += 1;
        if (outcome === 'failed' || outcome === 'fallback') b.failures += 1;
        latencies.push(ms);
        if (latencies.length > LATENCY_SAMPLES) latencies.shift();
    }

    // usage: the completion's usage block ({ prompt_tokens, completion_tokens, total_tokens }); error: the thrown error.
    function recordModelCall(feature, { usage, error } = {}) {
        calls.total += 1;
        if (error) {
            calls.failed += 1;
            calls[failureKind(error)] += 1;
            return;
        }
        const prompt = usage?.prompt_tokens || 0;
        const completion = usage?.completion_tokens || 0;
        const total = usage?.total_tokens || prompt + completion;
        tokens.prompt += prompt;
        tokens.completion += completion;
        tokens.total += total;
        const f = features.get(feature);
        if (f) f.tokens += total;
        bucket().tokens += total;
    }

    function recordValidation(kind) {
        if (kind in validation) validation[kind] += 1;
    }

    // Runs one Groq call and records it. Returns or throws what the call does.
    async function modelCall(feature, call) {
        try {
            const completion = await call();
            recordModelCall(feature, { usage: completion?.usage });
            return completion;
        } catch (err) {
            recordModelCall(feature, { error: err });
            throw err;
        }
    }

    function snapshot() {
        const last = Math.floor(now() / BUCKET_MS);
        const series = [];
        for (let n = last - BUCKETS + 1; n <= last; n += 1) {
            const b = buckets.get(n) || { requests: 0, failures: 0, tokens: 0 };
            series.push({ t: new Date(n * BUCKET_MS).toISOString(), ...b });
        }
        const all = [...features.values()];
        const sum = (pick) => all.reduce((acc, f) => acc + pick(f), 0);
        const requests = sum((f) => f.requests);
        return {
            generatedAt: new Date(now()).toISOString(),
            since: new Date(startedAt).toISOString(),
            model: isMockMode() ? 'stub' : (process.env.LLM_MODEL || 'openai/gpt-oss-20b'),
            bucketSeconds: BUCKET_MS / 1000,
            requests,
            outcomes: Object.fromEntries(OUTCOMES.map((o) => [o, sum((f) => f.outcomes[o])])),
            avgMs: requests ? round1(sum((f) => f.ms) / requests) : null,
            p95Ms: round1(percentile(latencies, 95)),
            modelCalls: { ...calls },
            tokens: { ...tokens },
            validation: { ...validation },
            features: FEATURES.map((name) => {
                const f = features.get(name);
                return {
                    feature: name,
                    requests: f.requests,
                    outcomes: { ...f.outcomes },
                    avgMs: f.requests ? round1(f.ms / f.requests) : null,
                    tokens: f.tokens,
                };
            }),
            series,
        };
    }

    return { recordRequest, recordModelCall, recordValidation, modelCall, snapshot };
}

// The service's one recorder.
const aiMetrics = createAiMetrics();

module.exports = { aiMetrics, createAiMetrics, failureKind };
