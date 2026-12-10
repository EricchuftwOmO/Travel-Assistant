# Travel Assistant

TCSS 559 Autumn 2026. A travel-planning app: a React frontend and small services behind an API gateway, all run with Docker.

- **Frontend** (`frontend/`, React + Vite): Flight Search, My Trips, Trip Details (Overview with pre-trip notes and the checklist, Day tabs, Expenses), My Profile, an AI assistant box and the admin Dashboard. It talks only to the gateway's GraphQL API.
- **User service**: accounts, login, Sign in with Google and profiles, as a **REST** API. The only service that handles tokens.
- **Trip service** (the monolith): trips, flights attached to trips, day-by-day itineraries, places, sharing a trip with other accounts, shared expenses and balances, and the pre-trip checklist.
- **Flight, hotel, car-rental and activity services**: CRUD, filters, PostgreSQL, Redis cache.
- **LLM service** (the AI part): an AI assistant that can search flights and propose adding one to your trip, which you confirm (tool calling) and pre-trip notes for a trip (a fixed chain), which you can save as the trip's checklist in the Trip service.
- **API gateway**: single entry point on port 8080. Serves the **GraphQL** API the frontend uses, asks the user service to check login tokens, and routes REST requests.

## Run

Needs Docker with Compose.

```sh
docker compose up --build -d     # build and start everything
docker compose ps                # wait until all show "healthy" (about 15 s)
curl http://localhost:8080/health
```

Then open the app at **http://localhost:5173** and log in as `alice@example.com` / `Password123!`.

**Roles:** every account is a `user` or an `admin`. Alice is the demo admin; the other demo accounts
(`bob@example.com`, `carol@example.com`, ... with the same password) are regular users. The role is read-only
through the API; change it in `user_db` (`UPDATE users SET role = 'admin' WHERE email = '...'`).

**Dashboard** (top bar, admins only): live calls and server errors per service, counted by the gateway, and AI usage
(requests, answer time, tokens, failed model calls) from the LLM service. It refreshes every 5 seconds. Other accounts
don't see the link, and the gateway answers them `403 FORBIDDEN`.

To work on the frontend with hot reload instead: `cd frontend && npm install && npm run dev` (the backend still runs in Docker).

> Upgrading from an older checkout? Accounts moved out of `trip_db` into the new `user_db`, so reset the sample data once with `docker compose down -v`.

`GET /api/health` calls `/health` on every service: `200 "ok"` when all are up, otherwise `503 "degraded"` with the reason for each.

Stop with `docker compose down` (keeps data) or `docker compose down -v` (back to sample data).
Ports and environment variables: [`deploy/DEPLOY.md`](deploy/DEPLOY.md). Kubernetes: see below.

**Optional:** `cp .env.example .env` and set `GROQ_API_KEY` for real model answers. Without it (or with `AI_MOCK=true`)
the LLM service runs in mock mode: the assistant gives realistic sample answers (`"source": "stub"`) and still searches
flights for questions like "Flights from SEA to HND", and pre-trip notes come from rules. `.env` is git-ignored.

**Optional:** set `SERPAPI_API_KEY` (from serpapi.com) for live Google Flights results when a search has from, to and a
future date. Then: `docker compose up -d flight-service`. Without it, Flight Search uses the stored catalog.

**Optional:** set `GOOGLE_PLACES_API_KEY` (a Google Cloud key with **Places API (New)** and **Maps JavaScript API**
enabled) to pick places on a Google map in Add place. Then rebuild: `docker compose up --build -d trip-service frontend`.
Without it, Add place uses the sample place list.

## Run on Kubernetes

Manifests for every component are in [`deploy/k8s/local`](deploy/k8s/local) (Docker Desktop Kubernetes; minikube or kind
work after loading the images) and [`deploy/k8s/cloud`](deploy/k8s/cloud) (GKE Autopilot, see
[`deploy/deploy.txt`](deploy/deploy.txt)). Needs `kubectl` and a running cluster. Stop Compose first
(`docker compose stop`), since both use ports 5173 and 8080.

