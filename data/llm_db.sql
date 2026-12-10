--
-- PostgreSQL database dump
--

\restrict gfDMkYgxQWikeMDlknNPN3HNLeKIJzqENLufTAoyHJcWWlm7ef2mdt19L2fcVCa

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

ALTER TABLE IF EXISTS ONLY public.trip_notes DROP CONSTRAINT IF EXISTS trip_notes_pkey;
ALTER TABLE IF EXISTS ONLY public.advice DROP CONSTRAINT IF EXISTS advice_pkey;
ALTER TABLE IF EXISTS public.trip_notes ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.advice ALTER COLUMN id DROP DEFAULT;
DROP SEQUENCE IF EXISTS public.trip_notes_id_seq;
DROP TABLE IF EXISTS public.trip_notes;
DROP SEQUENCE IF EXISTS public.advice_id_seq;
DROP TABLE IF EXISTS public.advice;
SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: advice; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.advice (
    id integer NOT NULL,
    user_id text NOT NULL,
    trip_id integer,
    topic text DEFAULT 'general'::text,
    prompt text NOT NULL,
    content text,
    model text,
    source text,
    tool_steps text,
    flights text,
    pending_action text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: advice_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.advice_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: advice_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.advice_id_seq OWNED BY public.advice.id;


--
-- Name: trip_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trip_notes (
    id integer NOT NULL,
    user_id integer NOT NULL,
    trip_id integer NOT NULL,
    notes jsonb NOT NULL,
    source text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    saved_at timestamp with time zone
);


--
-- Name: trip_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trip_notes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trip_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trip_notes_id_seq OWNED BY public.trip_notes.id;


--
-- Name: advice id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advice ALTER COLUMN id SET DEFAULT nextval('public.advice_id_seq'::regclass);


--
-- Name: trip_notes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_notes ALTER COLUMN id SET DEFAULT nextval('public.trip_notes_id_seq'::regclass);


--
-- Data for Name: advice; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.advice (id, user_id, trip_id, topic, prompt, content, model, source, tool_steps, flights, pending_action, created_at) VALUES (1, '1', 1, 'packing', 'What should I pack for Tokyo in December?', 'Pack layers: days are cool and dry, nights near freezing. Bring a warm coat, comfortable walking shoes, and a Suica or Pasmo card for trains.', 'sample', 'user', NULL, NULL, NULL, '2026-12-10 20:09:03.282016+00');
INSERT INTO public.advice (id, user_id, trip_id, topic, prompt, content, model, source, tool_steps, flights, pending_action, created_at) VALUES (2, '1', 2, 'food', 'Where should I eat on a Seattle weekend?', 'Start with Pike Place Market for breakfast, try Seattle-style teriyaki for lunch, and book a seafood dinner on the waterfront.', 'sample', 'user', NULL, NULL, NULL, '2026-12-10 20:09:03.285629+00');


--
-- Data for Name: trip_notes; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Name: advice_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.advice_id_seq', 2, true);


--
-- Name: trip_notes_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.trip_notes_id_seq', 1, false);


--
-- Name: advice advice_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.advice
    ADD CONSTRAINT advice_pkey PRIMARY KEY (id);


--
-- Name: trip_notes trip_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_notes
    ADD CONSTRAINT trip_notes_pkey PRIMARY KEY (id);


--
-- PostgreSQL database dump complete
--

\unrestrict gfDMkYgxQWikeMDlknNPN3HNLeKIJzqENLufTAoyHJcWWlm7ef2mdt19L2fcVCa

