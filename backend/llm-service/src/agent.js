// The AI Travel Assistant as a tool-calling chain: the model decides which tools to call and with what, sees the
// results, and decides what to do next, up to a fixed number of turns. Two tools, both allow-listed here:
//   search_flights      reads: GET /api/flights on the flight service
//   add_flight_to_trip  would change data, so it only PROPOSES: the code checks that the flight came from this
//                       question's searches and that the trip is the caller's own (trip service, as the caller),
//                       and returns a pending action. Nothing is added until the user confirms it in the app,
//                       which then calls the trip service itself (human in the loop).
// The model never calls an API: the code runs every tool call, after checking its arguments (zod, schemas.js).

const { SearchFlightsArgs, AddFlightArgs, FinalAnswer, describeIssues } = require('./schemas');
const { aiMetrics } = require('./metrics');

const MAX_SEARCHES = Number(process.env.AGENT_MAX_TOOL_CALLS) || 2;
const MAX_TOOL_CALLS = MAX_SEARCHES; // kept for older callers: the search cap
const TIME_BUDGET_MS = Number(process.env.AGENT_TIME_BUDGET_MS) || 45000; // stays inside the gateway's limit
const FLIGHT_TIMEOUT_MS = Number(process.env.AGENT_FLIGHT_TIMEOUT_MS) || 18000; // a live search may retry once
const MAX_FLIGHTS_SHOWN = 5;
const FLIGHTS_PER_RESULT = 8;

const SEARCH_TOOL = {
    type: 'function',
    function: {
        name: 'search_flights',
        description:
            'Search one-way flights (1 adult, USD) between two airports. With a date in the future the results are ' +
            'live from Google Flights; without a date only our small stored catalog is searched. Cheapest first.',
        parameters: {
            type: 'object',
            properties: {
                origin: { type: 'string', description: '3-letter IATA code of the departure airport, e.g. SEA' },
                destination: { type: 'string', description: '3-letter IATA code of the arrival airport, e.g. NRT' },
                departDate: { type: 'string', description: 'Departure date, YYYY-MM-DD (strongly recommended)' },
                maxPrice: { type: 'number', description: 'Highest price in USD (optional)' },
            },
            required: ['origin', 'destination'],
        },
    },
};

const ADD_FLIGHT_TOOL = {
    type: 'function',
    function: {
        name: 'add_flight_to_trip',
        description:
            'Propose adding ONE flight that search_flights found to one of the traveler\'s trips. This does not add ' +
            'it: the app shows the proposal and the traveler confirms or cancels. Call it only when the traveler asks ' +
            'to add, save or put a flight on their trip, and at most once per question.',
        parameters: {
            type: 'object',
            properties: {
                flight_id: { type: 'integer', description: 'The id of a flight from the search_flights results' },
                trip_id: {
                    type: 'integer',
                    description: 'The trip to add it to. Leave out to use the trip the traveler has open in the app.',
                },
            },
            required: ['flight_id'],
        },
    },
};

const TOOLS = [SEARCH_TOOL, ADD_FLIGHT_TOOL];

const systemPrompt = (today) =>
    'You are a friendly travel assistant inside a trip-planning app. Answer in under 150 words with practical, ' +
    `specific tips. Today is ${today}.\n` +
    'When the traveler asks about flights, call search_flights. Convert cities to IATA airport codes yourself ' +
    '(e.g. Tokyo -> NRT or HND, Taipei -> TPE) and dates to YYYY-MM-DD. You may search at most ' +
    `${MAX_SEARCHES} times, so choose carefully.\n` +
    'Only mention flights, times and prices that appear in search results; never invent them. Times in results ' +
    'are local to each airport in 24-hour format (e.g. 12:00 is noon): copy them as given and do not add AM or PM. The app shows the ' +
    'flights it found as cards with an "Add to Trip" button, so refer to them by airline, flight number and price. ' +
    'If the traveler asks you to add a flight to their trip, search first, then call add_flight_to_trip with the ' +
    'chosen flight_id. That only proposes it: say you have prepared it and they can confirm it in the card below; ' +
    'never say "I\'ve added" or that it is on the trip. ' +
    'If a search finds nothing or fails, say so and suggest another date or airport. Do not invent hotel or ' +
    'activity prices, opening hours or booking details.';

// The model's arguments, checked with a zod schema (schemas.js) before anything is called with them.
// An invalid call is not run: the model gets the problem back as the tool result and can correct itself.
function parseArgs(raw, schema) {
    let args;
    try {
        args = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw || {};
    } catch {
        return { error: 'arguments are not valid JSON' };
    }
    const parsed = schema.safeParse(args);
    return parsed.success ? { args: parsed.data } : { error: parsed.error.issues.map((i) => i.message).join('; '), issues: parsed.error };
}