```powershell
powershell -File deploy\k8s\build-images.ps1      # 9 images: travel-assistant/<service>:1.0
powershell -File deploy\k8s\create-secrets.ps1    # Secrets from .env (keys and passwords never go in Git)
kubectl apply -f deploy/k8s/local
kubectl -n travel-assistant get pods             # wait until all 13 are Running and 1/1 (about 30 s)
```

On macOS/Linux (or Git Bash) use `sh deploy/k8s/build-images.sh` and `sh deploy/k8s/create-secrets.sh`.
Then open **http://localhost:5173** (the frontend; its nginx forwards `/api` and `/graphql` to the gateway). The gateway
is also on http://localhost:8080 for Postman and GraphiQL. Every other service is internal (`ClusterIP`) and is reached
by its Service name, e.g. `http://trip-service:3001`.

| What | How |
|---|---|
| Settings | ConfigMap `app-config` (service URLs, `AI_MOCK`, model, cache) |
| Keys and passwords | Secrets `app-secrets` (JWT, Groq, SerpApi, Google Places, Google client ID) and `db-credentials`, made by `create-secrets` from `.env`; empty keys turn that feature off |
| Replicas | gateway and frontend 2 (stateless); services with a database 1, since each creates and seeds its database on first start |
| Health | readiness and liveness probes on `/health` for every service; `pg_isready` and `redis-cli ping` for the data stores |
| Resources | CPU and memory requests and limits on every container |
| Start order | services wait for PostgreSQL in an init container, so they start without crash loops |
| Data | PostgreSQL is a StatefulSet with a 1 GiB volume (its own sample data, separate from Compose) |

Useful commands:

```sh
kubectl -n travel-assistant get pods,svc
kubectl -n travel-assistant logs deploy/llm-service             # agent steps with their times
kubectl -n travel-assistant delete pod -l app=gateway --wait=false   # self-healing: new Pods start at once
kubectl -n travel-assistant patch configmap app-config --type merge -p '{"data":{"AI_MOCK":"true"}}'
kubectl -n travel-assistant rollout restart deploy/llm-service  # pick up a changed setting or Secret
kubectl delete namespace travel-assistant                       # remove everything (data too)
```

After changing code, rebuild the images and run `kubectl -n travel-assistant rollout restart deploy/<service>`.

## Try it

All requests go through the gateway; the other services are private to the Docker network. To browse a service's Swagger UI, start with
`docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build`: `http://localhost:3009/docs` (accounts), `3001` trips, `3004` flights,
`3005` hotels, `3006` car rentals, `3007` activities, `3008` advice. Full API: [`backend/gateway/openapi.yaml`](backend/gateway/openapi.yaml).

**Login:** every route needs `Authorization: Bearer <token>` except register, login, Google sign-in, health and reading
flights, hotels, car rentals and activities. The gateway checks the token with the user service. Get a token with the sample user:

```sh
curl -X POST http://localhost:8080/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"alice@example.com","password":"Password123!"}'
```

| Resource | Path | Filters |
|---|---|---|
| Accounts and profile (GraphQL, what the frontend uses) | `POST /api/graphql` (or `/graphql`): `me`, `register`, `login`, `loginWithGoogle`, `updateBasicInfo`, `updateLanguageSettings`, `updateTravelPreferences`, `deleteMe` | |
| Accounts (REST, user service) | `/api/auth/register`, `/api/auth/login`, `/api/auth/google`, `/api/users/me` | |
| Trips, flights on trips, itineraries, places, sharing, expenses, advice, notes and checklist (GraphQL, what the frontend uses) | `myTrips`, `trip` (with `members`, `expenses`, `balances`, `checklist`), `itineraryDay`, `createTrip`, `updateTrip`, `deleteTrip`, `attachFlight`, `detachFlight`, `addItineraryItem`, `reorderItineraryItems`, `removeItineraryItem`, `addTripMember`, `linkTripMember`, `removeTripMember`, `addExpense`, `updateExpense`, `deleteExpense`, `places`, `nearbyPlaces`, `locatePlace`, `myAdvice`, `askAdvice`, `tripNotes`, `saveTripNotesToChecklist`, `setChecklistItemDone`, `removeChecklistItem`, `flights`, `metrics` (admins) (see `backend/gateway/README.md`) | |
| Trips and itineraries (REST) | `/api/trips`, `/api/trips/{id}/itineraries/{day}/items` | `search` (in the title), `status` (`upcoming` or `past`) |
| Sharing, expenses, checklist (REST) | `/api/trips/{id}/members`, `/api/trips/{id}/expenses`, `/api/trips/{id}/balances`, `/api/trips/{id}/checklist` | `category` (expenses) |
| Trip flights | `/api/trips/{id}/flights` (`POST { flightId }`), or `flightId` when creating a trip | |
| Places (sample catalog) | `/api/places` | `city`, `category` |
| Places (Google) | `/api/places/nearby`, `/api/places/locate` | `lat`, `lng`, `radius`, `category` |
| Flights | `/api/flights` | `origin`, `destination`, `departDate`, `maxPrice`, `source` (`catalog` or `serpapi`) |
| Hotels | `/api/hotels` | `city`, `country`, `minStars`, `maxPrice`, `available` |
| Car rentals | `/api/car-rentals` | `city`, `carType`, `minSeats`, `maxPrice`, `available` |
| Activities | `/api/activities` | `city`, `category`, `maxPrice`, `q` |
| Advice (your own only) | `/api/advice` | `tripId`, `topic` |

