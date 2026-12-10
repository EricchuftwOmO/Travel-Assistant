--
-- PostgreSQL database dump
--

\restrict azWV93Ec0DS2ItEwDnBUzslX4Egcd9kdkwTqGsBHKzHoc0Ob6FbsetZLujZISQM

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

ALTER TABLE IF EXISTS ONLY public.trip_members DROP CONSTRAINT IF EXISTS trip_members_trip_id_fkey;
ALTER TABLE IF EXISTS ONLY public.trip_flights DROP CONSTRAINT IF EXISTS trip_flights_trip_id_fkey;
ALTER TABLE IF EXISTS ONLY public.trip_checklist_items DROP CONSTRAINT IF EXISTS trip_checklist_items_trip_id_fkey;
ALTER TABLE IF EXISTS ONLY public.itinerary_items DROP CONSTRAINT IF EXISTS itinerary_items_place_id_fkey;
ALTER TABLE IF EXISTS ONLY public.itinerary_items DROP CONSTRAINT IF EXISTS itinerary_items_itinerary_id_fkey;
ALTER TABLE IF EXISTS ONLY public.itineraries DROP CONSTRAINT IF EXISTS itineraries_trip_id_fkey;
ALTER TABLE IF EXISTS ONLY public.expenses DROP CONSTRAINT IF EXISTS expenses_trip_id_fkey;
ALTER TABLE IF EXISTS ONLY public.expenses DROP CONSTRAINT IF EXISTS expenses_paid_by_fkey;
ALTER TABLE IF EXISTS ONLY public.expense_shares DROP CONSTRAINT IF EXISTS expense_shares_member_id_fkey;
ALTER TABLE IF EXISTS ONLY public.expense_shares DROP CONSTRAINT IF EXISTS expense_shares_expense_id_fkey;
DROP INDEX IF EXISTS public.trips_owner_id_idx;
DROP INDEX IF EXISTS public.trip_members_user_id_idx;
DROP INDEX IF EXISTS public.trip_members_trip_user_key;
DROP INDEX IF EXISTS public.trip_members_trip_name_key;
DROP INDEX IF EXISTS public.trip_flights_trip_id_idx;
DROP INDEX IF EXISTS public.trip_checklist_items_trip_title_key;
DROP INDEX IF EXISTS public.expenses_trip_id_idx;
ALTER TABLE IF EXISTS ONLY public.trips DROP CONSTRAINT IF EXISTS trips_pkey;
ALTER TABLE IF EXISTS ONLY public.trip_members DROP CONSTRAINT IF EXISTS trip_members_pkey;
ALTER TABLE IF EXISTS ONLY public.trip_flights DROP CONSTRAINT IF EXISTS trip_flights_trip_flight_key;
ALTER TABLE IF EXISTS ONLY public.trip_flights DROP CONSTRAINT IF EXISTS trip_flights_pkey;
ALTER TABLE IF EXISTS ONLY public.trip_checklist_items DROP CONSTRAINT IF EXISTS trip_checklist_items_pkey;
ALTER TABLE IF EXISTS ONLY public.places DROP CONSTRAINT IF EXISTS places_pkey;
ALTER TABLE IF EXISTS ONLY public.places DROP CONSTRAINT IF EXISTS places_google_place_id_key;
ALTER TABLE IF EXISTS ONLY public.itinerary_items DROP CONSTRAINT IF EXISTS itinerary_items_position_key;
ALTER TABLE IF EXISTS ONLY public.itinerary_items DROP CONSTRAINT IF EXISTS itinerary_items_pkey;
ALTER TABLE IF EXISTS ONLY public.itineraries DROP CONSTRAINT IF EXISTS itineraries_trip_day_key;
ALTER TABLE IF EXISTS ONLY public.itineraries DROP CONSTRAINT IF EXISTS itineraries_pkey;
ALTER TABLE IF EXISTS ONLY public.expenses DROP CONSTRAINT IF EXISTS expenses_pkey;
ALTER TABLE IF EXISTS ONLY public.expense_shares DROP CONSTRAINT IF EXISTS expense_shares_pkey;
ALTER TABLE IF EXISTS public.trips ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.trip_members ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.trip_flights ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.trip_checklist_items ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.places ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.itinerary_items ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.itineraries ALTER COLUMN id DROP DEFAULT;
ALTER TABLE IF EXISTS public.expenses ALTER COLUMN id DROP DEFAULT;
DROP SEQUENCE IF EXISTS public.trips_id_seq;
DROP TABLE IF EXISTS public.trips;
DROP SEQUENCE IF EXISTS public.trip_members_id_seq;
DROP TABLE IF EXISTS public.trip_members;
DROP SEQUENCE IF EXISTS public.trip_flights_id_seq;
DROP TABLE IF EXISTS public.trip_flights;
DROP SEQUENCE IF EXISTS public.trip_checklist_items_id_seq;
DROP TABLE IF EXISTS public.trip_checklist_items;
DROP SEQUENCE IF EXISTS public.places_id_seq;
DROP TABLE IF EXISTS public.places;
DROP SEQUENCE IF EXISTS public.itinerary_items_id_seq;
DROP TABLE IF EXISTS public.itinerary_items;
DROP SEQUENCE IF EXISTS public.itineraries_id_seq;
DROP TABLE IF EXISTS public.itineraries;
DROP SEQUENCE IF EXISTS public.expenses_id_seq;
DROP TABLE IF EXISTS public.expenses;
DROP TABLE IF EXISTS public.expense_shares;
SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: expense_shares; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_shares (
    expense_id integer NOT NULL,
    member_id integer NOT NULL,
    amount numeric(12,2) NOT NULL,
    CONSTRAINT expense_shares_amount_check CHECK ((amount >= (0)::numeric))
);


