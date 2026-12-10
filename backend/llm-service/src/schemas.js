// zod schemas for everything the model produces. Nothing the model writes reaches the next service or the UI
// without passing one of these:
//   - trip notes: the model's JSON ({ notes: [...] }), then each note against the trip (days and places must exist)
//   - the assistant: search_flights and add_flight_to_trip arguments before anything runs, the final answer, and the
//     whole advice result (with any action waiting for the user's confirmation) before it is saved and returned
// When the model's output fails, the caller asks it once more with the problems listed (see notes.js and agent.js).

const { z } = require('zod');

const CATEGORIES = ['entry', 'culture', 'weather', 'money', 'transport', 'electricity', 'health', 'safety', 'itinerary'];
const PRIORITIES = ['high', 'medium', 'low'];

// Readable problems for logs and for the retry message, e.g. "notes.2.category: Invalid option".
const describeIssues = (error, prefix = '') =>
    error.issues.map((i) => `${[prefix, ...i.path].filter((p) => p !== '').join('.') || 'reply'}: ${i.message}`);

// ---------- Trip notes ----------

const lower = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v);
const oneLine = (max) => z.string({ error: (issue) => (issue.input === undefined ? 'is missing' : 'must be text') })
    .transform((s) => s.trim().replace(/\s+/g, ' '))
    .pipe(z.string().min(1, 'is empty').max(max, `is longer than ${max} characters`));
const positiveId = z.preprocess((v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v),
    z.number({ error: 'must be a number' }).int('must be a whole number').positive('must be positive'));
const optionalId = positiveId.nullish().transform((v) => v ?? null);

// One note as the model must write it. A missing or unknown priority becomes "medium".
const ModelNote = z.object({
    category: z.preprocess(lower, z.enum(CATEGORIES, {
        error: (issue) => (issue.input === undefined ? 'is missing' : `must be one of ${CATEGORIES.join(', ')}`),
    })),
    priority: z.preprocess(lower, z.enum(PRIORITIES)).catch('medium'),
    title: oneLine(80),
    detail: oneLine(400),
    day: optionalId,
    item_id: optionalId,
});

// The whole reply: an object with a non-empty "notes" array.
const ModelNotesReply = z.object({
    notes: z.array(z.unknown(), { error: '"notes" must be an array' }).min(1, 'has no notes').max(30, 'has more than 30 notes'),
}, { error: 'must be a JSON object with a "notes" array' });

// Checks the model's raw reply against the schema and the trip.
// Returns { notes, problems, dropped }: notes is null when nothing usable is left. Single bad notes are dropped
// (counted in dropped, explained in problems); the rest are kept.
function checkModelNotes(raw, facts) {
    let answer = raw;
    if (typeof raw === 'string') {
        try {
            answer = JSON.parse(raw);
        } catch {
            return { notes: null, problems: ['reply: is not valid JSON'], dropped: 0 };
        }
    }
    const reply = ModelNotesReply.safeParse(answer);
    if (!reply.success) return { notes: null, problems: describeIssues(reply.error), dropped: 0 };

    const itemDay = new Map(facts.plan.flatMap((d) => d.items.map((i) => [i.item_id, d.day])));
    const notes = [];
    const problems = [];
    let dropped = 0;
    const drop = (...why) => { dropped += 1; problems.push(...why); };
    reply.data.notes.forEach((rawNote, index) => {
        const parsed = ModelNote.safeParse(rawNote);
        if (!parsed.success) return drop(...describeIssues(parsed.error, `notes.${index}`));
        const note = parsed.data;
        // A day or place must be one of this trip's, so the model cannot point at something that is not there.
        if (note.day !== null && note.day > facts.plan.length) return drop(`notes.${index}.day: the trip has no day ${note.day}`);
        if (note.item_id !== null) {
            if (!itemDay.has(note.item_id)) return drop(`notes.${index}.item_id: the trip has no place ${note.item_id}`);
            note.day = itemDay.get(note.item_id);
        }
        return notes.push(note);
    });
    if (!notes.length) problems.unshift('reply: no note passed the checks');
    return { notes: notes.length ? notes : null, problems, dropped };
}

// ---------- The assistant (tool-calling chain) ----------

const AIRPORT = /^[A-Za-z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const emptyToUndefined = (v) => (v === '' || v === null ? undefined : v);

// search_flights arguments, as the model sends them (the tool's JSON Schema in agent.js says the same to the model).
const SearchFlightsArgs = z.object({
    origin: z.string({ error: 'origin must be a 3-letter IATA code' }).trim()
        .regex(AIRPORT, 'origin must be a 3-letter IATA code').transform((s) => s.toUpperCase()),
    destination: z.string({ error: 'destination must be a 3-letter IATA code' }).trim()
        .regex(AIRPORT, 'destination must be a 3-letter IATA code').transform((s) => s.toUpperCase()),
    departDate: z.preprocess(emptyToUndefined, z.string().regex(DATE, 'departDate must be YYYY-MM-DD').optional()),
    maxPrice: z.preprocess(emptyToUndefined,
        z.coerce.number({ error: 'maxPrice must be a positive number' }).positive('maxPrice must be a positive number').optional()),
});

// add_flight_to_trip arguments. The flight must come from this question's searches and the trip must be the
// caller's own; agent.js checks both, since the schema can't know them.
const AddFlightArgs = z.object({
    flight_id: positiveId,
    trip_id: positiveId.optional(),
}, { error: 'arguments must be an object with flight_id' });

// The model's final answer to the traveler.
const FinalAnswer = z.string({ error: 'is missing' }).trim().min(1, 'is empty').max(4000, 'is longer than 4000 characters');

// What the assistant returns, checked before it is saved and shown.
const TOOL_NAMES = ['search_flights', 'add_flight_to_trip'];
const ToolStep = z.object({
    tool: z.enum(TOOL_NAMES),
    summary: z.string().min(1),
    count: z.number().int().min(0),
});
const FoundFlight = z.looseObject({
    id: z.union([z.number(), z.string()]),
    airline: z.string(),
    flight_number: z.string(),
    origin: z.string().length(3),
    destination: z.string().length(3),
    price: z.union([z.number(), z.string()]),
});
// A change the model proposed. Nothing has been changed: the app shows it and the user confirms or cancels.
const PendingAction = z.object({
    type: z.literal('add_flight_to_trip'),
    trip_id: z.number().int().positive(),
    trip_title: z.string().min(1),
    flight: FoundFlight,
    summary: z.string().min(1),
});
const AgentResult = z.object({
    content: FinalAnswer,
    steps: z.array(ToolStep),
    flights: z.array(FoundFlight).max(5),
    pending_action: PendingAction.nullable(),
});

module.exports = {
    CATEGORIES,
    PRIORITIES,
    ModelNote,
    ModelNotesReply,
    checkModelNotes,
    SearchFlightsArgs,
    AddFlightArgs,
    FinalAnswer,
    PendingAction,
    AgentResult,
    TOOL_NAMES,
    describeIssues,
};
