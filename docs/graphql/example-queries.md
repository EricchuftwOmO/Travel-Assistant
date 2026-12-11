# GraphQL: example queries and mutations

The GraphQL API is served by the API gateway at `POST /graphql` (also `/api/graphql`). Open
http://localhost:8080/graphql in a browser for GraphiQL. The schema with descriptions on every type and field is
[`backend/gateway/src/graphql/schema.graphql`](../../backend/gateway/src/graphql/schema.graphql).

**Authentication:** most fields need a login. Get a token with the `login` mutation (or `POST /api/auth/login`)
and send it as `Authorization: Bearer <token>`. The catalog queries (`flights`, `hotels`, `carRentals`,
`activities`) are public.

Every response below is a **real response** from the running system (Kubernetes, images 1.1, seeded sample data,
signed in as `alice@example.com`). Long lists are shortened, as noted under each one. The rows the mutations
created were deleted afterwards.

## 1. A public query with arguments: the cheapest flights from Seattle

Filtering, sorting and paging are arguments; the gateway turns them into the Flight Service's REST query string.

```graphql
query CheapFlights($from: String!, $max: Float) {
  flights(origin: $from, maxPrice: $max, sort: price, limit: 3) {
    id airline flightNumber origin destination departAt price currency
  }
}
```

Variables:
```json
{
  "from": "SEA",
  "max": 900
}
```

Response:
```json
{
  "data": {
    "flights": [
      {
        "id": "4",
        "airline": "EVA Air",
        "flightNumber": "BR 17",
        "origin": "SEA",
        "destination": "TPE",
        "departAt": "2027-02-01T01:30:00.000Z",
        "price": 698,
        "currency": "USD"
      },
      {
        "id": "3",
        "airline": "Delta",
        "flightNumber": "DL 167",
        "origin": "SEA",
        "destination": "ICN",
        "departAt": "2026-12-02T12:00:00.000Z",
        "price": 780.25,
        "currency": "USD"
      },
      {
        "id": "1",
        "airline": "Alaska Airlines",
        "flightNumber": "AS 21",
        "origin": "SEA",
        "destination": "HND",
        "departAt": "2026-12-01T10:15:00.000Z",
        "price": 845.5,
        "currency": "USD"
      }
    ]
  }
}
```

## 2. One request, five services: the trip page

