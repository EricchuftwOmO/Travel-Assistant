# Travel Assistant

TCSS 559 Autumn 2026, Phase III. A travel-planning web app built as a hybrid service architecture:

- a monolithic core (the Trip service);
- REST microservices;
- a GraphQL API on the gateway;
- an AI service that is one step in two service chains;
- a React frontend with a live analytics dashboard.

Everything runs with Docker Compose, on Kubernetes locally, and on Google Kubernetes Engine (GKE).

- **Frontend** (`frontend/`, React + Vite + React Router): Flight Search, My Trips, Trip Details (Overview with
  pre-trip notes and the checklist, Day tabs, Expenses), My Profile, an AI assistant box and the admin Dashboard. It
  talks only to the gateway's GraphQL API.
- **API gateway** (`backend/gateway`): the single entry point on port 8080. It serves the **GraphQL** API (GraphQL
  Yoga, DataLoader, depth and size limits), asks the user service to check login tokens, and routes REST requests.
- **Trip service** (the monolith): trips, flights on trips, day-by-day itineraries, places, sharing a trip with other
  accounts, shared expenses and balances, and the pre-trip checklist. One PostgreSQL database, with transactions.
- **User service**: accounts, login (JWT), Sign in with Google, profiles and roles (`user` or `admin`).
- **Flight, hotel, car-rental and activity services**: REST CRUD with filters, PostgreSQL and a Redis cache. The
  flight service adds live Google Flights prices (SerpApi).
- **LLM service** (the AI service, Groq): an assistant that can search flights and propose adding one to your trip
  (tool calling), and pre-trip notes for a trip (a fixed chain) that you can save as the trip's checklist.

## 1. Prerequisites

