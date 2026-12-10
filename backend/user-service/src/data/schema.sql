-- The user service owns accounts and profiles. Other services store a user's id, never their profile.
-- This file runs on every start and is safe to repeat: it creates what is missing and upgrades an
-- older users table (one "name" column) to first_name / last_name.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Basic Information and Language & Timezone tabs (all optional except language and timezone)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS first_name    TEXT,
  ADD COLUMN IF NOT EXISTS last_name     TEXT,
  ADD COLUMN IF NOT EXISTS gender        TEXT
    CHECK (gender IN ('MALE', 'FEMALE', 'NON_BINARY', 'OTHER', 'PREFER_NOT_TO_SAY')),
  ADD COLUMN IF NOT EXISTS date_of_birth DATE,
  ADD COLUMN IF NOT EXISTS phone         TEXT,
  ADD COLUMN IF NOT EXISTS country       TEXT,
  ADD COLUMN IF NOT EXISTS language      TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS timezone      TEXT NOT NULL DEFAULT 'America/Los_Angeles';

-- Sign in with Google: accounts that only use Google have no password, and keep Google's stable id.
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT UNIQUE;

-- Upgrade: split the old single "name" column ("Alice Chen" -> "Alice" + "Chen"), then drop it.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'name') THEN
    UPDATE users SET
      first_name = CASE WHEN name ~ '\s' THEN regexp_replace(btrim(name), '\s+\S+$', '') ELSE btrim(name) END,
      last_name  = CASE WHEN name ~ '\s' THEN substring(btrim(name) FROM '\S+$') ELSE '' END
    WHERE first_name IS NULL;
    ALTER TABLE users DROP COLUMN name;
  END IF;
END $$;

ALTER TABLE users ALTER COLUMN first_name SET NOT NULL;
UPDATE users SET last_name = '' WHERE last_name IS NULL;
ALTER TABLE users ALTER COLUMN last_name SET NOT NULL, ALTER COLUMN last_name SET DEFAULT '';

-- Roles: "user" for everyone, "admin" for the accounts that may see the system dashboard. Nobody can change
-- their own role through the API; it is set here or in the database. When the column is first added to an older
-- database, the demo admin (Alice, as in seed.sql) gets the role, so existing sample data needs no reset.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'role') THEN
    ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));
    UPDATE users SET role = 'admin' WHERE email = 'alice@example.com';
  END IF;
END $$;

-- Travel Preferences tab. One row per user, created the first time they save preferences.
CREATE TABLE IF NOT EXISTS travel_preferences (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  budget_level  TEXT CHECK (budget_level IN ('BUDGET', 'MODERATE', 'LUXURY')),
  travel_styles TEXT[] NOT NULL DEFAULT '{}',
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
