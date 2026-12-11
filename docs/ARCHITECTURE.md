# Travel Assistant: architecture (current state)

Diagrams are [Mermaid](https://mermaid.js.org/) and render on GitHub. Dashed boxes are external APIs.
A one-page picture of the same system is in [component-diagram.png](component-diagram.png) (source: `component-diagram.svg`).

## 1. Services

```mermaid
flowchart TB
    client["CLIENT<br/>React app :5173"]
    gateway["API GATEWAY :8080<br/>GraphQL at /graphql · REST proxy /api/* · login check via user service<br/>CORS · X-Request-Id · timeouts · /api/health"]
    maps["GOOGLE MAPS JAVASCRIPT API<br/>map picker in Add place"]:::external

    client -->|"GraphQL + Bearer JWT"| gateway
    client -.->|"from the browser"| maps

    user["USER SERVICE :3009<br/>/api/auth (incl. Google) · /api/users<br/>(signs and validates JWTs)"]
    trip["TRIP SERVICE :3001 (monolith)<br/>/api/trips (+ flights, itineraries, members, expenses, balances) · /api/places<br/>(trusts X-User-Id from the gateway)"]

    gateway -->|"/api/auth, /api/users"| user
    gateway -->|"every protected request: GET /api/auth/validate"| user
    gateway -->|"/api/trips, /api/places"| trip
    user -->|"delete account: DELETE /internal/my-data"| trip
    trip -->|"attach flight: GET /api/flights/:id"| flight

    subgraph search["Search services (PostgreSQL + Redis cache)"]
        flight["FLIGHT SERVICE :3004<br/>/api/flights (catalog + live search)"]
        hotel["HOTEL SERVICE :3005<br/>/api/hotels"]
        car["CAR RENTAL SERVICE :3006<br/>/api/car-rentals"]
        activity["ACTIVITY SERVICE :3007<br/>/api/activities"]
    end

    llm["LLM SERVICE :3008<br/>/api/advice: AI assistant (2 tools)<br/>/api/advice/trip-notes: pre-trip notes (fixed chain)"]

    gateway -->|"/api/flights (20 s timeout)"| flight
    gateway -->|"/api/hotels"| hotel
    gateway -->|"/api/car-rentals"| car
    gateway -->|"/api/activities"| activity
    gateway -->|"/api/advice (60 s timeout)"| llm

    subgraph pg["PostgreSQL server (one database per service)"]
        udb[("user_db")]
        tdb[("trip_db")]
        fdb[("flight_db")]
        hdb[("hotel_db")]
        cdb[("car_rental_db")]
        adb[("activity_db")]
        ldb[("llm_db")]
    end

    redis[("REDIS<br/>GET cache, keys prefixed per service")]

    user --> udb
    trip --> tdb
    flight --> fdb
    hotel --> hdb
    car --> cdb
    activity --> adb
    llm --> ldb

    flight -.-> redis
    hotel -.-> redis
    car -.-> redis
    activity -.-> redis

    llm -->|"search_flights tool (at most 2 calls)"| flight
    llm -->|"pre-trip notes: home country"| user
    llm -->|"pre-trip notes: trip, flights, days, then (after you confirm) the checklist<br/>add_flight_to_trip: read the trip as the caller"| trip

    groq["GROQ API<br/>language model openai/gpt-oss-20b"]:::external
    serpapi["SERPAPI<br/>Google Flights, live one-way prices"]:::external
    places["GOOGLE PLACES API (New)<br/>nearby places, locate a destination"]:::external
    identity["GOOGLE IDENTITY<br/>Sign in with Google token"]:::external

    llm -.->|"if GROQ_API_KEY is set"| groq
    flight -.->|"timeout, retry, catalog fallback"| serpapi
    trip -.->|"Add place map (timeout, retries, last-answer fallback)"| places
    user -.->|"verify the ID token"| identity

    classDef external stroke-dasharray: 5 5,fill:#ffffff,color:#333
```

Dotted arrows to Redis mean the cache is optional: if Redis is down, the services read
from PostgreSQL instead. (The LLM service has the same cache code, but Compose does not give it a `REDIS_URL`.)

**The monolith is the Trip service.** Trips, flights on trips, day-by-day itineraries, places and shared expenses
(members, expenses, balances and settlements) live in one PostgreSQL database and use transactions.

**The AI component is the LLM service.** It has two chains, and calls other services directly (not through the gateway):
- **Pre-trip notes (fixed chain):** the code reads the traveler from the User service and the trip from the Trip
  service, checks the plan, asks Groq once (no tools) for JSON notes and checks them. The checked notes are kept in
  `llm_db`; when the traveler confirms, the LLM service hands exactly those notes to the Trip service, which keeps them
  as the trip's checklist.
- **AI assistant (tool-calling chain):** Groq decides which of two tools to call: `search_flights` (the Flight
  service, at most twice per question) and `add_flight_to_trip`, which reads the trip from the Trip service as the
  caller and only proposes the change; the user confirms it in the app. The answer is saved in `llm_db`.

## 2. Containers and ports

| Container | Image / folder | Port | Published | Depends on |
|---|---|---|---|---|
| `gateway` | `backend/gateway` | 8080 | `8080` (all clients) | none (answers 502 if a service is down) |
| `frontend` | `frontend` (nginx) | 80 | `5173` | gateway |
| `user-service` | `backend/user-service` | 3009 | no (dev override only) | postgres (healthy) |
| `trip-service` | `backend/trip-service` | 3001 | no (dev override only) | postgres (healthy) |
| `flight-service` | `backend/flight-service` | 3004 | no (dev override only) | postgres (healthy), redis |
| `hotel-service` | `backend/hotel-service` | 3005 | no (dev override only) | postgres (healthy), redis |
| `car-rental-service` | `backend/car-rental-service` | 3006 | no (dev override only) | postgres (healthy), redis |
| `activity-service` | `backend/activity-service` | 3007 | no (dev override only) | postgres (healthy), redis |
| `llm-service` | `backend/llm-service` | 3008 | no (dev override only) | postgres (healthy) |
| `postgres` | `postgres:16` | 5432 | no | none |
| `redis` | `redis:7-alpine` | 6379 | no | none |

Only the gateway and the web app publish ports. Every other service is private to the Docker network.
`docker-compose.dev.yml` is an optional override that opens them on `127.0.0.1` so each service's Swagger UI
(`/docs`) can be browsed during development.

## 3. A cached read (flights, hotels, car rentals, activities)

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant S as Hotel Service
    participant R as Redis
    participant P as PostgreSQL

    C->>G: GET /api/hotels?city=Tokyo
    G->>S: forward unchanged (+ X-Request-Id)
    S->>R: look up cached response
    alt cache hit
        R-->>S: cached JSON
        S-->>G: 200 (X-Cache: HIT)
    else cache miss, or Redis down
        S->>P: SELECT ... WHERE city = 'Tokyo'
        P-->>S: rows
        S->>R: store for 60 s (skipped if Redis is down)
        S-->>G: 200 (X-Cache: MISS)
    end
    G-->>C: 200 + JSON
    Note over S,R: Any POST, PUT, PATCH or DELETE bumps a version number,<br/>so older cached responses are never served again.
```

A flight search with a future `departDate` goes to SerpApi first (live Google Flights prices, saved to
`flight_db`). If SerpApi has no key or still fails after one retry (timeouts, network errors, 5xx and 429 are retried), the service answers from its stored catalog and
says so in the `X-Flight-Source: fallback` and `X-Flight-Notice` headers.

## 4. The two AI chains

### AI assistant (tool-calling chain)

The model can call two tools. Both are allow-listed in `src/agent.js`, and the code runs every call after checking
its arguments with zod (`src/schemas.js`); the model never calls an API itself.

| Tool | What the code does | Changes data? |
|---|---|---|
| `search_flights(origin, destination, departDate?, maxPrice?)` | `GET /api/flights` on the Flight service (at most 2 per question) | no |
| `add_flight_to_trip(flight_id, trip_id?)` | checks the flight came from this question's searches, reads the trip from the Trip service **as the caller**, and returns a pending action | no: only after the user confirms in the app |

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant L as LLM Service
    participant M as Groq
    participant F as Flight Service
    participant T as Trip Service
    participant P as PostgreSQL (llm_db)

    C->>G: GraphQL askAdvice(tripId, topic, prompt) + Bearer JWT
    G->>L: POST /api/advice + X-User-Id = the caller { trip_id, topic, prompt }
    alt "content" was sent (REST only)
        L->>P: INSERT (source = user)
    else mock mode (AI_MOCK=true or no GROQ_API_KEY)
        L->>L: the mock takes the model's place in the same loop (searches flights if two airports are named,<br/>then proposes the cheapest if the question asks to add it to the trip)
        L->>P: INSERT a realistic sample answer (source = stub)
    else normal case
        L->>M: the question + the tools on offer
        loop while the model asks for a tool (2 searches, 1 proposal, 45 s budget)
            alt search_flights(origin, destination, departDate)
                L->>F: GET /api/flights (live via SerpApi, or the catalog)
                F-->>L: flights, cheapest first
            else add_flight_to_trip(flight_id, trip_id?) (offered only after a search found flights)
                L->>L: the flight must be one this question's searches found
                L->>T: GET /api/trips/:id with X-User-Id = the caller
                T-->>L: the trip (404 if it is not the caller's)
                L->>L: owner only → pending_action (nothing is added)
            end
            L->>M: the result (or the problem, e.g. "only the owner can add flights")
        end
        alt model answers (zod: not empty, under 4000 characters, one retry)
            M-->>L: final answer
            L->>P: INSERT (source = llm, tool_steps, flights, pending_action)
        else model fails or times out
            L-->>G: 502 LLM_UNAVAILABLE
            G-->>C: error (the chat shows Try again)
        end
    end
    L-->>G: 201 + saved record
    G-->>C: Advice { content, steps, flights, pendingAction }

    opt pendingAction is set: the chat shows Confirm and add / Cancel
        Note over C: Cancel changes nothing
        C->>G: Confirm → GraphQL attachFlight(tripId, flightId) + Bearer JWT
        G->>T: POST /api/trips/:id/flights as the user (owner only, 409 if already there)
        T-->>G: 201 trip flight
        G-->>C: added, and the open trip page reloads
    end
```

**Human in the loop.** `add_flight_to_trip` is the only tool that would change data, so it stops at a proposal. The
user's click on **Confirm and add** is what adds the flight, through the same `attachFlight` mutation and owner check
as adding it by hand. Each tool call is logged with its time, e.g.
`[agent] search_flights SEA → HND on 2027-01-10 -> 8 flights (1017 ms)`.

What the code refuses, whatever the model asks for:
- a `flight_id` that this question's searches did not find;
- a trip the caller can't see (another user's), or a shared trip the caller doesn't own;
- a second proposal in the same question, or any tool that is not on the list (e.g. `delete_trip`);
- arguments that fail the zod schema (the model gets the problems back and can correct itself).