function readArgs(raw) {
    const { args, error } = parseArgs(raw, SearchFlightsArgs);
    if (error) return { error };
    const { origin, destination, departDate, maxPrice } = args;
    const query = { origin, destination, sort: 'price', order: 'asc', limit: String(FLIGHTS_PER_RESULT) };
    if (departDate) query.departDate = departDate;
    if (maxPrice) query.maxPrice = String(maxPrice);
    return { query };
}

function readAddArgs(raw) {
    const { args, error, issues } = parseArgs(raw, AddFlightArgs);
    return error ? { error: issues ? describeIssues(issues).join('; ') : error } : { args };
}

// What the model sees of a flight: enough to choose and explain, nothing more.
const forModel = (f) => ({
    id: f.id,
    airline: f.airline,
    flight_number: f.flight_number,
    from: f.origin,
    to: f.destination,
    departs: f.depart_local || f.depart_at,
    arrives: f.arrive_local || f.arrive_at,
    stops: f.stops ?? 0,
    price_usd: Number(f.price),
});

async function searchFlights(query, { flightServiceUrl, fetchImpl, timeoutMs }) {
    const url = new URL('/api/flights', flightServiceUrl);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    let res;
    try {
        res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
        return { error: err.name === 'TimeoutError' ? 'flight search timed out' : 'flight service unavailable' };
    }
    if (!res.ok) return { error: `flight service answered ${res.status}` };
    const body = await res.json();
    const source = typeof res.headers?.get === 'function' ? res.headers.get('X-Flight-Source') : null;
    return { flights: body.data || [], source };
}

const describe = (query) =>
    `${query.origin} → ${query.destination}${query.departDate ? ` on ${query.departDate}` : ''}${query.maxPrice ? ` under $${query.maxPrice}` : ''}`;
const flightLabel = (f) => `${f.airline} ${f.flight_number} (${f.origin} → ${f.destination}, $${Number(f.price).toFixed(2)})`;

// add_flight_to_trip: checks everything it can, then returns { pending } or { error }. Changes nothing.
async function proposeFlight(args, { found, tripId, getTrip }) {
    const flight = found.get(args.flight_id) || found.get(String(args.flight_id));
    if (!flight) {
        return { error: `flight_id ${args.flight_id} is not one of the flights search_flights found for this question` };
    }
    const id = args.trip_id ?? tripId;
    if (!id) return { error: 'no trip is open in the app; ask the traveler to open the trip they mean and ask again' };
    if (!getTrip) return { error: 'trips cannot be read right now' };

    const { trip, error } = await getTrip(id);
    if (error) return { error };
    if (trip.role && trip.role !== 'owner') return { error: `only the owner of "${trip.title}" can add flights to it` };
    return {
        pending: {
            type: 'add_flight_to_trip',
            trip_id: Number(trip.id),
            trip_title: trip.title,
            flight,
            summary: `Add ${flightLabel(flight)} to ${trip.title}`,
        },
    };
}