`trip` comes from the Trip Service (the monolith). Its `flights` and `itineraries` are read through DataLoader
(one batch call to the Trip Service each), and `hotels`, `activities` and `carRentals` come from the Hotel,
Activity and Car Rental services, filtered by the trip's destination city. The browser makes this one request instead
of about six REST calls (trip, flights, days, each day's places, hotels, activities, cars).

```graphql
query TripPage($id: ID!) {
  trip(id: $id) {
    title destination startDate endDate role
    flights { airline flightNumber origin destination price }
    itineraries { dayNumber date items { position place { name category } } }
    hotels(minStars: 4, limit: 2) { name stars pricePerNight }
    activities(limit: 2) { name category price }
    carRentals(limit: 2) { company model pricePerDay }
  }
}
```

Variables:
```json
{
  "id": "1"
}
```

Response:
```json
{
  "data": {
    "trip": {
      "title": "Japan Trip",
      "destination": "Tokyo",
      "startDate": "2027-01-28",
      "endDate": "2027-02-03",
      "role": "owner",
      "flights": [],
      "itineraries": [
        {
          "dayNumber": 1,
          "date": "2027-01-28",
          "items": [
            {
              "position": 1,
              "place": {
                "name": "Senso-ji Temple",
                "category": "attraction"
              }
            },
            {
              "position": 2,
              "place": {
                "name": "Tokyo Skytree",
                "category": "attraction"
              }
            }
          ]
        },
        {
          "dayNumber": 2,
          "date": "2027-01-29",
          "items": [
            {
              "position": 1,
              "place": {
                "name": "Meiji Jingu",
                "category": "attraction"
              }
            },
            {
              "position": 2,
              "place": {
                "name": "Shibuya Crossing",
                "category": "attraction"
              }
            },
            {
              "position": 3,
              "place": {
                "name": "teamLab Planets",
                "category": "museum"
              }
            }
          ]
        },
        {
          "dayNumber": 3,
          "date": "2027-01-30",
          "items": [
            {
              "position": 1,
              "place": {
                "name": "Tsukiji Outer Market",
                "category": "food"
              }
            }
          ]
        }
      ],
      "hotels": [
        {
          "name": "Hotel Gracery Shinjuku",
          "stars": 4,
          "pricePerNight": 165
        },
        {
          "name": "Tokyo Station Hotel",
          "stars": 5,
          "pricePerNight": 410
        }
      ],
      "activities": [
        {
          "name": "Senso-ji Temple",
          "category": "sightseeing",
          "price": 0
        },
        {
          "name": "Tsukiji Outer Market food walk",
          "category": "food",
          "price": 65
        }
      ],
      "carRentals": [
        {
          "company": "Toyota Rent a Car",
          "model": "Toyota Yaris",
          "pricePerDay": 61
        },
        {
          "company": "Nippon Rent-A-Car",
          "model": "Toyota Alphard",
          "pricePerDay": 148
        }
      ]
    }
  }
}
```

(Shortened: 4 more days, each `{ dayNumber, date, items }`.)

## 3. A mutation with an input type: create a trip

`createTrip` takes a `CreateTripInput`. The Trip Service checks the dates, creates the trip and one itinerary day
per date in a transaction, and the trip belongs to the signed-in user (from the token, never from the input).

```graphql
mutation NewTrip($input: CreateTripInput!) {
  createTrip(input: $input) {
    id title destination startDate endDate role
    itineraries { dayNumber date }
  }
}
```

Variables:
```json
{
  "input": {
    "title": "Docs example trip",
    "destination": "Seattle",
    "startDate": "2027-04-10",
    "endDate": "2027-04-12"
  }
}
```

Response:
```json
{
  "data": {
    "createTrip": {
      "id": "16",
      "title": "Docs example trip",
      "destination": "Seattle",
      "startDate": "2027-04-10",
      "endDate": "2027-04-12",
      "role": "owner",
      "itineraries": [
        {
          "dayNumber": 1,
          "date": "2027-04-10"
        },
        {
          "dayNumber": 2,
          "date": "2027-04-11"
        },
        {
          "dayNumber": 3,
          "date": "2027-04-12"
        }
      ]
    }
  }
}
```

Deleting it again:
```graphql
mutation RemoveTrip($id: ID!) { deleteTrip(id: $id) }
```
Variables:
```json
{
  "id": "16"
}
```
Response:
```json
{
  "data": {
    "deleteTrip": true
  }
}
```

## 4. The AI fixed chain: pre-trip notes, then saving them as a checklist

`tripNotes` runs the LLM Service's fixed chain (User Service → Trip Service → rule checks → the model, no tools →
zod and trip checks). The notes are stored under their `id`; nothing on the trip changes yet. `source` is `llm`
(the model's notes, checked by the code) or `stub` (rules only: mock mode, or the model failed). See
[`../ai-compositions.md`](../ai-compositions.md).

```graphql
query Notes($tripId: ID!) {
  tripNotes(tripId: $tripId) {
    id tripId destination source model generatedAt
    notes { category priority title detail day itemId }
  }
}
```

Variables:
```json
{
  "tripId": "1"
}
```

Response:
```json
{
  "data": {
    "tripNotes": {
      "id": "1",
      "tripId": "1",
      "destination": "Tokyo",
      "source": "llm",
      "model": "openai/gpt-oss-20b",
      "generatedAt": "2026-12-10T20:38:26.134Z",
      "notes": [
        {
          "category": "culture",
          "priority": "high",
          "title": "Japanese Etiquette Basics",
          "detail": "Bowing is common; remove shoes in homes and many restaurants. Avoid speaking loudly and do not tip, as service is included in the price.",
          "day": null,
          "itemId": null
        },
        {
          "category": "weather",
          "priority": "high",
          "title": "Winter Weather in Tokyo",
          "detail": "January‑February temperatures range from 0°C to 10°C. Expect cold mornings and evenings, occasional light snow or sleet. Dress in layers and bring a warm coat.",
          "day": null,
          "itemId": null
        },
        {
          "category": "electricity",
          "priority": "high",
          "title": "Plug & Voltage Info",
          "detail": "Japan uses 100 V, 50 Hz. Plugs are Type A and B. Bring a universal adapter and check your devices for voltage compatibility.",
          "day": null,
          "itemId": null
        }
      ]
    }
  }
}
```

(Shortened: 8 more notes. This call took about 1.7 s, most of it the model.)

After the user confirms **Save to checklist** in the app, `saveTripNotesToChecklist` runs the chain's last
step: the LLM Service sends the notes it stored (only the caller's) to the Trip Service, which keeps them as the trip's
checklist. Titles the checklist already has are skipped, so saving twice adds nothing.

```graphql
mutation SaveNotes($notesId: ID!) {
  saveTripNotesToChecklist(notesId: $notesId) {
    added skipped
    items { id category priority title done day }
  }
}
```

Variables:
```json
{
  "notesId": "1"
}
```

Response:
```json
{
  "data": {
    "saveTripNotesToChecklist": {
      "added": 11,
      "skipped": 0,
      "items": [
        {
          "id": "1",
          "category": "culture",
          "priority": "high",
          "title": "Japanese Etiquette Basics",
          "done": false,
          "day": null
        },
        {
          "id": "2",
          "category": "weather",
          "priority": "high",
          "title": "Winter Weather in Tokyo",
          "done": false,
          "day": null
        },
        {
          "id": "3",
          "category": "electricity",
          "priority": "high",
          "title": "Plug & Voltage Info",
          "done": false,
          "day": null
        }
      ]
    }
  }
}
```

(Shortened: 8 more items.)

## 5. Errors: no login, and a query that is too large

Errors carry a code in `extensions.code`. A mutation without a token:

```graphql
mutation { deleteTrip(id: 1) }
```
Response:
```json
{
  "errors": [
    {
      "message": "A valid bearer token is required",
      "locations": [
        {
          "line": 1,
          "column": 12
        }
      ],
      "path": [
        "deleteTrip"
      ],
      "extensions": {
        "code": "UNAUTHENTICATED",
        "status": 401
      }
    }
  ],
  "data": null
}
```

A query with more than 300 fields (here 151 aliases of `myTrips { id }`) is refused with HTTP 400 before any
service is called. A query deeper than 6 levels gets `QUERY_TOO_DEEP` the same way (`src/graphql/queryLimits.js`).

Response (HTTP 400):
```json
{
  "errors": [
    {
      "message": "The query asks for 302 fields; the limit is 300",
      "locations": [
        {
          "line": 1,
          "column": 1
        }
      ],
      "extensions": {
        "code": "QUERY_TOO_LARGE",
        "fields": 302,
        "maxFields": 300
      }
    }
  ]
}
```

Other codes: `NOT_FOUND`, `BAD_USER_INPUT` (with the field problems in `extensions.details`), `CONFLICT`,
`FORBIDDEN` (for example `metrics` for a non-admin), and `UPSTREAM_UNAVAILABLE` or `UPSTREAM_TIMEOUT` when a service
is down. Those fail only their own field; the other fields still return data.

## Try it with curl

```sh
TOKEN=$(curl -s -X POST http://localhost:8080/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"alice@example.com","password":"Password123!"}' | sed 's/.*"token":"\([^"]*\)".*/\1/')
curl -s -X POST http://localhost:8080/graphql -H "Content-Type: application/json" -H "Authorization: Bearer $TOKEN" \
  -d '{"query":"{ myTrips { id title destination startDate } }"}'
```
