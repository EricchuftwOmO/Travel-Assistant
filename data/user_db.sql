--
-- PostgreSQL database dump
--

\restrict zLNmez8PmTe45pA2xWvhr0lcm4d9cRsabWXp69ZVt8gdZE72fcQsYkacCrHaOX1

-- Dumped from database version 16.15 (Debian 16.15-1.pgdg13+2)
-- Dumped by pg_dump version 16.15 (Debian 16.15-1.pgdg13+2)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

ALTER TABLE IF EXISTS ONLY public.travel_preferences DROP CONSTRAINT IF EXISTS travel_preferences_user_id_fkey;
ALTER TABLE IF EXISTS ONLY public.users DROP CONSTRAINT IF EXISTS users_pkey;
ALTER TABLE IF EXISTS ONLY public.users DROP CONSTRAINT IF EXISTS users_google_sub_key;
ALTER TABLE IF EXISTS ONLY public.users DROP CONSTRAINT IF EXISTS users_email_key;
ALTER TABLE IF EXISTS ONLY public.travel_preferences DROP CONSTRAINT IF EXISTS travel_preferences_pkey;
ALTER TABLE IF EXISTS public.users ALTER COLUMN id DROP DEFAULT;
DROP SEQUENCE IF EXISTS public.users_id_seq;
DROP TABLE IF EXISTS public.users;
DROP TABLE IF EXISTS public.travel_preferences;
SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: travel_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.travel_preferences (
    user_id integer NOT NULL,
    budget_level text,
    travel_styles text[] DEFAULT '{}'::text[] NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT travel_preferences_budget_level_check CHECK ((budget_level = ANY (ARRAY['BUDGET'::text, 'MODERATE'::text, 'LUXURY'::text])))
);


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    first_name text NOT NULL,
    last_name text DEFAULT ''::text NOT NULL,
    email text NOT NULL,
    password_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    gender text,
    date_of_birth date,
    phone text,
    country text,
    language text DEFAULT 'en'::text NOT NULL,
    timezone text DEFAULT 'America/Los_Angeles'::text NOT NULL,
    google_sub text,
    role text DEFAULT 'user'::text NOT NULL,
    CONSTRAINT users_gender_check CHECK ((gender = ANY (ARRAY['MALE'::text, 'FEMALE'::text, 'NON_BINARY'::text, 'OTHER'::text, 'PREFER_NOT_TO_SAY'::text]))),
    CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['user'::text, 'admin'::text])))
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Data for Name: travel_preferences; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.travel_preferences (user_id, budget_level, travel_styles, updated_at) VALUES (1, 'MODERATE', '{FOOD,CULTURE}', '2026-12-10 20:09:03.512528+00');
INSERT INTO public.travel_preferences (user_id, budget_level, travel_styles, updated_at) VALUES (2, 'LUXURY', '{RELAXATION}', '2026-12-10 20:09:03.512528+00');


--
-- Data for Name: users; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.users (id, first_name, last_name, email, password_hash, created_at, gender, date_of_birth, phone, country, language, timezone, google_sub, role) VALUES (2, 'Bob', 'Tanaka', 'bob@example.com', '$2b$10$oeX2uQ5Jre4KLF6wl9hEFeIl9Bq21T93ujHQcqYACRmnHLJz7ZsMe', '2026-12-10 20:09:03.512528+00', 'MALE', '1995-09-30', '+81 3-5555-0199', 'Japan', 'ja', 'Asia/Tokyo', NULL, 'user');
INSERT INTO public.users (id, first_name, last_name, email, password_hash, created_at, gender, date_of_birth, phone, country, language, timezone, google_sub, role) VALUES (3, 'Carol', 'Lopez', 'carol@example.com', '$2b$10$oeX2uQ5Jre4KLF6wl9hEFeIl9Bq21T93ujHQcqYACRmnHLJz7ZsMe', '2026-12-10 20:09:03.512528+00', NULL, NULL, NULL, 'Mexico', 'es', 'America/Mexico_City', NULL, 'user');
INSERT INTO public.users (id, first_name, last_name, email, password_hash, created_at, gender, date_of_birth, phone, country, language, timezone, google_sub, role) VALUES (4, 'David', 'Kim', 'david@example.com', '$2b$10$oeX2uQ5Jre4KLF6wl9hEFeIl9Bq21T93ujHQcqYACRmnHLJz7ZsMe', '2026-12-10 20:09:03.512528+00', NULL, NULL, NULL, 'Canada', 'en', 'America/Vancouver', NULL, 'user');
INSERT INTO public.users (id, first_name, last_name, email, password_hash, created_at, gender, date_of_birth, phone, country, language, timezone, google_sub, role) VALUES (5, 'Emma', 'Wilson', 'emma@example.com', '$2b$10$oeX2uQ5Jre4KLF6wl9hEFeIl9Bq21T93ujHQcqYACRmnHLJz7ZsMe', '2026-12-10 20:09:03.512528+00', NULL, NULL, NULL, 'United States', 'en', 'America/New_York', NULL, 'user');
INSERT INTO public.users (id, first_name, last_name, email, password_hash, created_at, gender, date_of_birth, phone, country, language, timezone, google_sub, role) VALUES (1, 'Alice', 'Chen', 'alice@example.com', '$2b$10$oeX2uQ5Jre4KLF6wl9hEFeIl9Bq21T93ujHQcqYACRmnHLJz7ZsMe', '2026-12-10 20:09:03.512528+00', 'FEMALE', '1998-04-12', '+1 (206) 555-0142', 'United States', 'en', 'America/Los_Angeles', NULL, 'admin');


--
-- Name: users_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.users_id_seq', 5, true);


--
-- Name: travel_preferences travel_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.travel_preferences
    ADD CONSTRAINT travel_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_google_sub_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_google_sub_key UNIQUE (google_sub);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: travel_preferences travel_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.travel_preferences
    ADD CONSTRAINT travel_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict zLNmez8PmTe45pA2xWvhr0lcm4d9cRsabWXp69ZVt8gdZE72fcQsYkacCrHaOX1