### Pre-trip notes (fixed chain)

```mermaid
sequenceDiagram
    participant C as Client
    participant G as Gateway
    participant L as LLM Service
    participant U as User Service
    participant T as Trip Service
    participant M as Groq

    C->>G: GraphQL tripNotes(tripId) + Bearer JWT
    G->>L: POST /api/advice/trip-notes (+ X-User-Id)
    L->>U: GET /api/users/me (home country)
    L->>T: GET /api/trips/:id, /itineraries and each day
    Note over L: checks the plan: places before the flight lands, empty days
    alt a model is in use (not mock mode)
        L->>M: one call, no tools, JSON only
        M-->>L: reply
        Note over L: zod schema (schemas.js), then the trip:<br/>bad notes are dropped, days and item ids must exist
        opt nothing usable, or more notes dropped than kept
            L->>M: the same messages + the reply + "did not pass validation: <problems>"
            M-->>L: second reply, validated the same way (the one with more valid notes is used)
        end
    end
    alt valid notes
        Note over L: adds its own findings
    else mock mode, model call failed, or both replies invalid
        Note over L: notes built from rules (source stub)
    end
    Note over L: stores the checked notes in llm_db (trip_notes) for this user and trip
    L-->>G: 200 { id, source, notes }
    G-->>C: TripNotes (nothing on the trip has changed)

    Note over C: the traveler reads the notes and confirms "Save to checklist"
    C->>G: GraphQL saveTripNotesToChecklist(notesId) + Bearer JWT
    G->>L: POST /api/advice/trip-notes/:id/checklist (+ X-User-Id)
    Note over L: loads the stored notes (only the caller's, otherwise 404)
    L->>T: POST /api/trips/:id/checklist { items } (+ X-User-Id)
    Note over T: validates the items again, skips titles the trip already has
    T-->>L: 201 { added, skipped, items }
    L-->>G: 201 { added, skipped, items }
    G-->>C: ChecklistSaveResult
```

