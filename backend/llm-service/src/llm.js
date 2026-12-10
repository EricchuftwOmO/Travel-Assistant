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

// complete: optional model call for tests (defaults to Groq).
async function generateAdvice({ topic, prompt }, { complete, fetchImpl } = {}) {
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
        });
        // The whole result must pass its schema before it is saved and shown (zod, schemas.js).
        const checked = AgentResult.safeParse(result);
        if (!checked.success) throw new Error(`the answer failed validation: ${describeIssues(checked.error).join('; ')}`);
        const { content, steps, flights } = checked.data;
        done(mock ? 'stub' : 'llm');
        return {
            content,
            model: mock ? 'stub' : MODEL,
            source: mock ? 'stub' : 'llm',
            // Saved with the advice so the app can show what was searched and the flights found.
            tool_steps: steps.length ? JSON.stringify(steps) : null,
            flights: flights.length ? JSON.stringify(flights) : null,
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
            Object.assign(values, await generateAdvice({ topic: values.topic || 'general', prompt: values.prompt }));
        }
    },
};

module.exports = { hooks, generateAdvice };
