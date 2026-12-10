# Backend

Each service has its own folder, `Dockerfile`, `package.json`, `GET /health` and `openapi.yaml`.
`docker compose up --build` in the parent folder starts them all. Clients only talk to the gateway (port 8080).

| Folder | Port | Owns | Data |
|---|---|---|---|
| `gateway` | 8080 | GraphQL (`/graphql`, `/api/graphql`), routing, login check via the user service, CORS, request IDs, timeouts, `/api/health` | none |
| `user-service` | 3009 | `/api/auth` (register, login, Google, validate), `/api/users` (REST) | `user_db` |
| `trip-service` | 3001 | `/api/trips` (+ flights, itineraries), `/api/places` | `trip_db` |
| `flight-service` | 3004 | `/api/flights` | `flight_db` + Redis cache |
| `hotel-service` | 3005 | `/api/hotels` | `hotel_db` + Redis cache |
| `car-rental-service` | 3006 | `/api/car-rentals` | `car_rental_db` + Redis cache |
| `activity-service` | 3007 | `/api/activities` | `activity_db` + Redis cache |
| `llm-service` | 3008 | `/api/advice` | `llm_db` |

The Budget service is planned, not built yet.

## Login

Only the user service does authentication. It signs the token (JWT, `JWT_SECRET`) at `POST /api/auth/register`,
`/login` or `/google`, and no other service knows the secret. For every other protected route the gateway calls the
user service's `GET /api/auth/validate` with the client's `Authorization` header, then passes the user id on as `X-User-Id`
(a client-sent `X-User-Id` is dropped). The trip service trusts that header, so it is only reachable through the gateway
and the user service.
Public: register, login, Google sign-in, health checks, and `GET` on flights, hotels, car rentals and activities.
Everything else returns `401`. Deleting an account first asks the trip service to delete that user's trips
(`DELETE /internal/my-data` with `X-User-Id`, not routed by the gateway), then deletes the account.

## Sign in with Google

The browser gets a Google ID token (Google Identity Services, as in tutorial 7) and sends it to
GraphQL `loginWithGoogle(credential)`, which calls `POST /api/auth/google` on the user service. The user service
verifies the token with `google-auth-library` against `GOOGLE_CLIENT_ID` (and requires a verified email), then finds the
account by Google id, links an existing account with the same email, or creates one, and answers with our own
JWT like a password login. Set `GOOGLE_CLIENT_ID` in `.env` (user service and frontend build; empty = off, the endpoint
returns 503 and the button is hidden). Add the page's address (`http://localhost:5173`) as an authorised JavaScript
origin for the client ID. The client secret is not needed.

## User service (REST)

JSON over HTTP, always about "me" (the account comes from the token). `POST /api/auth/register|login|google`,
`GET /api/auth/validate`, `GET|PUT|DELETE /api/users/me`, `PATCH /api/users/me/basic-info`,
`GET|PATCH /api/users/me/language-settings`, `GET|PATCH /api/users/me/travel-preferences`. Full spec: `openapi.yaml`
(Swagger UI on port 3009). The frontend does not call these directly, nor any other service's REST API: it uses only the
gateway's GraphQL API (`backend/gateway/README.md`), which calls them. The REST routes stay available through the gateway for other clients and the Postman tests.
Profiles live in `users` (first/last name, gender, date of birth, phone, country, language, timezone, `google_sub`) and
`travel_preferences` (budget level, travel styles). `schema.sql` runs on every start and upgrades an older
`users` table in place.

## Google Places (Add place map)

`GET /api/places/nearby?lat&lng&radius&category` and `GET /api/places/locate?q=Tokyo` call Google Places
API (New) from the trip service with `GOOGLE_PLACES_API_KEY` (field masks keep the billed fields small; answers
are cached in memory for 5 minutes). `POST .../items { googlePlaceId, position }` reads the place from Google
and saves it in `places` (`google_place_id`, address, lat, lng). Without a key these return 503 and the app
uses the sample catalog (`GET /api/places`, `{ placeId }`). The browser map uses the same key (or
`GOOGLE_MAPS_API_KEY`) through the Maps JavaScript API.

