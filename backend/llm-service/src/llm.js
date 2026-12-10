// Asks the language model (Groq) for advice. In mock mode (AI_MOCK=true, or no GROQ_API_KEY) a mock stands in for
// the model in the same chain and gives a realistic sample answer (see mock.js).

const Groq = require('groq-sdk');
const { HttpError } = require('./errors');
const { isMockMode, mockCompletion } = require('./mock');
const { runAgent } = require('./agent');
const { aiMetrics } = require('./metrics');
const { AgentResult, describeIssues } = require('./schemas');

const MODEL = process.env.LLM_MODEL || 'openai/gpt-oss-20b';
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS) || 30000;

const FLIGHT_SERVICE_URL = process.env.FLIGHT_SERVICE_URL || 'http://localhost:3004';
const TRIP_SERVICE_URL = process.env.TRIP_SERVICE_URL || 'http://localhost:3001';
const TRIP_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS) || 5000;

// Reads a trip as the caller, for add_flight_to_trip. The trip service trusts X-User-Id from inside the network
// (the gateway set user_id from the checked token), so the caller can only see their own and shared trips.
const tripReader = (userId, fetchImpl = fetch) => async (tripId) => {
    let res;
    try {
        res = await fetchImpl(new URL(`/api/trips/${encodeURIComponent(tripId)}`, TRIP_SERVICE_URL), {
            headers: { 'X-User-Id': String(userId), Accept: 'application/json' },
            signal: AbortSignal.timeout(TRIP_TIMEOUT_MS),
        });
    } catch {
        return { error: 'the trip service is unavailable' };
    }
    if (res.status === 404) return { error: `trip ${tripId} was not found among the traveler's trips` };
    if (!res.ok) return { error: `the trip service answered ${res.status}` };
    return { trip: await res.json() };
};

// One model call through Groq, returning the assistant message ({ content, tool_calls }).
const groqCompletion = () => {
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: TIMEOUT_MS, maxRetries: 0 });
    return async ({ messages, tools, tool_choice }) => {
        const completion = await aiMetrics.modelCall('advice', () => groq.chat.completions.create({
            model: MODEL,
            temperature: 0.4,
            // The model reasons before it answers or calls a tool, so it needs room for both.
            max_completion_tokens: 1500,
            messages,
            tools,
            tool_choice,
        }));
        return completion.choices?.[0]?.message || {};
    };
};

// complete: optional model call for tests (defaults to Groq). userId and tripId come from the saved advice record.
async function generateAdvice({ topic, prompt, userId, tripId }, { complete, fetchImpl, getTrip } = {}) {
    const started = performance.now();
    const done = (outcome) => aiMetrics.recordRequest('advice', outcome, performance.now() - started);

    // Mock mode: the mock stands in for the model in the same chain (it can search flights too),
    // and the answer is labelled "stub" so the app can say it is a sample answer.
    const mock = !complete && isMockMode();

    try {
        // A tool-calling chain: the model may search flights (up to the cap) before it answers.
        const result = await runAgent({
            prompt: `Topic: ${topic}\nQuestion: ${prompt}`,
            complete: complete || (mock ? mockCompletion() : groqCompletion()),
            flightServiceUrl: FLIGHT_SERVICE_URL,
            fetchImpl,
            tripId: tripId ?? null,
            getTrip: getTrip || (userId ? tripReader(userId, fetchImpl) : null),
        });
        // The whole result must pass its schema before it is saved and shown (zod, schemas.js).
        const checked = AgentResult.safeParse(result);
        if (!checked.success) throw new Error(`the answer failed validation: ${describeIssues(checked.error).join('; ')}`);
        const { content, steps, flights, pending_action: pendingAction } = checked.data;
        done(mock ? 'stub' : 'llm');
        return {
            content,
            model: mock ? 'stub' : MODEL,
            source: mock ? 'stub' : 'llm',
            // Saved with the advice so the app can show what was searched and the flights found.
            tool_steps: steps.length ? JSON.stringify(steps) : null,
            flights: flights.length ? JSON.stringify(flights) : null,
            // A change the model proposed; the app asks the user to confirm it (nothing has been changed).
            pending_action: pendingAction ? JSON.stringify(pendingAction) : null,
        };
    } catch (err) {
        done('failed');
        console.error(`[llm] request failed: ${err.message}`);
        throw new HttpError(502, 'LLM_UNAVAILABLE', 'The language model did not give an answer. Try again, or send your own "content".');
    }
}

const hooks = {
    async beforeCreate(values) {
        if (values.content) {
            Object.assign(values, { model: 'user', source: 'user' });
        } else {
            Object.assign(values, await generateAdvice({
                topic: values.topic || 'general', prompt: values.prompt, userId: values.user_id, tripId: values.trip_id,
            }));
        }
    },
};

module.exports = { hooks, generateAdvice };
