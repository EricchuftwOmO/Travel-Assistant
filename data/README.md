# Sample data

Each service owns one PostgreSQL database. These files are `pg_dump` exports of the sample data that each
service also loads by itself on first start.

| File | Service | Contents |
|---|---|---|
| `user_db.sql` | User | 5 accounts (`alice@example.com` ... `emma@example.com`, password `Password123!`; Alice is the admin), travel preferences |
| `trip_db.sql` | Trip | 15 trips, 22 places, 116 itinerary days (one per date), 14 planned places; empty tables for trip flights, members, expenses and the checklist |
| `flight_db.sql` | Flight | 6 flights, prices $119 to $912 |
| `hotel_db.sql` | Hotel | 6 hotels in Tokyo, Seattle, Taipei; one unavailable |
| `car_rental_db.sql` | Car Rental | 6 cars; one unavailable |
| `activity_db.sql` | Activity | 8 activities; two free |
| `llm_db.sql` | LLM | 2 advice records (Alice's); an empty `trip_notes` table for the pre-trip notes chain |

The exports were made from a fresh start of the current services (`pg_dump --clean --if-exists --no-owner
--no-privileges --column-inserts`), so they match the tables the services create.

Useful edge cases: `city=Atlantis` returns `count: 0` and `carType=boat` returns 400.

## Load by hand

Normally not needed. To put the sample data back into the running database (each export drops its own tables
first, so this also resets a database in use):

```sh
docker compose up -d postgres
sh data/load-all.sh
docker compose restart    # so no cached read from before is served
```

Reset to the sample data: `docker compose down -v`, then `docker compose up --build`.