The model's validated output is what reaches the next service: the browser sends only the notes' id, so the Trip
service gets the notes the code checked, never notes edited in the page. Getting notes changes nothing; the write
waits for the traveler to confirm (human in the loop), and saving the same notes twice adds nothing. Each step is
logged with its result and time (`[notes] trip 4: trip-service POST checklist (notes 1) -> 201, added 11, skipped 0 in 29 ms`).
Without the User service the notes simply leave out the home country; without the Trip service the call fails,
because there is no trip to write notes about (and saving answers 502, leaving the notes unsaved).

## 5. Data model (one database per service)

```mermaid
erDiagram
    FLIGHTS {
        int id PK
        text airline
        text flight_number
        text origin
        text destination
        timestamptz depart_at
        timestamptz arrive_at
        numeric price
        text currency
        int seats_available
        int stops
        text source "catalog or serpapi"
        text depart_local
        text arrive_local
        text external_key "a live result found again updates its row"
    }
    HOTELS {
        int id PK
        text name
        text city
        text country
        text address
        int stars
        numeric price_per_night
        text currency
        numeric rating
        boolean available
    }
    CAR_RENTALS {
        int id PK
        text company
        text car_type
        text model
        text pickup_city
        int seats
        text transmission
        numeric price_per_day
        text currency
        boolean available
    }
    ACTIVITIES {
        int id PK
        text name
        text city
        text category
        text description
        numeric price
        text currency
        int duration_minutes
        numeric rating
    }
    ADVICE {
        int id PK
        text user_id
        int trip_id
        text topic
        text prompt
        text content
        text model
        text source "llm, stub or user"
        text tool_steps "JSON"
        text flights "JSON"
        text pending_action "JSON, a change to confirm"
    }
    TRIP_NOTES {
        int id PK
        int user_id
        int trip_id
        jsonb notes "validated pre-trip notes"
        text source "llm or stub"
        timestamptz saved_at "when sent to the checklist"
    }
```

