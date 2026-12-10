-- Runs on every start, after schema.sql. Each statement is safe to repeat, so a database created by
-- an older version gets the new columns without losing data.

-- Google Places: a place picked on the map is saved with its Google place ID, address and location.
ALTER TABLE places
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS lat     DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS lng     DOUBLE PRECISION;

-- Shared expenses. Members are the people on the trip, by name (they do not need an account).
-- An expense is paid by one member and split into shares between members; the shares add up to the amount.
-- Deleting a trip removes its members, expenses and shares. A member who paid or owes something
-- cannot be deleted, so balances never point at a missing person. Those two foreign keys are checked
-- at commit (DEFERRABLE INITIALLY DEFERRED): deleting a trip cascades to its members and to its expenses
-- one after the other, and an immediate check would fail on shares that are about to be deleted too.
CREATE TABLE IF NOT EXISTS trip_members (
  id         SERIAL PRIMARY KEY,
  trip_id    INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS trip_members_trip_name_key ON trip_members (trip_id, lower(name));

CREATE TABLE IF NOT EXISTS expenses (
  id         SERIAL PRIMARY KEY,
  trip_id    INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  paid_by    INTEGER NOT NULL REFERENCES trip_members(id) DEFERRABLE INITIALLY DEFERRED,
  title      TEXT NOT NULL,
  amount     NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency   TEXT NOT NULL DEFAULT 'USD',
  category   TEXT NOT NULL DEFAULT 'other',
  spent_on   DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS expenses_trip_id_idx ON expenses (trip_id);

CREATE TABLE IF NOT EXISTS expense_shares (
  expense_id INTEGER NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id  INTEGER NOT NULL REFERENCES trip_members(id) DEFERRABLE INITIALLY DEFERRED,
  amount     NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (expense_id, member_id)
);

-- Databases created before the keys were deferrable.
ALTER TABLE expenses ALTER CONSTRAINT expenses_paid_by_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE expense_shares ALTER CONSTRAINT expense_shares_member_id_fkey DEFERRABLE INITIALLY DEFERRED;

-- Sharing a trip: a member can be linked to an account (user_id from user_db; not a foreign key, like
-- trips.owner_id). That person can then open the trip and manage its expenses; only the owner changes the
-- trip itself. email is the account's email when it was linked, shown to the owner.
ALTER TABLE trip_members ADD COLUMN IF NOT EXISTS user_id INTEGER;
ALTER TABLE trip_members ADD COLUMN IF NOT EXISTS email TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS trip_members_trip_user_key ON trip_members (trip_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS trip_members_user_id_idx ON trip_members (user_id) WHERE user_id IS NOT NULL;

-- Pre-trip checklist: notes the traveler chose to keep. The LLM service's pre-trip notes chain hands its
-- validated notes over (POST /trips/:id/checklist) after the traveler confirms. A title is kept once per
-- trip, so saving the notes again adds only the new ones. day_number is the trip day a note is about.
CREATE TABLE IF NOT EXISTS trip_checklist_items (
  id         SERIAL PRIMARY KEY,
  trip_id    INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  category   TEXT NOT NULL,
  priority   TEXT NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
  title      TEXT NOT NULL,
  detail     TEXT NOT NULL,
  day_number INTEGER CHECK (day_number >= 1),
  done       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS trip_checklist_items_trip_title_key ON trip_checklist_items (trip_id, lower(title));
