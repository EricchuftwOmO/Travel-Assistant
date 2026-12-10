// POST /api/advice/trip-notes: pre-trip notes, built as a FIXED chain. The code sets the order:
//   1. user-service  GET /api/users/me                       the traveler (home country, preferences)
//   2. trip-service  GET /api/trips/:id, /itineraries, days   the trip, its flights and its plan
//   3. the code checks the plan itself (activities before the flight lands, empty days, ...)
//   4. Groq, called once with NO tools, returns JSON notes
//   5. the code validates that JSON with a zod schema (schemas.js) and against the trip (days and item ids must exist);
//      if nothing usable is left or most notes fail, it asks the model ONCE more with the problems listed,
//      then keeps its own findings
//   6. the validated notes are stored here (trip_notes, notesStore.js) and returned with their id
// In mock mode (AI_MOCK=true, or no key), or when the model fails or answers badly, the notes come from rules over the
// same data (source "stub").
//
// POST /api/advice/trip-notes/:id/checklist: the chain's last step, run when the traveler confirms in the app
// ("Save as checklist"). It changes data, so it waits for that confirmation (human in the loop):
//   7. trip-service  POST /api/trips/:id/checklist   the stored, validated notes become the trip's checklist
// Only notes this service stored are sent (by id, for the user who asked for them), so the Trip Service gets exactly
// what the code checked, never notes edited in the browser.

const express = require('express');
const Groq = require('groq-sdk');
const { aiMetrics } = require('./metrics');
const { isMockMode } = require('./mock');
const { HttpError, badRequest, notFound } = require('./errors');
const { CATEGORIES, PRIORITIES, checkModelNotes } = require('./schemas');

const MODEL = process.env.LLM_MODEL || 'openai/gpt-oss-20b';
const UPSTREAM_TIMEOUT_MS = Number(process.env.UPSTREAM_TIMEOUT_MS) || 5000;
const MODEL_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS) || 30000;

const MAX_MODEL_NOTES = 10; // the code's own findings come on top (at most 7)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const positiveInt = (v) => {
    const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
    return Number.isSafeInteger(n) && n > 0 ? n : null;
};

// ---------- Steps 1 and 2: the services ----------

// Logs one step of the chain: the service or step, its status and how long it took.
const logStep = (tripId, step, status, ms) => console.log(`[notes] trip ${tripId}: ${step} -> ${status} in ${Math.round(ms)} ms`);