// Runs the chain. complete(params) calls the model and returns its message ({ content, tool_calls }).
//   tripId:  the trip the traveler has open (add_flight_to_trip's default)
//   getTrip: async (id) => { trip } or { error }, reading the trip as the caller (see llm.js)
// Resolves with { content, steps, flights, pending_action } (flights: full rows, cheapest first, for the app's cards).
async function runAgent({
    prompt, complete, flightServiceUrl, fetchImpl = fetch, tripId = null, getTrip = null,
    now = () => new Date(), log = console,
}) {
    const started = Date.now();
    const today = now().toISOString().slice(0, 10);
    const messages = [
        { role: 'system', content: systemPrompt(today) },
        { role: 'user', content: prompt },
    ];
    const steps = [];
    const found = new Map(); // flight id -> row
    let searchesLeft = MAX_SEARCHES;
    let pendingAction = null;
    let proposed = false; // add_flight_to_trip was called (once per question, whatever its outcome)
    let retried = false;

    // Turns: one per allowed search, one for the proposal, and the final answer (plus one retry if it is unusable).
    for (let turnsLeft = MAX_SEARCHES + 2; turnsLeft > 0; turnsLeft -= 1) {
        const canSearch = !retried && searchesLeft > 0 && Date.now() - started < TIME_BUDGET_MS - FLIGHT_TIMEOUT_MS;
        const canPropose = !retried && !proposed && found.size > 0;
        const offered = [canSearch && SEARCH_TOOL, canPropose && ADD_FLIGHT_TOOL].filter(Boolean);
        // On the last turn no tool is offered, so the model has to answer.
        const lastTurn = turnsLeft === 1;
        const message = await complete({
            messages,
            tools: offered.length && !lastTurn ? offered : TOOLS,
            tool_choice: offered.length && !lastTurn ? 'auto' : 'none',
        });
        const calls = message.tool_calls || [];
        if (!calls.length) {
            // The final answer must pass its schema (not empty, not huge). If it does not, ask once more.
            const answer = FinalAnswer.safeParse(message.content);
            if (answer.success) {
                if (retried) aiMetrics.recordValidation('recovered');
                const flights = [...found.values()].sort((a, b) => Number(a.price) - Number(b.price)).slice(0, MAX_FLIGHTS_SHOWN);
                // The flight the user is asked to confirm stays visible even if it is not among the cheapest five.
                const proposedFlight = pendingAction?.flight;
                if (proposedFlight && !flights.some((f) => f.id === proposedFlight.id)) flights.splice(MAX_FLIGHTS_SHOWN - 1, 1, proposedFlight);
                log.log(`[agent] answered after ${steps.length} tool call(s) in ${Date.now() - started} ms${pendingAction ? '; waiting for the user to confirm' : ''}`);
                return { content: answer.data, steps, flights, pending_action: pendingAction };
            }
            const problems = describeIssues(answer.error, 'answer');
            aiMetrics.recordValidation('invalid');
            log.warn(`[agent] final answer failed validation: ${problems.join('; ')}${retried ? '' : ' (asking once more)'}`);
            if (retried) throw new Error(`the model gave no usable answer after a retry (${problems.join('; ')})`);
            retried = true;
            aiMetrics.recordValidation('retried');
            turnsLeft += 1; // the retry is an extra turn, not one of the tool turns
            messages.push(
                { role: 'assistant', content: String(message.content ?? '') },
                { role: 'user', content: `Your reply did not pass validation (${problems.join('; ')}). Answer the traveler now in plain text, under 150 words.` },
            );
            continue;
        }

        messages.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
        for (const call of calls) {
            const name = call.function?.name;
            const stepStart = Date.now();
            let result;
            if (name === 'search_flights') {
                if (searchesLeft <= 0) {
                    // The cap: the call is answered, but not run.
                    result = { error: `search limit reached (${MAX_SEARCHES} per question); answer with what you have` };
                    steps.push({ tool: 'search_flights', summary: 'Search skipped: limit reached', count: 0 });
                } else {
                    const { query, error } = readArgs(call.function.arguments);
                    if (error) {
                        result = { error };
                        steps.push({ tool: 'search_flights', summary: `Search not run: ${error}`, count: 0 });
                    } else {
                        searchesLeft -= 1;
                        const outcome = await searchFlights(query, { flightServiceUrl, fetchImpl, timeoutMs: FLIGHT_TIMEOUT_MS });
                        if (outcome.error) {
                            result = { error: outcome.error };
                            steps.push({ tool: 'search_flights', summary: `Searched flights ${describe(query)}: ${outcome.error}`, count: 0 });
                        } else {
                            for (const f of outcome.flights) found.set(f.id, f);
                            const live = outcome.source === 'live' || outcome.source === 'live-cached';
                            result = { source: live ? 'Google Flights (live)' : 'stored catalog', flights: outcome.flights.map(forModel) };
                            steps.push({
                                tool: 'search_flights',
                                summary: `Searched flights ${describe(query)}${live ? ' (live)' : ''}: ${outcome.flights.length} found`,
                                count: outcome.flights.length,
                            });
                        }
                    }
                    log.log(`[agent] search_flights ${query ? describe(query) : '(bad arguments)'} -> ${result.error || `${result.flights.length} flights`} (${Date.now() - stepStart} ms)`);
                }
            } else if (name === 'add_flight_to_trip') {
                if (proposed) {
                    result = { error: 'only one flight can be proposed per question' };
                } else {
                    proposed = true;
                    const { args, error } = readAddArgs(call.function.arguments);
                    const outcome = error ? { error } : await proposeFlight(args, { found, tripId, getTrip });
                    if (outcome.error) {
                        result = { error: outcome.error };
                        steps.push({ tool: 'add_flight_to_trip', summary: `Not proposed: ${outcome.error}`, count: 0 });
                    } else {
                        pendingAction = outcome.pending;
                        result = {
                            status: 'proposed_not_added',
                            message: `Nothing was added yet. The app shows a card below your answer asking the traveler to confirm: ` +
                                `${pendingAction.summary}. In your answer, say you have prepared it and that they can press "Confirm and add" in the ` +
                                `card below. Do not say it was added.`,
                        };
                        steps.push({ tool: 'add_flight_to_trip', summary: `Proposed: ${pendingAction.summary} (waiting for your confirmation)`, count: 1 });
                    }
                    log.log(`[agent] add_flight_to_trip -> ${result.error ? `not proposed: ${result.error}` : 'waiting for confirmation'} (${Date.now() - stepStart} ms)`);
                }
            } else {
                // Only the allow-listed tools run.
                result = { error: `unknown tool ${name}` };
                log.warn(`[agent] refused unknown tool ${name}`);
            }
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
    }
    // The model kept asking for tools after its last allowed turn.
    throw new Error('the model did not give an answer within the call limit');
}

module.exports = { runAgent, readArgs, readAddArgs, TOOLS, MAX_TOOL_CALLS, MAX_SEARCHES };