Flights, hotels, car rentals, activities and advice support `GET`, `POST`, `GET/PUT/PATCH/DELETE /{id}`, plus
`sort`, `order`, `limit`, `offset`. Errors look like `{ "error": { "code", "message", "details" } }`.
Advice belongs to the signed-in user: the gateway sends the caller's id (from the token) as `X-User-Id`, the
LLM service sets `user_id` from it, and another user's advice answers 404 (a body naming another `user_id` is 403).

```sh
# GraphQL: who am I?
curl -X POST http://localhost:8080/api/graphql -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"query":"{ me { id name email } }"}'

curl "http://localhost:8080/api/hotels?city=Tokyo&minStars=4&maxPrice=200"

# pre-trip notes: the LLM service reads your profile and the trip, asks the model once, and checks its JSON
TOKEN=<token from login>
curl -X POST http://localhost:8080/api/advice/trip-notes -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"trip_id":1}'
# ...then save those checked notes (the "id" from the answer) as the trip's checklist in the Trip service
curl -X POST http://localhost:8080/api/advice/trip-notes/<id>/checklist -H "Authorization: Bearer $TOKEN"
curl http://localhost:8080/api/trips/1/checklist -H "Authorization: Bearer $TOKEN"
```

## Test

```sh
# Postman collection (needs the stack running): 80 requests (Google cases pass with or without a key)
npx newman run tests/Travel-Assistant.postman_collection.json -e tests/local.postman_environment.json

# Unit tests (Node 22+, no database needed)
(cd backend/gateway && npm install && npm test)        # 60 tests
(cd backend/llm-service && npm install && npm test)    # 58 tests
(cd backend/user-service && npm install && npm test)   # REST routes, Google sign-in and profile validation
(cd backend/trip-service && npm install && npm test)   # 37 tests (Google Places client with retries, expenses, batch reads, checklist)
```

## Data

Each service creates its own database and sample rows on first start (seven databases, one PostgreSQL server).
SQL exports are in [`data/`](data/README.md).

## Layout

```
frontend/       React app (Vite); Dockerfile serves it with nginx on port 5173
backend/        gateway, user-service, trip-service, flight/hotel/car-rental/activity-service, llm-service
docker-compose.yml
data/           SQL exports of the seven databases
tests/          Postman collection and environment (import into Postman)
deploy/         k8s/local and k8s/cloud manifests, build and Secret scripts, deploy.txt (GKE), DEPLOY.md
docs/ARCHITECTURE.md
```

## Design

Architecture, the data model and both AI chains (with sequence diagrams) are in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). The LLM service is the AI component. Its assistant may call two tools
(`search_flights` on the flight service, and `add_flight_to_trip`, which only proposes a change the user confirms),
and its pre-trip notes chain reads the user and trip services, asks the model once for JSON notes, validates them and,
after the user confirms, saves them as the trip's checklist in the trip service. Prices, ids and trip data always come
from the services, never from the model.