The tables are deliberately separate databases with no foreign keys between them (each also has `created_at`).
`ADVICE.user_id` and `ADVICE.trip_id` point at users and trips owned by other services,
so they are plain values, not enforced references. The LLM service sets `ADVICE.user_id` from the gateway's
`X-User-Id` header and only lets that user read, change or delete the row (another user's row is 404).
`TRIP_NOTES` works the same way: only the user who asked for the notes can send them to the checklist.

`user_db` (user service):

```mermaid
erDiagram
    USERS ||--o| TRAVEL_PREFERENCES : has
    USERS {
        int id PK
        text first_name
        text last_name
        text email UK
        text password_hash "null for Google-only accounts"
        text google_sub UK
        text gender
        date date_of_birth
        text phone
        text country
        text language
        text timezone
    }
    TRAVEL_PREFERENCES {
        int user_id PK, FK
        text budget_level
        text_array travel_styles
    }
```

`trip_db` (trip service, the monolith) has its own foreign keys inside the one database:

```mermaid
erDiagram
    TRIPS ||--o{ TRIP_FLIGHTS : "flights on the trip"
    TRIPS ||--|{ ITINERARIES : "one per date"
    ITINERARIES ||--o{ ITINERARY_ITEMS : "ordered by position"
    PLACES ||--o{ ITINERARY_ITEMS : "visited in"
    TRIPS ||--o{ TRIP_MEMBERS : "people sharing costs"
    TRIPS ||--o{ EXPENSES : has
    TRIP_MEMBERS ||--o{ EXPENSES : "paid by"
    EXPENSES ||--|{ EXPENSE_SHARES : "split into"
    TRIP_MEMBERS ||--o{ EXPENSE_SHARES : owes
    TRIPS ||--o{ TRIP_CHECKLIST_ITEMS : "pre-trip checklist"
    TRIPS {
        int id PK
        int owner_id "user id from user_db, not a FK"
        text title
        text destination
        date start_date
        date end_date
    }
    TRIP_FLIGHTS {
        int id PK
        int trip_id FK
        int flight_id "copy of a flight_db flight"
        text airline
        text flight_number
        text origin
        text destination
        timestamptz depart_at
        timestamptz arrive_at
        numeric price
        text currency
    }
    ITINERARIES {
        int id PK
        int trip_id FK
        int day_number
        date date
    }
    ITINERARY_ITEMS {
        int id PK
        int itinerary_id FK
        int place_id FK
        int position
    }
    PLACES {
        int id PK
        text google_place_id UK
        text name
        text city
        text category
    }
    TRIP_MEMBERS {
        int id PK
        int trip_id FK
        text name "unique per trip, any case"
    }
    EXPENSES {
        int id PK
        int trip_id FK
        int paid_by FK
        text title
        numeric amount
        text currency
        text category
        date spent_on
    }
    EXPENSE_SHARES {
        int expense_id PK, FK
        int member_id PK, FK
        numeric amount
    }
    TRIP_CHECKLIST_ITEMS {
        int id PK
        int trip_id FK
        text category
        text priority "high, medium or low"
        text title "unique per trip, any case"
        text detail
        int day_number "the trip day it is about, or null"
        boolean done
    }
```

Deleting a trip removes its days, flights, members, expenses, shares and checklist. A member who paid for or shares an
expense cannot be removed; those two foreign keys are checked at commit so that deleting the whole trip
still cascades.

## 6. Where the pieces live

```
Travel-Assistant/
├── docker-compose.yml          all containers, ports, database and cache wiring
├── package.json                npm workspaces: one npm install for every service and the frontend
├── docs/                       this file, component-diagram.svg / .png, ai-compositions.md, graphql/example-queries.md
├── data/                       SQL dumps of the sample databases (see data/README.md)
├── deploy/                     deployment notes (DEPLOY.md)
├── frontend/                   React + Vite app; src/api.js is the only place that calls the gateway (GraphQL)
└── backend/
    ├── gateway/                routing table in src/routes.js, URLs in src/config.js, src/graphql/, openapi.yaml
    ├── user-service/           accounts, login, Google sign-in and profiles (REST, src/routes.js)
    ├── trip-service/           trips, trip flights, itineraries, places, shared expenses (hand-written; see its README.md)
    ├── flight-service/         each CRUD service has the same layout:
    ├── hotel-service/            server.js            start-up
    ├── car-rental-service/       src/resource.js      fields, filters, sample data (the only file that differs)
    ├── activity-service/         src/crud.js          generic CRUD routes and validation
    └── llm-service/              openapi.yaml, Dockerfile, package.json
                                (flight-service also has src/serpapi.js and src/liveSearch.js;
                                 llm-service also has src/agent.js (both tools), src/schemas.js (zod),
                                 src/notes.js and src/notesStore.js (pre-trip notes), src/llm.js and src/mock.js)
```

API reference: `backend/gateway/openapi.yaml` and each service's Swagger UI at `http://localhost:<port>/docs` (with `docker-compose.dev.yml`).
GraphQL schema: `backend/gateway/src/graphql/schema.graphql` (21 queries, 26 mutations), with GraphiQL at `http://localhost:8080/graphql`.
Nested lists are batched with DataLoader (`src/graphql/loaders.js`): flights, days and places for any number of trips are one
Trip Service call each (`/api/trips/flights?tripIds=…`, `/api/trips/itineraries?tripIds=…&include=items`). Queries deeper than
6 levels or larger than 300 fields are refused before they run (`src/graphql/queryLimits.js`).