async function getJson(fetchImpl, url, headers, label) {
    let res;
    try {
        res = await fetchImpl(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
    } catch {
        throw new HttpError(502, 'SERVICE_UNAVAILABLE', `The ${label} service is unavailable`);
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new HttpError(502, 'SERVICE_UNAVAILABLE', `The ${label} service answered ${res.status}`);
    return res.json();
}

// The traveler's profile helps (home country, travel style) but is not needed: without it the notes are more general.
async function readTraveler({ fetchImpl, userServiceUrl, authorization }) {
    if (!authorization) return null;
    try {
        const me = await getJson(fetchImpl, new URL('/api/users/me', userServiceUrl), { Authorization: authorization }, 'User');
        if (!me) return null;
        return {
            home_country: me.country || null,
            language: me.languageSettings?.language || null,
            budget_level: me.travelPreferences?.budgetLevel || null,
            travel_styles: me.travelPreferences?.travelStyles || [],
        };
    } catch (err) {
        console.warn(`[notes] traveler profile not read: ${err.message}`);
        return null;
    }
}

// The trip with its flights and every day's places. Null when the trip is not this user's.
async function readTrip({ fetchImpl, tripServiceUrl, userId, tripId }) {
    const headers = { 'X-User-Id': String(userId) };
    const base = `/api/trips/${tripId}`;
    const trip = await getJson(fetchImpl, new URL(base, tripServiceUrl), headers, 'Trip');
    if (!trip) return null;
    const days = (await getJson(fetchImpl, new URL(`${base}/itineraries`, tripServiceUrl), headers, 'Trip')) || [];
    // Only days with places need their own request.
    const filled = await Promise.all(days.map((day) => (day.placeCount > 0
        ? getJson(fetchImpl, new URL(`${base}/itineraries/${day.dayNumber}`, tripServiceUrl), headers, 'Trip')
        : { ...day, items: [] })));
    return { trip, days: filled.filter(Boolean) };
}

// ---------- Step 3: what the code finds itself ----------

const dateOnly = (iso) => (iso ? String(iso).slice(0, 10) : null);

function buildFacts({ trip, days }, traveler) {
    const flights = [...(trip.flights || [])].sort((a, b) => String(a.departAt).localeCompare(String(b.departAt)));
    const outbound = flights[0] || null;
    const homeward = flights.length > 1 ? flights[flights.length - 1] : null;
    const arrivalDate = outbound ? dateOnly(outbound.arriveAt) : null;

    const plan = days.map((d) => ({
        day: d.dayNumber,
        date: d.date,
        items: (d.items || []).map((i) => ({ item_id: i.id, name: i.place?.name || 'a place', category: i.place?.category || null })),
    }));
    const before = arrivalDate ? plan.filter((d) => d.date < arrivalDate) : [];
    const months = [...new Set(plan.map((d) => MONTHS[Number(d.date.slice(5, 7)) - 1]))];

    return {
        trip: {
            id: trip.id, title: trip.title, destination: trip.destination,
            start_date: trip.startDate, end_date: trip.endDate, days: plan.length,
            months: months.length ? months : [MONTHS[Number(String(trip.startDate).slice(5, 7)) - 1]],
        },
        traveler,
        flights: flights.map((f) => ({
            airline: f.airline, flight_number: f.flightNumber, from: f.origin, to: f.destination,
            departs_utc: f.departAt, arrives_utc: f.arriveAt,
        })),
        plan,
        checks: {
            no_flights: flights.length === 0,
            arrival_flight: outbound ? `${outbound.airline} ${outbound.flightNumber}` : null,
            arrival_date: arrivalDate,
            days_before_arrival: before.map((d) => d.day),
            items_before_arrival: before.flatMap((d) => d.items.map((i) => ({ day: d.day, date: d.date, item_id: i.item_id, name: i.name }))),
            empty_days: plan.filter((d) => !d.items.length && !(arrivalDate && d.date < arrivalDate)).map((d) => d.day),
            return_after_trip_end: Boolean(homeward && dateOnly(homeward.departAt) > trip.endDate),
        },
    };
}

const listDays = (days) => (days.length === 1 ? `Day ${days[0]}` : `Days ${days.slice(0, -1).join(', ')} and ${days[days.length - 1]}`);

// Notes about the plan itself. These come from the checks above, so they are kept whatever the model says.
function planNotes(facts) {
    const { checks } = facts;
    const notes = [];
    // One note per day (at most 3 days), naming that day's places.
    const byDay = new Map();
    for (const item of checks.items_before_arrival) byDay.set(item.day, [...(byDay.get(item.day) || []), item]);
    for (const [day, items] of [...byDay].slice(0, 3)) {
        const names = items.map((i) => i.name);
        const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
        notes.push({
            category: 'itinerary', priority: 'high', day, item_id: items.length === 1 ? items[0].item_id : null,
            title: `Day ${day}: ${items.length === 1 ? names[0] : `${items.length} places`} before you land`,
            detail: `${checks.arrival_flight} arrives on ${checks.arrival_date}, but ${list} ${items.length === 1 ? 'is' : 'are'} on Day ${day} (${items[0].date}). Move ${items.length === 1 ? 'it' : 'them'} to a later day.`,
        });
    }
    if (checks.days_before_arrival.length) {
        notes.push({
            category: 'transport', priority: 'high', day: checks.days_before_arrival[0], item_id: null,
            title: 'Your flight lands after the trip starts',
            detail: `${checks.arrival_flight} arrives on ${checks.arrival_date}, so ${listDays(checks.days_before_arrival)} of the trip are spent travelling. Check the trip dates or the flight.`,
        });
    }
    if (checks.return_after_trip_end) {
        notes.push({
            category: 'transport', priority: 'medium', day: null, item_id: null,
            title: 'The last flight leaves after the trip ends',
            detail: `Your last flight leaves after ${facts.trip.end_date}. Make sure you have somewhere to stay until then.`,
        });
    }
    if (checks.no_flights) {
        notes.push({
            category: 'transport', priority: 'medium', day: null, item_id: null,
            title: 'No flight added yet',
            detail: `Add your flight to ${facts.trip.destination} so the plan can be checked against your arrival time.`,
        });
    }
    if (checks.empty_days.length) {
        notes.push({
            category: 'itinerary', priority: 'low', day: checks.empty_days[0], item_id: null,
            title: `${listDays(checks.empty_days)} ${checks.empty_days.length === 1 ? 'has' : 'have'} nothing planned`,
            detail: 'Add a few places, or keep the time free on purpose.',
        });
    }
    return notes;
}

// Stub mode: only what the code can say for sure.
function ruleNotes(facts) {
    const { destination } = facts.trip;
    const passport = facts.traveler?.home_country ? ` for a ${facts.traveler.home_country} passport` : '';
    return sortNotes([
        {
            category: 'entry', priority: 'high', day: null, item_id: null,
            title: 'Check your passport and entry rules',
            detail: `Make sure your passport is valid for the whole stay, and check the visa and entry rules for ${destination}${passport} on the official government site.`,
        },
        ...planNotes(facts),
        {
            category: 'weather', priority: 'low', day: null, item_id: null,
            title: `Check the weather for ${facts.trip.months.join(' and ')}`,
            detail: `Look up the forecast for ${destination} a few days before you leave and pack for it.`,
        },
    ]);
}

// ---------- Step 4: the model (one call, no tools) ----------

const SYSTEM_PROMPT =
    'You write pre-trip notes for a traveler, using only the trip data you are given. Reply with JSON only, in this form: ' +
    '{"notes":[{"category":"entry|culture|weather|money|transport|electricity|health|safety|itinerary",' +
    '"priority":"high|medium|low","title":"at most 60 characters","detail":"one or two sentences, at most 240 characters",' +
    '"day":number or null,"item_id":number or null}]}. ' +
    'Write 6 to 10 notes about what is different for THIS destination in THESE months: local customs and etiquette, ' +
    'the usual weather, money and tipping, plugs and voltage, getting around, health and safety. ' +
    'If the traveler has a home country, say what differs from home. ' +
    'The app already reports the problems listed in "checks" itself, so do not repeat them. You may add other notes ' +
    'about a planned place (category itinerary, e.g. book ahead or dress code), with its day and item_id from "plan"; ' +
    'otherwise day and item_id are null. ' +
    'For visas and entry rules never state a rule as fact: tell the traveler to confirm it on the official government site. ' +
    'Do not invent flights, bookings, prices, opening hours or events.';

const groqJson = () => {
    const groq = new Groq({ apiKey: process.env.GROQ_API_KEY, timeout: MODEL_TIMEOUT_MS, maxRetries: 0 });
    return async (messages) => {
        const completion = await aiMetrics.modelCall('trip-notes', () => groq.chat.completions.create({
            model: MODEL, temperature: 0.3, max_completion_tokens: 2500,
            response_format: { type: 'json_object' }, messages,
        }));
        return completion.choices?.[0]?.message?.content ?? '';
    };
};

// ---------- Step 5: check the model's JSON (zod, see schemas.js) ----------

const sortNotes = (notes) => [...notes].sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));