Reliability (`src/helpers/googlePlaces.js`): each request to Google has a 4 s budget (`PLACES_TIMEOUT_MS`, under the
gateway's 5 s to the trip service) and 2 s per attempt (`PLACES_ATTEMPT_TIMEOUT_MS`). Timeouts, network errors, 429 and
5xx are retried up to 2 times (`PLACES_RETRIES`) with exponential backoff and jitter (about 250 ms, then 500 ms;
`PLACES_RETRY_DELAY_MS`; a longer `Retry-After` wins), while the budget lasts. A bad key, a bad request and an unknown
place are not retried. If Google still fails, nearby searches and locate fall back to the last answer for the same
search (up to a day old); with none, the error is a short 502 or 503 ("Google Places did not respond"). Tested with
Google made unreachable inside the container: a cached search still answered in 11 ms, a new one gave up after two
attempts in 4.0 s.

## AI Travel Assistant: tool calling

With `GROQ_API_KEY` set, a question (`POST /api/advice`, GraphQL `askAdvice`) runs a tool-calling chain
(`src/agent.js`): the model decides which of two allow-listed tools to call, with what, sees the results, and decides
what to do next.

- `search_flights` reads: GET /api/flights on the flight service. At most 2 searches per question
  (`AGENT_MAX_TOOL_CALLS`); after that, and when the 45 s time budget runs low, it is no longer offered.
- `add_flight_to_trip` (`flight_id`, optional `trip_id`, default the trip open in the chat) would change data, so it
  only **proposes**. It is offered only after a search found flights, once per question. The code checks that the
  flight came from this question's searches and reads the trip from the trip service **as the caller** (`X-User-Id`
  from the gateway's token check): an unknown trip, someone else's trip or a shared trip you don't own is refused.
  The result is a `pending_action`; nothing is added. The chat shows it as a card with **Confirm and add** and
  **Cancel**; confirming calls the GraphQL `attachFlight` mutation as the user (human in the loop).

The model is told today's date and must only quote flights from the results. Each tool call is logged with its time
(`[agent] search_flights SEA → NRT -> 7 flights (812 ms)`). The answer is saved with `tool_steps`, up to 5 `flights`
and `pending_action` (JSON), which GraphQL returns as `steps`, `flights` and `pendingAction`. The chat shows the flights
as cards; adding one by hand needs the user to pick a trip and confirm. Everything the model produces is validated with zod
(`src/schemas.js`) before it is used: `search_flights` arguments before the flight service is called (an invalid call
is not run; the model gets the problems back), the final answer (an empty or oversized answer is retried once, without
tools, then the request fails with `502 LLM_UNAVAILABLE`), and the whole result before it is saved. In mock mode (`AI_MOCK=true`, or no key) a mock
(`src/mock.js`) takes the model's place in the same chain: it searches flights when a question names two airports
(and proposes the cheapest with `add_flight_to_trip` when it also asks to add it to the trip) and otherwise gives a realistic sample answer for the subject asked about (source `stub`).

## Live flight search (SerpApi Google Flights)

`GET /api/flights` with `origin`, `destination` and a future `departDate` also asks Google Flights through SerpApi
(`SERPAPI_API_KEY`, flight service only). Results are saved as `flights` rows (`source: "serpapi"`, `stops`,
`depart_local`, `arrive_local`, unique `external_key`), so they get normal ids that trips, the AI and GraphQL use.
Reliability: 8 s timeout per attempt, one retry for timeouts, network errors, 5xx and 429 (not for a bad key),
a searched route and date reused for 30 minutes, failures remembered for 60 s, and the stored catalog as the
fallback. The `X-Flight-Source` header says `live`, `live-cached`, `fallback` or `catalog`. A search without `departDate` lists only
catalog flights (live results belong to the date they were searched for) unless it asks for `source=serpapi`. The gateway gives
flight requests 20 s (`FLIGHT_TIMEOUT_MS`) so it does not cut off a slow search or its retry.

## Trip flights

`POST /api/trips/:id/flights { flightId }` (or `flightId` in `POST /api/trips`) makes the trip service read
the flight from the flight service and copy its details into `trip_flights`. `GET /api/trips/:id` includes `flights`.

## Docs

API docs are in `gateway/openapi.yaml` (everything) and each service's `openapi.yaml`, also served as
Swagger UI at `http://localhost:<port>/docs` (only with `docker-compose.dev.yml`; the services are private otherwise). The trip service has its own [README](trip-service/README.md).

## The CRUD services

Flights, hotels, car rentals, activities and advice share the same code. Only `src/resource.js` differs
(fields, filters, sample data); `src/crud.js` builds the table, validation and routes from it.

| Request | Result |
|---|---|
| `GET /api/<things>` | `200 { count, total, data }`, with filters, `sort`, `order`, `limit`, `offset` |
| `POST /api/<things>` | `201` + `Location` |
| `GET /api/<things>/:id` | `200` or `404` |
| `PUT` / `PATCH /api/<things>/:id` | `200` full / partial update |
| `DELETE /api/<things>/:id` | `204` |

Errors: `{ "error": { "code", "message", "details" } }`. A `400` lists every bad field in `details`.
`GET` responses are cached in Redis for 60 s and cleared on any write; if Redis is down, PostgreSQL is used.

## LLM service

- `POST /api/advice` with a `prompt` and no `content` asks Groq for the answer (`GROQ_API_KEY`, `LLM_MODEL`).
  In mock mode (`AI_MOCK=true`, or no key) it gives a realistic sample answer (`source: "stub"`). A model failure returns `502 LLM_UNAVAILABLE`.
- `POST /api/advice/trip-notes` (`src/notes.js`, GraphQL `tripNotes`) is a **fixed chain** for pre-trip notes. The
  code calls the user service (`/api/users/me`, home country) and the trip service (trip, flights, each day's
  places) in a set order, checks the plan itself (places before the flight lands, empty days), asks Groq once with
  **no tools** for JSON notes, then validates that JSON with a zod schema (`src/schemas.js`) and against the trip
  (days and item ids must exist; bad notes are dropped). If nothing usable is left, or more notes were dropped than
  kept, it sends the reply back to the model **once** with the problems listed and uses the reply with more valid
  notes. It always keeps its own findings. In mock mode, when the model call fails,
  or when the second reply is invalid too, the notes come from rules over the same data (`source: "stub"`).
  The checked notes are stored in `llm_db` (`trip_notes`, `src/notesStore.js`) and returned with their `id`; nothing on
  the trip changes yet. Invalid replies, retries and retries that passed are counted in `GET /metrics` (`validation`).
- `POST /api/advice/trip-notes/:id/checklist` (GraphQL `saveTripNotesToChecklist`) is the chain's last step, run when
  the traveler confirms in the app: the LLM service loads the stored notes (the caller's own, otherwise 404) and
  sends them to the trip service (`POST /api/trips/:id/checklist`, as the caller), which validates them again and
  keeps them as the trip's checklist. Titles the trip already has are skipped, so saving twice adds nothing. A trip
  service that is down or refuses the notes is a `502`. Every step of the chain is logged with its time.

## Changing a service

Edit `src/resource.js` and `openapi.yaml`. Tables are only created if missing, so run `docker compose down -v`
to reset data after adding a column.
To add a service: copy a CRUD service folder, add it to `docker-compose.yml`, a `*_SERVICE_URL` and rule in the
gateway's `src/config.js` and `src/routes.js`, and a test case.