- [Docker Desktop](https://www.docker.com/products/docker-desktop/) with Compose: enough to run everything.
- Node.js 22.9 or later, to run the tests or a service outside Docker.
- For Kubernetes: `kubectl` and a local cluster (Docker Desktop Kubernetes; minikube or kind work after loading the
  images). For GKE: the Google Cloud CLI (`gcloud`); see [`deploy/deploy.txt`](deploy/deploy.txt).
- No API key is needed. Without keys, the AI runs in mock mode and the optional features (live flights, the Google
  map, Sign in with Google) are switched off.

## 2. Configuration

**Install** (only needed for tests or running a service outside Docker). The root `package.json` uses npm
workspaces, so one command installs every service and the frontend:

```sh
npm install
```

Each service also keeps its own `package.json` and `package-lock.json`. Its `Dockerfile` installs from those
(`npm ci --omit=dev`), so the images don't depend on the root lock file.

**Environment.** Copy the example file. Docker Compose reads `.env` automatically. Every value is optional, and
`.env` is git-ignored.

```sh
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
```

| Variable | Example | Used by | What it does |
|---|---|---|---|
| `DB_USER`, `DB_PASSWORD` | `postgres` | all services with a database | PostgreSQL login |
| `JWT_SECRET` | a long random string | user service | signs and checks login tokens (the built-in default is for development only) |
| `GROQ_API_KEY` | `gsk_...` | LLM service | the language model; empty = mock mode |
| `LLM_MODEL` | `openai/gpt-oss-20b` | LLM service | Groq model |
| `AI_MOCK` | `false` | LLM service | `true` = mock mode even with a key (canned answers, no model call) |
| `SERPAPI_API_KEY` | `...` | flight service | live Google Flights prices; empty = the stored catalog |
| `GOOGLE_PLACES_API_KEY` | `AIza...` | trip service | Add place on a Google map; empty = the sample place list |
| `GOOGLE_MAPS_API_KEY`, `GOOGLE_MAP_ID` | `AIza...` | frontend build | the map in the browser (uses the Places key if empty); rebuild the frontend after changing |
| `GOOGLE_CLIENT_ID` | `...apps.googleusercontent.com` | user service, frontend build | Sign in with Google; empty = the button is hidden |

Every setting, with ports and the defaults each service uses, is in [`deploy/DEPLOY.md`](deploy/DEPLOY.md).

**Getting the keys** (all have free tiers; never commit a key):

| Key | Where |
|---|---|
| `GROQ_API_KEY` | sign in at [console.groq.com](https://console.groq.com) → API Keys → Create API Key |
| `SERPAPI_API_KEY` | sign up at [serpapi.com](https://serpapi.com) (free plan) → Dashboard → Your Private API Key |
| `GOOGLE_PLACES_API_KEY` | [Google Cloud Console](https://console.cloud.google.com): create a project, enable **Places API (New)** and **Maps JavaScript API**, then APIs & Services → Credentials → Create credentials → API key. Restrict the browser key to your site |
| `GOOGLE_CLIENT_ID` | the same console → Credentials → Create credentials → OAuth client ID → Web application; add `http://localhost:5173` as an authorised JavaScript origin |

## 3. Run with Docker Compose

```sh
docker compose up --build -d     # build and start everything (11 containers)
docker compose ps                # wait until all show "healthy" (about 15 s)
curl http://localhost:8080/api/health
```

Or, from the root: `npm run start:docker`.

| What | URL |
|---|---|
| Web app | http://localhost:5173 |
| API gateway (REST under `/api`) | http://localhost:8080 |
| GraphQL endpoint and GraphiQL (open it in a browser) | http://localhost:8080/graphql |
| Health of every service | http://localhost:8080/api/health |
| Swagger UI of each service | `http://localhost:<port>/docs`, after starting with `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d`. Ports: 3009 accounts, 3001 trips, 3004 flights, 3005 hotels, 3006 car rentals, 3007 activities, 3008 AI |

Log in as `alice@example.com` / `Password123!`.

**Demo accounts.** Alice is the demo **admin**. `bob@example.com`, `carol@example.com`, `david@example.com` and
`emma@example.com` (same password) are regular users. The role comes from `user_db` and is read-only through the API.

**Dashboard** (top bar, admins only). It shows live calls and server errors per service, counted by the gateway, plus
AI usage from the LLM service: requests, answer time, tokens, fallbacks and failed model calls. It refreshes every
5 seconds. Other accounts don't see the link, and the gateway answers them `403 FORBIDDEN`.

**Stopping.** `docker compose down` keeps the data; `docker compose down -v` goes back to the sample data. Each service
creates its own database and sample rows on first start (seven databases, one PostgreSQL server). SQL exports are in
[`data/`](data/README.md).

To work on the frontend with hot reload: `npm run dev --workspace frontend` (the backend still runs in Docker).

## 4. Run on Kubernetes

Manifests for every component are in [`deploy/k8s/local`](deploy/k8s/local) (Docker Desktop Kubernetes) and
[`deploy/k8s/cloud`](deploy/k8s/cloud) (GKE Autopilot). Stop Compose first (`docker compose stop`), because both use
ports 5173 and 8080.

```powershell
powershell -File deploy\k8s\build-images.ps1      # 9 images: travel-assistant/<service>:1.1
powershell -File deploy\k8s\create-secrets.ps1    # Secrets from .env (keys and passwords never go in Git)
kubectl apply -f deploy/k8s/local
kubectl -n travel-assistant get pods             # wait until all 13 are Running and 1/1 (about 30 s)
```

On macOS or Linux (or Git Bash), use `sh deploy/k8s/build-images.sh` and `sh deploy/k8s/create-secrets.sh`.

Then open **http://localhost:5173**. The frontend's nginx forwards `/api` and `/graphql` to the gateway, which is also on
http://localhost:8080 for Postman and GraphiQL. Every other service is internal (`ClusterIP`) and is reached by its
Service name, for example `http://trip-service:3001`.

| What | How |
|---|---|
| Settings | ConfigMap `app-config` (service URLs, `AI_MOCK`, model, cache) |
| Keys and passwords | Secrets `app-secrets` (JWT, Groq, SerpApi, Google Places, Google client ID) and `db-credentials`, made by `create-secrets` from `.env`; an empty key turns that feature off |
| Replicas | gateway and frontend 2 (stateless); services with a database 1, since each creates and seeds its database on first start. On GKE an autoscaler runs the gateway with 2 to 4 replicas |
| Health | readiness and liveness probes on `/health` for every service; `pg_isready` and `redis-cli ping` for the data stores |
| Resources | CPU and memory requests and limits on every container |
| Start order | services wait for PostgreSQL in an init container, so they start without crash loops |
| Data | PostgreSQL is a StatefulSet with its own volume (separate from Compose) |

Useful commands:

```sh
kubectl -n travel-assistant get pods,svc
kubectl -n travel-assistant logs deploy/llm-service             # AI chain steps with their times
kubectl -n travel-assistant delete pod -l app=gateway --wait=false   # self-healing: new Pods start at once
kubectl -n travel-assistant patch configmap app-config --type merge -p '{"data":{"AI_MOCK":"true"}}'
kubectl -n travel-assistant rollout restart deploy/llm-service  # pick up a changed setting or Secret
kubectl delete namespace travel-assistant                       # remove everything (data too)
```

After changing code, build with a new tag and change the tag in the manifests. The manifests use
`imagePullPolicy: IfNotPresent`, so an old image with the same tag may keep running.

**Cloud (GKE Autopilot, us-west1).** The whole system runs from `deploy/k8s/cloud`, with images in Artifact Registry.
Only the frontend is public: http://8.229.141.191/, with the API under `/api` and `/graphql` on the same address.
It is scaled to 0 Pods between demos to save cost. Start it again with:

```sh
kubectl config use-context gke_<PROJECT_ID>_us-west1_travel-assistant
kubectl apply -f deploy/k8s/cloud
```

It is ready in 2 to 5 minutes. Creating the cluster, IAM, pausing and clean-up are in [`deploy/deploy.txt`](deploy/deploy.txt).

## 5. APIs

| What | Where |
|---|---|
| Everything a client can call, in one spec | [`backend/gateway/openapi.yaml`](backend/gateway/openapi.yaml) |
| Each service's own spec | `backend/<service>/openapi.yaml`, served by Swagger UI at `/docs` (see section 3) |
| GraphQL schema, with descriptions | [`backend/gateway/src/graphql/schema.graphql`](backend/gateway/src/graphql/schema.graphql) (21 queries, 26 mutations) |
| GraphQL examples with real responses | [`docs/graphql/example-queries.md`](docs/graphql/example-queries.md) |
| Postman collection | [`tests/Travel-Assistant.postman_collection.json`](tests/Travel-Assistant.postman_collection.json) and `tests/local.postman_environment.json` |

**Authentication.** Every route needs `Authorization: Bearer <token>`, except:

- register, login and Google sign-in;
- health;
- reading flights, hotels, car rentals and activities.

The gateway checks the token with the user service and passes the user's id to the other services as `X-User-Id`. A
client-sent `X-User-Id` is removed.

Get a token with the sample user:

```sh
curl -X POST http://localhost:8080/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"alice@example.com","password":"Password123!"}'
TOKEN=<the "token" from the answer>
```

Sample requests:

```sh
# GraphQL: who am I, and my trips
curl -X POST http://localhost:8080/graphql -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"query":"{ me { id name email role } myTrips { id title destination startDate } }"}'

# REST: hotels in Tokyo with 4 stars or more under $200 (public)
curl "http://localhost:8080/api/hotels?city=Tokyo&minStars=4&maxPrice=200"

# pre-trip notes for trip 1, then save those checked notes (the "id" from the answer) as the trip's checklist
curl -X POST http://localhost:8080/api/advice/trip-notes -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" -d '{"trip_id":1}'
curl -X POST http://localhost:8080/api/advice/trip-notes/<id>/checklist -H "Authorization: Bearer $TOKEN"
```

| Resource (REST through the gateway) | Path | Filters |
|---|---|---|
| Accounts | `/api/auth/register`, `/api/auth/login`, `/api/auth/google`, `/api/users/me` (+ `/basic-info`, `/language-settings`, `/travel-preferences`) | |
| Trips and itineraries | `/api/trips`, `/api/trips/{id}/itineraries/{day}/items` | `search` (in the title), `status` (`upcoming` or `past`) |
| Trip flights | `/api/trips/{id}/flights` (`POST { flightId }`), or `flightId` when creating a trip | |
| Sharing, expenses, checklist | `/api/trips/{id}/members`, `/api/trips/{id}/expenses`, `/api/trips/{id}/balances`, `/api/trips/{id}/checklist` | `category` (expenses) |
| Places (sample catalog) | `/api/places` | `city`, `category` |
| Places (Google) | `/api/places/nearby`, `/api/places/locate` | `lat`, `lng`, `radius`, `category` |
| Flights | `/api/flights` | `origin`, `destination`, `departDate`, `maxPrice`, `source` (`catalog` or `serpapi`) |
| Hotels | `/api/hotels` | `city`, `country`, `minStars`, `maxPrice`, `available` |
| Car rentals | `/api/car-rentals` | `city`, `carType`, `minSeats`, `maxPrice`, `available` |
| Activities | `/api/activities` | `city`, `category`, `maxPrice`, `q` |
| Advice (your own only) | `/api/advice`, `/api/advice/trip-notes` | `tripId`, `topic` |

Flights, hotels, car rentals, activities and advice support `GET`, `POST`, and `GET/PUT/PATCH/DELETE /{id}`, plus
`sort`, `order`, `limit` and `offset`. Errors look like `{ "error": { "code", "message", "details" } }`. In GraphQL,
the code is in `extensions.code`.

## 6. AI feature

The LLM service wraps Groq (`openai/gpt-oss-20b`) behind its own endpoints. The frontend never calls Groq. Its two
compositions, its tools, the output schemas and its safety and cost measures are described in
[`docs/ai-compositions.md`](docs/ai-compositions.md). Sequence diagrams are in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#4-the-two-ai-chains).

- **Pre-trip notes (fixed chain).** Open a trip → **Before you go** → **Get notes**. The code reads your profile
  (User service) and the trip (Trip service) and checks the plan. It then asks the model once, with no tools, for JSON
  notes, and validates them with zod and against the trip. **Save to checklist** asks you to confirm, then the
  LLM service hands those validated notes to the Trip service as the trip's checklist.
- **AI assistant (tool calling).** Use the chat button on any page. The model may call `search_flights` (Flight
  service) and `add_flight_to_trip`. The second tool only *proposes*: the chat shows **Confirm and add** / **Cancel**,
  and nothing changes until you confirm. At most 2 searches and 1 proposal per question.
- **Mock mode** (`AI_MOCK=true`, or no `GROQ_API_KEY`). Realistic canned answers, with real flight searches; the notes
  come from rules.

### Demonstrating a failure

Give the LLM service a key that Groq rejects, with mock mode off. In PowerShell, from the project folder:

```powershell
$env:GROQ_API_KEY = "invalid-key-for-demo"; $env:AI_MOCK = "false"; docker compose up -d llm-service
```

Then, in the app:

1. **Before you go → Get notes** still works, by falling back to rules. The card says "Basic notes from your trip
   details (the AI is not available right now)". The log shows
   `[notes] attempt 1: model call failed: 401 ... Invalid API Key` and `model + validation -> fallback`.
2. **The assistant** answers with an error ("The language model did not give an answer. Try again ...") and a
   **Try again** button. The REST answer is `502 LLM_UNAVAILABLE`.
3. **The Dashboard** counts both: one `fallback` (trip notes) and one `failed` (assistant), with the model calls under
   "failed" (reason `other`; `rate_limited` and `timeout` are counted separately).

Watch the log with `docker compose logs -f llm-service`. Put the real key back:

```powershell
Remove-Item Env:GROQ_API_KEY, Env:AI_MOCK; docker compose up -d llm-service
```

## 7. Testing and troubleshooting

```sh
npm test         # from the root: the unit tests of every service (no database or Docker needed)

# The Postman collection: 80 requests against the running system (the Google cases pass with or without a key)
npx newman run tests/Travel-Assistant.postman_collection.json -e tests/local.postman_environment.json
```

The unit tests by service: gateway 60, LLM 58, trip 37, user 13, flight 11 (the SerpApi client). The hotel,
car-rental and activity services have no unit tests of their own; the Postman collection tests their endpoints
(4 requests).

| Problem | Fix |
|---|---|
| http://localhost:5173 shows an older version, or Compose's frontend has no port | the local Kubernetes deployment is holding ports 5173 and 8080. Use one at a time: `kubectl delete service frontend gateway -n travel-assistant` (keeps its data), or `docker compose stop` before using Kubernetes |
| `GET /api/health` is 503 "degraded" | one service is down or still starting; the answer names it. Check `docker compose ps` and `docker compose logs <service>` |
| The AI says "stub", or the notes say "Basic notes" | mock mode: `GROQ_API_KEY` is empty, `AI_MOCK=true`, or the model failed (see the llm-service log) |
| "Sign in with Google" is missing or refused | set `GOOGLE_CLIENT_ID`, add `http://localhost:5173` as an authorised origin, and rebuild the frontend. It is off on GKE, which serves plain http on an IP |
| The map in Add place is missing | set `GOOGLE_PLACES_API_KEY` (or `GOOGLE_MAPS_API_KEY`) and run `docker compose up --build -d trip-service frontend` |
| Old data, or an error after upgrading from an older checkout | `docker compose down -v`, then `docker compose up --build -d` (back to the sample data) |
| A Kubernetes Pod runs old code after a rebuild | build with a new tag and change the tag in the manifests (`IfNotPresent`) |
| GKE Pods are `Pending` or `ImagePullBackOff` | see Troubleshooting in [`deploy/deploy.txt`](deploy/deploy.txt) |

## Layout

```
package.json    npm workspaces: one npm install for every service and the frontend
frontend/       React app (Vite); its Dockerfile serves it with nginx on port 5173
backend/        gateway, user-service, trip-service, flight/hotel/car-rental/activity-service, llm-service
                (each with its own package.json, Dockerfile, .dockerignore, openapi.yaml and README or docs)
docker-compose.yml, docker-compose.dev.yml, .env.example
data/           SQL exports of the seven databases
tests/          Postman collection and environment
deploy/         k8s/local and k8s/cloud manifests, build and Secret scripts, deploy.txt (GKE), DEPLOY.md
docs/           ARCHITECTURE.md (diagrams, data model), ai-compositions.md, graphql/example-queries.md
```

The guide suggests `code/backend` and `code/frontend`. Here the repository root plays the role of `code/`, with
`backend/` and `frontend/` directly under it. The OpenAPI files and `schema.graphql` stay next to the code that serves
them; the table in section 5 links to each one.

## Credits

- Built with Express, GraphQL Yoga, DataLoader, PostgreSQL (`pg`), Redis, zod, the Groq SDK, React, React Router,
  Vite and `@vis.gl/react-google-maps`.
- The GraphQL Yoga setup and Google Identity Services sign-in follow the course's tutorial 7, adapted to this project.
- External APIs: Groq, SerpApi (Google Flights), Google Places API (New) and Maps JavaScript API, and Google Identity.
- AI tools helped with development. The AI Use Statement is in the final report.