// The notes from an already-parsed answer that pass the schema and fit the trip, or null when none do.
const cleanNotes = (answer, facts) => checkModelNotes(answer, facts).notes;

// The model's notes (at most MAX_MODEL_NOTES) plus all of the code's own findings (the model is told not to
// repeat them). Neither pushes the other out.
function mergeNotes(modelNotes, facts) {
    const notes = [...modelNotes.slice(0, MAX_MODEL_NOTES), ...planNotes(facts)];
    if (!notes.some((n) => n.category === 'entry')) notes.push(ruleNotes(facts).find((n) => n.category === 'entry'));
    return sortNotes(notes);
}

// Steps 4 and 5. Returns the checked notes, or null (then the rules answer).
// A reply fails validation when nothing usable is left, or when more notes were dropped than kept (incomplete).
// Such a reply is sent back ONCE with its problems; of the two replies, the one with more valid notes is used.
// A failed call (timeout, 429, down) is not retried here.
const MAX_ATTEMPTS = 2;

async function askModel(facts, complete, log = console) {
    const messages = [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(facts) },
    ];
    let best = null; // the valid notes of an earlier, incomplete reply
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        let raw;
        try {
            raw = await complete(messages);
        } catch (err) {
            log.error(`[notes] attempt ${attempt}: model call failed: ${err.message}`);
            return best;
        }
        const { notes, problems, dropped } = checkModelNotes(raw, facts);
        const valid = notes !== null && dropped <= notes.length;
        if (notes && (!best || notes.length > best.length)) best = notes;
        if (valid) {
            if (attempt > 1) aiMetrics.recordValidation('recovered');
            if (dropped) log.warn(`[notes] attempt ${attempt}: kept ${notes.length}, dropped ${dropped} bad note(s): ${problems.slice(0, 5).join('; ')}`);
            else log.log(`[notes] attempt ${attempt}: ${notes.length} notes passed validation`);
            return best;
        }
        aiMetrics.recordValidation('invalid');
        log.warn(`[notes] attempt ${attempt}: model output failed validation (${notes ? `kept ${notes.length}, dropped ${dropped}` : 'nothing usable'}): ${problems.slice(0, 5).join('; ')}`);
        if (attempt === MAX_ATTEMPTS) break;

        aiMetrics.recordValidation('retried');
        messages.push(
            { role: 'assistant', content: String(raw ?? '').slice(0, 4000) },
            {
                role: 'user',
                content: `Your reply did not pass validation: ${problems.slice(0, 8).join('; ')}. ` +
                    'Reply again with JSON only, exactly in the required form, using only days and item ids from "plan".',
            },
        );
    }
    return best;
}

