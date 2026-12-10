# Deployment

Everything runs in containers, with Docker Compose or Kubernetes (see the end). Each service has its own `Dockerfile` and `.dockerignore` under `backend/`
(`deploy/Dockerfile` is a copy of one for reference). `docker-compose.yml` starts the whole system.

## Build and run

Run from the project root.

```sh
cp .env.example .env            # optional; set GROQ_API_KEY for the real model
docker compose up --build -d    # gateway, 7 services, the web app, PostgreSQL, Redis
docker compose ps               # every service should say "healthy"
curl http://localhost:8080/health
curl "http://localhost:8080/api/flights?origin=SEA&sort=price"

docker compose logs -f gateway  # logs of one service
docker compose down             # stop (data kept in the pgdata volume)
docker compose down -v          # stop and delete data (back to sample data)
```

## Ports

| Service | Port | Reachable from |
|---|---|---|
| gateway | 8080 | everywhere (the API: GraphQL and REST) |
| frontend | 5173 (nginx on 80 inside) | everywhere (the web app) |
| user / trip / flight / hotel / car-rental / activity / llm | 3009 / 3001 / 3004 / 3005 / 3006 / 3007 / 3008 | inside the Docker network only (private). `docker-compose.dev.yml` opens them on `127.0.0.1` for Swagger UI in development |
| postgres, redis | 5432, 6379 | inside the Docker network |

## Configuration

No secret is stored in an image, `docker-compose.yml` or git. Real values go in `.env` (git-ignored).

| Variable | Used by | Default | Purpose |
|---|---|---|---|
| `PORT` | every service | 8080 gateway, 3009 user, 3001 trip, 3004 to 3008 the others | listen port |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` | flight, hotel, car-rental, activity, llm | `postgres`, 5432, `postgres`, `postgres` | PostgreSQL connection |
| `DB_NAME` | same five | `flight_db`, `hotel_db`, `car_rental_db`, `activity_db`, `llm_db` | each service's database (created on first start) |
| `DATABASE_URL` | user-service, trip-service | `postgres://postgres:postgres@postgres:5432/user_db` (`trip_db`) | connection (the database is created on first start) |
| `JWT_SECRET` | user-service | development default | signs and checks login tokens; no other service has it. **Set a long random value** |
| `GOOGLE_CLIENT_ID` | user-service (and the frontend build as `VITE_GOOGLE_CLIENT_ID`) | empty | OAuth web client ID for Sign in with Google; empty = off |
| `REDIS_URL` | flight, hotel, car-rental, activity | `redis://redis:6379` | GET cache; empty = no cache |
| `CACHE_TTL_SECONDS` | same | 60 | cache lifetime |
| `GROQ_API_KEY` | llm-service | empty | model key; empty = mock mode |
| `AI_MOCK` | llm-service | `false` | `true` = mock mode even with a key: realistic sample answers (`source: "stub"`), notes from rules, no model call |
| `LLM_MODEL` | llm-service | `openai/gpt-oss-20b` | Groq model |
| `SERPAPI_API_KEY` | flight-service | empty | live Google Flights prices (serpapi.com); empty = the stored catalog only |
| `GOOGLE_PLACES_API_KEY` | trip-service (and the frontend map if no Maps key is set) | empty | Places API (New) for Add place; empty = the sample place list |
| `GOOGLE_MAPS_API_KEY`, `GOOGLE_MAP_ID` | frontend build (`VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAP_ID`) | empty | the map in Add place; rebuild the frontend after changing them |
| `FLIGHT_SERVICE_URL`, `USER_SERVICE_URL`, `TRIP_SERVICE_URL` | llm-service | Compose names | flight service for the assistant's flight search; user and trip services for pre-trip notes |
| `*_SERVICE_URL`, `CORS_ORIGINS`, `UPSTREAM_TIMEOUT_MS`, `LLM_TIMEOUT_MS` | gateway | see `backend/gateway/.env.example` | routing, CORS, timeouts |

## Kubernetes

The same system runs on Kubernetes from the manifests in `deploy/k8s/`:

- `deploy/k8s/local`: Docker Desktop Kubernetes (or minikube/kind). Steps in the README, "Run on Kubernetes".
- `deploy/k8s/cloud`: GKE Autopilot on Google Cloud. Steps, URL and clean-up in [`deploy.txt`](deploy.txt).
- `deploy/k8s/build-images.*` builds the 9 images; `deploy/k8s/create-secrets.*` creates the Secrets
  `app-secrets` and `db-credentials` from `.env`, so no key or password is in a manifest, an image or Git.

Only the frontend (and, locally, the gateway on port 8080) is reachable from outside the cluster. Every other
service is a `ClusterIP` Service, reached by name, and the trip service must stay internal because it trusts the
`X-User-Id` header the gateway sends.
