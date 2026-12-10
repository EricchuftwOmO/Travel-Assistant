#!/bin/sh
# Loads the seven exported databases into the PostgreSQL container started by docker compose.
# Not needed for normal use: each service creates its tables and loads its sample rows on first start.
# Use this to put the sample data back by hand:   docker compose up -d postgres && sh data/load-all.sh
# Each export drops its own tables first (pg_dump --clean --if-exists), so this also resets a database in use.
# Restart the services afterwards (docker compose restart) so cached reads are not served.
set -e
cd "$(dirname "$0")/.."
for db in user_db trip_db flight_db hotel_db car_rental_db activity_db llm_db; do
  docker compose exec -T postgres psql -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 \
    || docker compose exec -T postgres psql -U postgres -c "CREATE DATABASE $db"
  docker compose exec -T postgres psql -U postgres -d "$db" -v ON_ERROR_STOP=1 < "data/$db.sql" > /dev/null
  echo "loaded $db"
done