// ---------- The route ----------

// The Trip Service's checklist answer, or an error: 404 when the trip is gone or no longer the caller's,
// 502 when the service is down or refuses the notes.
async function sendChecklist({ fetchImpl, tripServiceUrl, userId, tripId, items }) {
    let res;
    try {
        res = await fetchImpl(new URL(`/api/trips/${tripId}/checklist`, tripServiceUrl), {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-User-Id': String(userId) },
            body: JSON.stringify({ items }),
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
    } catch {
        throw new HttpError(502, 'SERVICE_UNAVAILABLE', 'The Trip service is unavailable');
    }
    const body = await res.json().catch(() => null);
    if (res.status === 404) throw notFound(`Trip ${tripId} not found`);
    if (!res.ok) {
        console.error(`[notes] trip ${tripId}: the Trip service refused the checklist (${res.status}): ${JSON.stringify(body?.error ?? body)}`);
        throw new HttpError(502, 'SERVICE_UNAVAILABLE', `The Trip service answered ${res.status}`);
    }
    return body;
}

// store: where validated notes are kept for the checklist step (notesStore.js). Without one, the notes come back
// with id null and the checklist step answers 503.
function notesRouter({
    fetchImpl = fetch,
    complete,
    store = null,
    userServiceUrl = process.env.USER_SERVICE_URL || 'http://localhost:3009',
    tripServiceUrl = process.env.TRIP_SERVICE_URL || 'http://localhost:3001',
} = {}) {
    const router = express.Router();

    router.post('/trip-notes', async (req, res) => {
        const started = performance.now();
        // The gateway checks the token and sends the caller's id; the trip service trusts the same header.
        const userId = positiveInt(req.get('X-User-Id'));
        if (!userId) throw new HttpError(401, 'UNAUTHORIZED', 'A signed-in user is required (X-User-Id comes from the API gateway)');
        const tripId = positiveInt(req.body?.trip_id);
        if (!tripId) throw badRequest('Validation failed', [{ field: 'trip_id', message: 'must be a positive integer' }]);

        // Steps 1 and 2 run side by side; both are always called, in this one order of the chain.
        const [traveler, data] = await Promise.all([
            readTraveler({ fetchImpl, userServiceUrl, authorization: req.get('Authorization') }),
            readTrip({ fetchImpl, tripServiceUrl, userId, tripId }),
        ]);
        logStep(tripId, `user-service + trip-service (${traveler ? 'profile' : 'no profile'})`, data ? 'ok' : 'not found', performance.now() - started);
        if (!data) throw notFound(`Trip ${tripId} not found`);

        const facts = buildFacts(data, traveler);                         // step 3
        const model = complete || (isMockMode() ? null : groqJson());
        const modelStarted = performance.now();
        const modelNotes = model ? await askModel(facts, model) : null;   // steps 4 and 5
        const notes = modelNotes ? mergeNotes(modelNotes, facts) : ruleNotes(facts);
        // No model: the mock (stub). A model that failed or answered badly: the rule-based fallback.
        const outcome = modelNotes ? 'llm' : model ? 'fallback' : 'stub';
        logStep(tripId, 'model + validation', `${outcome}, ${notes.length} notes`, performance.now() - modelStarted);
        aiMetrics.recordRequest('trip-notes', outcome, performance.now() - started);

        // Step 6: keep the validated notes for the checklist step.
        const source = modelNotes ? 'llm' : 'stub';
        const id = store ? await store.save({ userId, tripId: data.trip.id, notes, source }) : null;

        res.json({
            id,
            trip_id: data.trip.id,
            destination: data.trip.destination,
            start_date: data.trip.startDate,
            end_date: data.trip.endDate,
            notes,
            source: modelNotes ? 'llm' : 'stub',
            model: modelNotes ? MODEL : 'stub',
            generated_at: new Date().toISOString(),
        });
    });

    // Step 7, after the traveler confirms: the stored notes go to the Trip Service as the trip's checklist.
    // Saving the same notes again adds nothing (the Trip Service skips titles the trip already has).
    router.post('/trip-notes/:id/checklist', async (req, res) => {
        const started = performance.now();
        const userId = positiveInt(req.get('X-User-Id'));
        if (!userId) throw new HttpError(401, 'UNAUTHORIZED', 'A signed-in user is required (X-User-Id comes from the API gateway)');
        if (!store) throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'Saving notes is not available on this server');
        const id = positiveInt(req.params.id);
        if (!id) throw badRequest("Path parameter 'id' must be a positive integer");

        const saved = await store.find(id, userId);
        if (!saved) throw notFound(`Notes ${id} not found`);
        const items = saved.notes.map(({ category, priority, title, detail, day }) => ({ category, priority, title, detail, day: day ?? null }));

        const result = await sendChecklist({ fetchImpl, tripServiceUrl, userId, tripId: saved.trip_id, items });
        await store.markSaved(id);
        logStep(saved.trip_id, `trip-service POST checklist (notes ${id})`, `201, added ${result.added}, skipped ${result.skipped}`, performance.now() - started);

        res.status(201).json({ notes_id: id, trip_id: saved.trip_id, added: result.added, skipped: result.skipped, items: result.items });
    });

    return router;
}

module.exports = { notesRouter, buildFacts, ruleNotes, planNotes, cleanNotes, mergeNotes, askModel, CATEGORIES };
