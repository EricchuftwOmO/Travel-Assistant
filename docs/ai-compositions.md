# AI compositions

The AI component is the **LLM service** (`backend/llm-service`, port 3008, private behind the gateway). It wraps
**Groq** (model `openai/gpt-oss-20b`, `GROQ_API_KEY`, `LLM_MODEL`) behind its own REST endpoints; the frontend reaches
them only through the gateway's GraphQL API and never calls Groq. It has two compositions:

| | Pre-trip notes | AI assistant |
|---|---|---|
| Kind | **fixed chain**: the code sets the order | **model-driven chain** (tool calling): the model picks the tools |
| What it does for the user | notes to read before a trip (entry rules, weather, money, plugs, problems in the plan), which can be kept as a checklist | answers travel questions, searches real flights and offers to add one to the trip |
| REST (LLM service) | `POST /api/advice/trip-notes`, `POST /api/advice/trip-notes/:id/checklist` | `POST /api/advice` |
| GraphQL (gateway) | `tripNotes(tripId)`, `saveTripNotesToChecklist(notesId)` | `askAdvice(tripId, topic, prompt)` |
| Services it calls | User Service, Trip Service (read, then write the checklist) | Flight Service, Trip Service (read) |
| Changes data? | yes, only after the user confirms (the checklist) | no: `add_flight_to_trip` only proposes; the user confirms in the app |
| Code | `src/notes.js`, `src/notesStore.js`, `src/schemas.js` | `src/agent.js`, `src/llm.js`, `src/schemas.js` |