--
-- Name: expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expenses (
    id integer NOT NULL,
    trip_id integer NOT NULL,
    paid_by integer NOT NULL,
    title text NOT NULL,
    amount numeric(12,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    category text DEFAULT 'other'::text NOT NULL,
    spent_on date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expenses_amount_check CHECK ((amount > (0)::numeric))
);


--
-- Name: expenses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.expenses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: expenses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.expenses_id_seq OWNED BY public.expenses.id;


--
-- Name: itineraries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.itineraries (
    id integer NOT NULL,
    trip_id integer NOT NULL,
    day_number integer NOT NULL,
    date date NOT NULL,
    CONSTRAINT itineraries_day_number_check CHECK ((day_number >= 1))
);


--
-- Name: itineraries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.itineraries_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: itineraries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.itineraries_id_seq OWNED BY public.itineraries.id;


--
-- Name: itinerary_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.itinerary_items (
    id integer NOT NULL,
    itinerary_id integer NOT NULL,
    place_id integer NOT NULL,
    "position" integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT itinerary_items_position_check CHECK (("position" >= 1))
);


--
-- Name: itinerary_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.itinerary_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: itinerary_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.itinerary_items_id_seq OWNED BY public.itinerary_items.id;


--
-- Name: places; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.places (
    id integer NOT NULL,
    google_place_id text,
    name text NOT NULL,
    city text NOT NULL,
    category text NOT NULL,
    address text,
    lat double precision,
    lng double precision
);


--
-- Name: places_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.places_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: places_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.places_id_seq OWNED BY public.places.id;


--
-- Name: trip_checklist_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trip_checklist_items (
    id integer NOT NULL,
    trip_id integer NOT NULL,
    category text NOT NULL,
    priority text NOT NULL,
    title text NOT NULL,
    detail text NOT NULL,
    day_number integer,
    done boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trip_checklist_items_day_number_check CHECK ((day_number >= 1)),
    CONSTRAINT trip_checklist_items_priority_check CHECK ((priority = ANY (ARRAY['high'::text, 'medium'::text, 'low'::text])))
);


--
-- Name: trip_checklist_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trip_checklist_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trip_checklist_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trip_checklist_items_id_seq OWNED BY public.trip_checklist_items.id;


--
-- Name: trip_flights; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trip_flights (
    id integer NOT NULL,
    trip_id integer NOT NULL,
    flight_id integer,
    airline text NOT NULL,
    flight_number text NOT NULL,
    origin text NOT NULL,
    destination text NOT NULL,
    depart_at timestamp with time zone NOT NULL,
    arrive_at timestamp with time zone NOT NULL,
    price numeric(10,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: trip_flights_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trip_flights_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trip_flights_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trip_flights_id_seq OWNED BY public.trip_flights.id;


--
-- Name: trip_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trip_members (
    id integer NOT NULL,
    trip_id integer NOT NULL,
    name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer,
    email text
);


--
-- Name: trip_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trip_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trip_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trip_members_id_seq OWNED BY public.trip_members.id;


--
-- Name: trips; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trips (
    id integer NOT NULL,
    owner_id integer NOT NULL,
    title text NOT NULL,
    destination text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trips_dates_check CHECK ((end_date >= start_date))
);


--
-- Name: trips_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trips_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trips_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trips_id_seq OWNED BY public.trips.id;


--
-- Name: expenses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses ALTER COLUMN id SET DEFAULT nextval('public.expenses_id_seq'::regclass);


--
-- Name: itineraries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itineraries ALTER COLUMN id SET DEFAULT nextval('public.itineraries_id_seq'::regclass);


--
-- Name: itinerary_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itinerary_items ALTER COLUMN id SET DEFAULT nextval('public.itinerary_items_id_seq'::regclass);


--
-- Name: places id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.places ALTER COLUMN id SET DEFAULT nextval('public.places_id_seq'::regclass);


--
-- Name: trip_checklist_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_checklist_items ALTER COLUMN id SET DEFAULT nextval('public.trip_checklist_items_id_seq'::regclass);


--
-- Name: trip_flights id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_flights ALTER COLUMN id SET DEFAULT nextval('public.trip_flights_id_seq'::regclass);


--
-- Name: trip_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_members ALTER COLUMN id SET DEFAULT nextval('public.trip_members_id_seq'::regclass);


--
-- Name: trips id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trips ALTER COLUMN id SET DEFAULT nextval('public.trips_id_seq'::regclass);


--
-- Data for Name: expense_shares; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: expenses; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: itineraries; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (1, 1, 1, '2027-01-28');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (2, 1, 2, '2027-01-29');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (3, 1, 3, '2027-01-30');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (4, 1, 4, '2027-01-31');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (5, 1, 5, '2027-02-01');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (6, 1, 6, '2027-02-02');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (7, 1, 7, '2027-02-03');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (8, 2, 1, '2027-03-10');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (9, 2, 2, '2027-03-11');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (10, 2, 3, '2027-03-12');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (11, 2, 4, '2027-03-13');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (12, 2, 5, '2027-03-14');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (13, 2, 6, '2027-03-15');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (14, 3, 1, '2027-06-01');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (15, 3, 2, '2027-06-02');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (16, 3, 3, '2027-06-03');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (17, 3, 4, '2027-06-04');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (18, 3, 5, '2027-06-05');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (19, 3, 6, '2027-06-06');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (20, 3, 7, '2027-06-07');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (21, 3, 8, '2027-06-08');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (22, 3, 9, '2027-06-09');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (23, 3, 10, '2027-06-10');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (24, 4, 1, '2026-05-15');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (25, 4, 2, '2026-05-16');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (26, 4, 3, '2026-05-17');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (27, 5, 1, '2026-04-02');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (28, 5, 2, '2026-04-03');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (29, 5, 3, '2026-04-04');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (30, 5, 4, '2026-04-05');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (31, 5, 5, '2026-04-06');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (32, 5, 6, '2026-04-07');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (33, 5, 7, '2026-04-08');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (34, 5, 8, '2026-04-09');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (35, 6, 1, '2027-02-12');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (36, 6, 2, '2027-02-13');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (37, 6, 3, '2027-02-14');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (38, 6, 4, '2027-02-15');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (39, 6, 5, '2027-02-16');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (40, 6, 6, '2027-02-17');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (41, 6, 7, '2027-02-18');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (42, 7, 1, '2026-07-20');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (43, 7, 2, '2026-07-21');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (44, 7, 3, '2026-07-22');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (45, 7, 4, '2026-07-23');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (46, 7, 5, '2026-07-24');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (47, 7, 6, '2026-07-25');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (48, 7, 7, '2026-07-26');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (49, 7, 8, '2026-07-27');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (50, 8, 1, '2027-04-05');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (51, 8, 2, '2027-04-06');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (52, 8, 3, '2027-04-07');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (53, 8, 4, '2027-04-08');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (54, 8, 5, '2027-04-09');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (55, 9, 1, '2027-05-14');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (56, 9, 2, '2027-05-15');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (57, 9, 3, '2027-05-16');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (58, 9, 4, '2027-05-17');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (59, 9, 5, '2027-05-18');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (60, 9, 6, '2027-05-19');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (61, 9, 7, '2027-05-20');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (62, 9, 8, '2027-05-21');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (63, 9, 9, '2027-05-22');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (64, 9, 10, '2027-05-23');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (65, 9, 11, '2027-05-24');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (66, 9, 12, '2027-05-25');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (67, 9, 13, '2027-05-26');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (68, 9, 14, '2027-05-27');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (69, 9, 15, '2027-05-28');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (70, 10, 1, '2026-03-08');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (71, 10, 2, '2026-03-09');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (72, 10, 3, '2026-03-10');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (73, 10, 4, '2026-03-11');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (74, 10, 5, '2026-03-12');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (75, 10, 6, '2026-03-13');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (76, 10, 7, '2026-03-14');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (77, 10, 8, '2026-03-15');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (78, 10, 9, '2026-03-16');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (79, 11, 1, '2026-09-11');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (80, 11, 2, '2026-09-12');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (81, 11, 3, '2026-09-13');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (82, 12, 1, '2027-08-02');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (83, 12, 2, '2027-08-03');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (84, 12, 3, '2027-08-04');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (85, 12, 4, '2027-08-05');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (86, 12, 5, '2027-08-06');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (87, 12, 6, '2027-08-07');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (88, 12, 7, '2027-08-08');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (89, 12, 8, '2027-08-09');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (90, 12, 9, '2027-08-10');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (91, 12, 10, '2027-08-11');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (92, 12, 11, '2027-08-12');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (93, 13, 1, '2026-02-06');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (94, 13, 2, '2026-02-07');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (95, 13, 3, '2026-02-08');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (96, 13, 4, '2026-02-09');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (97, 13, 5, '2026-02-10');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (98, 13, 6, '2026-02-11');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (99, 14, 1, '2027-01-05');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (100, 14, 2, '2027-01-06');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (101, 14, 3, '2027-01-07');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (102, 14, 4, '2027-01-08');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (103, 14, 5, '2027-01-09');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (104, 14, 6, '2027-01-10');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (105, 14, 7, '2027-01-11');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (106, 14, 8, '2027-01-12');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (107, 14, 9, '2027-01-13');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (108, 14, 10, '2027-01-14');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (109, 14, 11, '2027-01-15');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (110, 15, 1, '2026-08-14');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (111, 15, 2, '2026-08-15');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (112, 15, 3, '2026-08-16');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (113, 15, 4, '2026-08-17');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (114, 15, 5, '2026-08-18');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (115, 15, 6, '2026-08-19');
INSERT INTO public.itineraries (id, trip_id, day_number, date) VALUES (116, 15, 7, '2026-08-20');


--
-- Data for Name: itinerary_items; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (1, 1, 1, 1, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (2, 1, 2, 2, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (3, 2, 3, 1, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (4, 2, 4, 2, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (5, 3, 5, 1, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (6, 2, 6, 3, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (7, 27, 7, 1, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (8, 27, 8, 2, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (9, 14, 10, 1, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (10, 15, 11, 1, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (11, 14, 12, 2, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (12, 15, 13, 2, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (13, 35, 19, 1, '2026-12-10 20:09:03.274984+00');
INSERT INTO public.itinerary_items (id, itinerary_id, place_id, "position", created_at) VALUES (14, 35, 20, 2, '2026-12-10 20:09:03.274984+00');


--
-- Data for Name: places; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (1, NULL, 'Senso-ji Temple', 'Tokyo', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (2, NULL, 'Tokyo Skytree', 'Tokyo', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (3, NULL, 'Meiji Jingu', 'Tokyo', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (4, NULL, 'Shibuya Crossing', 'Tokyo', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (5, NULL, 'Tsukiji Outer Market', 'Tokyo', 'food', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (6, NULL, 'teamLab Planets', 'Tokyo', 'museum', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (7, NULL, 'Osaka Castle', 'Osaka', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (8, NULL, 'Dotonbori', 'Osaka', 'food', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (9, NULL, 'Kuromon Market', 'Osaka', 'food', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (10, NULL, 'Taipei 101', 'Taipei', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (11, NULL, 'National Palace Museum', 'Taipei', 'museum', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (12, NULL, 'Shilin Night Market', 'Taipei', 'food', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (13, NULL, 'Jiufen Old Street', 'New Taipei', 'shopping', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (14, NULL, 'Golden Gate Bridge', 'San Francisco', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (15, NULL, 'Griffith Observatory', 'Los Angeles', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (16, NULL, 'Yosemite Valley', 'Yosemite', 'nature', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (17, NULL, 'Stanley Park', 'Vancouver', 'nature', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (18, NULL, 'Granville Island', 'Vancouver', 'shopping', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (19, NULL, 'Gyeongbokgung Palace', 'Seoul', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (20, NULL, 'Myeongdong', 'Seoul', 'shopping', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (21, NULL, 'Eiffel Tower', 'Paris', 'attraction', NULL, NULL, NULL);
INSERT INTO public.places (id, google_place_id, name, city, category, address, lat, lng) VALUES (22, NULL, 'Louvre Museum', 'Paris', 'museum', NULL, NULL, NULL);


--
-- Data for Name: trip_checklist_items; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: trip_flights; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: trip_members; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: trips; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (1, 1, 'Japan Trip', 'Tokyo', '2027-01-28', '2027-02-03', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (2, 1, 'California Road Trip', 'California', '2027-03-10', '2027-03-15', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (3, 1, 'Taiwan Trip', 'Taiwan', '2027-06-01', '2027-06-10', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (4, 1, 'Vancouver Weekend', 'Vancouver', '2026-05-15', '2026-05-17', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (5, 1, 'Japan Spring Getaway', 'Osaka', '2026-04-02', '2026-04-09', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (6, 2, 'Korea Food Tour', 'Seoul', '2027-02-12', '2027-02-18', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (7, 2, 'Hawaii Vacation', 'Honolulu', '2026-07-20', '2026-07-27', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (8, 2, 'New York City Break', 'New York', '2027-04-05', '2027-04-09', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (9, 3, 'Europe Rail Trip', 'Paris', '2027-05-14', '2027-05-28', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (10, 3, 'Mexico Family Visit', 'Mexico City', '2026-03-08', '2026-03-16', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (11, 3, 'Portland Coffee Trip', 'Portland', '2026-09-11', '2026-09-13', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (12, 4, 'Iceland Ring Road', 'Reykjavik', '2027-08-02', '2027-08-12', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (13, 4, 'Banff Ski Trip', 'Banff', '2026-02-06', '2026-02-11', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (14, 5, 'Thailand Island Hop', 'Phuket', '2027-01-05', '2027-01-15', '2026-12-10 20:09:03.274984+00');
INSERT INTO public.trips (id, owner_id, title, destination, start_date, end_date, created_at) VALUES (15, 5, 'Yellowstone Camping', 'Wyoming', '2026-08-14', '2026-08-20', '2026-12-10 20:09:03.274984+00');


--
-- Name: expenses_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.expenses_id_seq', 1, false);


--
-- Name: itineraries_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.itineraries_id_seq', 116, true);


--
-- Name: itinerary_items_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.itinerary_items_id_seq', 14, true);


--
-- Name: places_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.places_id_seq', 22, true);


--
-- Name: trip_checklist_items_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.trip_checklist_items_id_seq', 1, false);


--
-- Name: trip_flights_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.trip_flights_id_seq', 1, false);


--
-- Name: trip_members_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.trip_members_id_seq', 1, false);


--
-- Name: trips_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.trips_id_seq', 15, true);


--
-- Name: expense_shares expense_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_shares
    ADD CONSTRAINT expense_shares_pkey PRIMARY KEY (expense_id, member_id);


--
-- Name: expenses expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_pkey PRIMARY KEY (id);


--
-- Name: itineraries itineraries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itineraries
    ADD CONSTRAINT itineraries_pkey PRIMARY KEY (id);


--
-- Name: itineraries itineraries_trip_day_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itineraries
    ADD CONSTRAINT itineraries_trip_day_key UNIQUE (trip_id, day_number);


--
-- Name: itinerary_items itinerary_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itinerary_items
    ADD CONSTRAINT itinerary_items_pkey PRIMARY KEY (id);


--
-- Name: itinerary_items itinerary_items_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itinerary_items
    ADD CONSTRAINT itinerary_items_position_key UNIQUE (itinerary_id, "position") DEFERRABLE INITIALLY DEFERRED;


--
-- Name: places places_google_place_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.places
    ADD CONSTRAINT places_google_place_id_key UNIQUE (google_place_id);


--
-- Name: places places_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.places
    ADD CONSTRAINT places_pkey PRIMARY KEY (id);


--
-- Name: trip_checklist_items trip_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_checklist_items
    ADD CONSTRAINT trip_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: trip_flights trip_flights_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_flights
    ADD CONSTRAINT trip_flights_pkey PRIMARY KEY (id);


--
-- Name: trip_flights trip_flights_trip_flight_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_flights
    ADD CONSTRAINT trip_flights_trip_flight_key UNIQUE (trip_id, flight_id);


--
-- Name: trip_members trip_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_members
    ADD CONSTRAINT trip_members_pkey PRIMARY KEY (id);


--
-- Name: trips trips_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trips
    ADD CONSTRAINT trips_pkey PRIMARY KEY (id);


--
-- Name: expenses_trip_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expenses_trip_id_idx ON public.expenses USING btree (trip_id);


--
-- Name: trip_checklist_items_trip_title_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX trip_checklist_items_trip_title_key ON public.trip_checklist_items USING btree (trip_id, lower(title));


--
-- Name: trip_flights_trip_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX trip_flights_trip_id_idx ON public.trip_flights USING btree (trip_id);


--
-- Name: trip_members_trip_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX trip_members_trip_name_key ON public.trip_members USING btree (trip_id, lower(name));


--
-- Name: trip_members_trip_user_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX trip_members_trip_user_key ON public.trip_members USING btree (trip_id, user_id) WHERE (user_id IS NOT NULL);


--
-- Name: trip_members_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX trip_members_user_id_idx ON public.trip_members USING btree (user_id) WHERE (user_id IS NOT NULL);


--
-- Name: trips_owner_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX trips_owner_id_idx ON public.trips USING btree (owner_id);


--
-- Name: expense_shares expense_shares_expense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_shares
    ADD CONSTRAINT expense_shares_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES public.expenses(id) ON DELETE CASCADE;


--
-- Name: expense_shares expense_shares_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_shares
    ADD CONSTRAINT expense_shares_member_id_fkey FOREIGN KEY (member_id) REFERENCES public.trip_members(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: expenses expenses_paid_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES public.trip_members(id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: expenses expenses_trip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE;


--
-- Name: itineraries itineraries_trip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itineraries
    ADD CONSTRAINT itineraries_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE;


--
-- Name: itinerary_items itinerary_items_itinerary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itinerary_items
    ADD CONSTRAINT itinerary_items_itinerary_id_fkey FOREIGN KEY (itinerary_id) REFERENCES public.itineraries(id) ON DELETE CASCADE;


--
-- Name: itinerary_items itinerary_items_place_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.itinerary_items
    ADD CONSTRAINT itinerary_items_place_id_fkey FOREIGN KEY (place_id) REFERENCES public.places(id);


--
-- Name: trip_checklist_items trip_checklist_items_trip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_checklist_items
    ADD CONSTRAINT trip_checklist_items_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE;


--
-- Name: trip_flights trip_flights_trip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_flights
    ADD CONSTRAINT trip_flights_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE;


--
-- Name: trip_members trip_members_trip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trip_members
    ADD CONSTRAINT trip_members_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict azWV93Ec0DS2ItEwDnBUzslX4Egcd9kdkwTqGsBHKzHoc0Ob6FbsetZLujZISQM