Sequence diagrams of both are in [`ARCHITECTURE.md` §4](ARCHITECTURE.md#4-the-two-ai-chains). Example GraphQL calls with
real responses are in [`graphql/example-queries.md`](graphql/example-queries.md#4-the-ai-fixed-chain-pre-trip-notes-then-saving-them-as-a-checklist).

## Mock mode

With `AI_MOCK=true`, or with no `GROQ_API_KEY`, no model is called (`src/mock.js`):

- The assistant gives realistic sample answers, and still really searches flights when a question names two airports or
  cities ("Flights from SEA to HND"). Its `source` is `stub`.
- Pre-trip notes are built by rules from the same trip data.

The whole system therefore runs from a clean clone without any key.

## 1. Pre-trip notes (fixed chain)

**Steps, in this order** (`src/notes.js`). The user id comes from the gateway as `X-User-Id` after it checks the token.

| # | Step | Service | Notes |
|---|---|---|---|
| 1 | read the traveler | User Service `GET /api/users/me` (with the caller's token) | home country, language, travel style. Optional: without it the notes are more general |
| 2 | read the trip | Trip Service `GET /api/trips/:id`, `/itineraries`, each day with places (as the caller) | 404 if it is not the caller's trip; 502 if the service is down |
| 3 | check the plan | (code) | places planned before the flight lands, days spent travelling, empty days, the entry check |
| 4 | ask the model **once** | Groq, **no tools**, JSON only | the facts from steps 1 to 3 as JSON in the user message; the instructions in the system message |
| 5 | validate | (code) zod schema `ModelNotesReply`, then the trip | unknown categories, days or places are dropped. If nothing usable is left, or more notes were dropped than kept, the reply goes back to the model **once** with the problems listed, and the reply with more valid notes is used. The code's own findings are always kept |
| 6 | store | `llm_db.trip_notes` | the validated notes and their `source`, for this user and trip; returned with their `id`. **Nothing on the trip has changed** |
| 7 | **after the user confirms** "Save to checklist" | Trip Service `POST /api/trips/:id/checklist` (as the caller) | the LLM service sends **the notes it stored**, by id, never notes from the browser. The Trip Service validates them again and skips titles it already has (`{ added, skipped, items }`) |

**Structured output.** One note is `{ category, priority, title, detail, day, item_id }`:

- `category`: one of entry, culture, weather, money, transport, electricity, health, safety, itinerary
- `priority`: high, medium or low
- `title`: at most 80 characters
- `detail`: at most 400 characters
- `day` and `item_id`: must point at this trip's own days and places, or be null

The answer is `{ id, trip_id, destination, start_date, end_date, notes[], source, model, generated_at }`.

**Fallback.** In mock mode, or when the model call fails, or when both replies are invalid, the notes come from rules
over the same data. `source` is then `stub`, and the app says the AI is not available right now. The chain never fails
because of the model. It fails only when the trip cannot be read (404 or 502).

**Logs**, one line per step with its result and time, for example:

```
[notes] trip 4: user-service + trip-service (profile) -> ok in 36 ms
[notes] attempt 1: 8 notes passed validation
[notes] trip 4: model + validation -> llm, 11 notes in 2228 ms
[notes] trip 4: trip-service POST checklist (notes 1) -> 201, added 11, skipped 0 in 29 ms
```

## 2. AI assistant (tool calling)

**Steps** (`src/agent.js`):

1. The question and the tools on offer go to the model.
2. The model asks for a tool call.
3. The code validates the arguments (zod) and runs the call.
4. The code sends the result (or the problem) back to the model.
5. Steps 2 to 4 repeat until the model answers in plain text.
6. The whole result is validated (`AgentResult`) before it is saved in `llm_db.advice` and returned.

### Tools

Both tools are on an allow-list. The model never calls an API itself: it only names a tool, and the code decides
whether to run it.

| Tool | Description given to the model | Input JSON Schema | What the code calls | Changes data? |
|---|---|---|---|---|
| `search_flights` | Search one-way flights (1 adult, USD) between two airports. With a date in the future the results are live from Google Flights; without a date only our small stored catalog is searched. Cheapest first. | `{ origin: string (IATA, required), destination: string (IATA, required), departDate: string YYYY-MM-DD, maxPrice: number }` | Flight Service `GET /api/flights?origin&destination&departDate&maxPrice` (live via SerpApi, or the catalog) | no |
| `add_flight_to_trip` | Propose adding ONE flight that search_flights found to one of the traveler's trips. This does not add it: the app shows the proposal and the traveler confirms or cancels. Call it only when the traveler asks to add, save or put a flight on their trip, and at most once per question. | `{ flight_id: integer (required), trip_id: integer (optional: the trip open in the app) }` | Trip Service `GET /api/trips/:id` **as the caller** (`X-User-Id`), to check the trip is theirs and that they own it | no: it returns a `pending_action` |

The exact JSON Schemas are `SEARCH_TOOL` and `ADD_FLIGHT_TOOL` in `src/agent.js`. The zod schemas the code checks the
arguments with are `SearchFlightsArgs` and `AddFlightArgs` in `src/schemas.js`.

### Guardrails

| Guardrail | How |
|---|---|
| Iteration cap | at most **2** searches (`AGENT_MAX_TOOL_CALLS`), **1** proposal and **4** model turns per question, within a **45 s** budget (`AGENT_TIME_BUDGET_MS`). On the last turn no tool is offered, so the model must answer |
| Tool offer | `add_flight_to_trip` is offered only after a search found flights |
| What the code refuses | a `flight_id` this question's searches did not find; a trip that is not the caller's, or a shared trip they don't own; a second proposal; any tool not on the list (e.g. `delete_trip`); arguments that fail the zod schema. The model gets the problem back and can correct itself |
| Final answer | must be text, not empty and under 4000 characters (`FinalAnswer`); one retry if not |
| User identity | tools run as the signed-in user. The gateway checks the JWT with the User Service and passes the user id as `X-User-Id`; the LLM service sends it to the Trip Service, so the model can never reach another user's trip |

### Human in the loop

A `pending_action` changes nothing. The chat shows **Confirm and add** / **Cancel**:

- **Confirm** calls the GraphQL `attachFlight(tripId, flightId)` mutation as the user, with the same owner check as
  adding a flight by hand.
- **Cancel** changes nothing.

**Structured output.** The result is checked against `AgentResult` before it is saved and shown:

- `content`: the answer text
- `steps[]`: `{ tool, summary, count }`
- `flights[]`: at most 5, from the services (prices and ids never come from the model)
- `pending_action`: `{ type, trip_id, trip_title, flight, summary }`, or null

**Fallback.** When the model fails, times out or answers badly twice, the service answers `502 LLM_UNAVAILABLE` with a
clear message, and the chat shows it with **Try again**. Mock mode answers instead of the model.

**Logs**, one line per tool call and per answer, for example:

```
[agent] search_flights SEA → HND on 2027-01-10 -> 8 flights (1017 ms)
[agent] add_flight_to_trip -> waiting for confirmation (42 ms)
[agent] answered after 2 tool call(s) in 3120 ms; waiting for the user to confirm
```

## Reliability, safety and cost

| Concern | What the service does |
|---|---|
| Timeouts | Groq calls time out after 30 s (`LLM_TIMEOUT_MS` in the LLM service). Calls to the other services time out after 5 s (`UPSTREAM_TIMEOUT_MS`), a flight search after 18 s. The gateway gives the LLM service 60 s |
| Slow, rate-limited (429) or down | trip notes fall back to rules (`source: stub`). The assistant answers 502 with a clear message, and the chat offers Try again. Failed model calls are counted by reason: `rate_limited`, `timeout`, `other` |
| Invalid output | zod schemas for the notes, the tool arguments and the final answer. The model is asked once more, with the problems listed |
| Safety | instructions stay in the system message; user and service data go in the user message, as JSON for the notes. The model cannot choose URLs or database queries: tool names are on an allow-list, and the code builds every request. Prices, ids and trip data always come from the services |
| Privacy | advice and stored notes belong to the caller (`X-User-Id`); another user's id answers 404 |
| Usage metrics | `GET /metrics` on the LLM service gives, per feature: requests by outcome (`llm`, `stub`, `fallback`, `failed`), model calls with latency (avg, p95), prompt and completion tokens, failures by reason, and validation (invalid, retried, recovered). The admin Dashboard shows them, refreshed every 5 s |

## Demonstrating a failure and its fallback

Give the LLM service a key that Groq rejects, with mock mode off. Then ask for pre-trip notes and ask the assistant
a question:

```powershell
$env:GROQ_API_KEY = "invalid-key-for-demo"; $env:AI_MOCK = "false"; docker compose up -d llm-service
```

What happens then (checked against the running system):

- **Pre-trip notes** fall back to rules: `200`, `source: "stub"`. The log shows
  `[notes] attempt 1: model call failed: 401 ... Invalid API Key` and `model + validation -> fallback`.
- **The assistant** answers `502 LLM_UNAVAILABLE`, and the chat shows the message with **Try again**.
- **`GET /metrics`** counts both: outcomes `fallback: 1` (trip-notes) and `failed: 1` (advice), and model calls
  `failed: 2` (reason `other`).

Put the real key back, so the service reads `.env` again:

```powershell
Remove-Item Env:GROQ_API_KEY, Env:AI_MOCK; docker compose up -d llm-service
```
