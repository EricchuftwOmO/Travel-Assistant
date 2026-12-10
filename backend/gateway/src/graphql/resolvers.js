// One function per field that needs code. Fields without a resolver use the default: parent[fieldName].
// The services return snake_case fields, so each type maps them to the camelCase names in schema.graphql.

const { upstream, upstreamGet, asToken, asUser, asUserMutation, requireUserId, requireRole } = require('./upstream');
const { catalogKey } = require('./loaders');

const snake = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const pick = (field) => (parent) => parent[field];

// A JSON array stored as text, or [] when it is empty or unreadable.
const parseJsonList = (text) => {
    if (!text) return [];
    try {
        const value = typeof text === 'string' ? JSON.parse(text) : text;
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
};

// GET /api/<resource> returns { count, total, data }. Through the catalog loader, so the same search asked by
// several fields of one query (e.g. hotels for two trips to the same city) is one call.
async function list(ctx, service, path, args) {
    const { sort, ...rest } = args;
    const body = await ctx.loaders.catalog.load(catalogKey(service, path, { ...rest, sort: sort && snake(sort) }));
    return body?.data ?? [];
}

// A signed-out caller gets null for "me" style fields instead of an error.
const signedOut = (promise) => promise.catch((err) => {
    if (err.extensions?.code === 'UNAUTHENTICATED') return null;
    throw err;
});

// register / login / Google sign-in all answer { user, token }. The user is then re-read with the new
// token so it is the full profile (nested settings and preferences), the same as `me`.
async function signIn(ctx, path, body) {
    const result = await upstream(ctx, 'user', { method: 'POST', path, body });
    const user = await upstream(ctx, 'user', {
        path: '/api/users/me',
        headers: { Authorization: `Bearer ${result.token}` },
    });
    return { token: result.token, user: user ?? result.user };
}

// The services want real numbers for ids (GraphQL ID values arrive as strings). A bad one becomes null,
// which the service then rejects with its own validation message.
const num = (id) => (id === undefined || id === null ? undefined : Number(id));

// Drops null / undefined so an optional GraphQL input does not reach the service as an explicit null.
const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== null && v !== undefined));

const tripPath = (id) => `/api/trips/${encodeURIComponent(id)}`;
const dayPath = (tripId, dayNumber) => `${tripPath(tripId)}/itineraries/${encodeURIComponent(dayNumber)}`;

const item = (ctx, service, path, id) => upstreamGet(ctx, service, `${path}/${encodeURIComponent(id)}`);

const expensePath = (tripId, expenseId) => `${tripPath(tripId)}/expenses${expenseId ? `/${encodeURIComponent(expenseId)}` : ''}`;

// ExpenseInput -> the Trip Service's body: member ids as numbers, and no explicit nulls.
const expenseBody = (input) => compact({
    ...input,
    paidBy: num(input.paidBy),
    splitAmong: input.splitAmong?.map(num),
    shares: input.shares?.map((s) => ({ memberId: num(s.memberId), amount: s.amount })),
});

const resolvers = {
    Query: {
        flights: (_p, args, ctx) => list(ctx, 'flight', '/api/flights', args),
        flight: (_p, { id }, ctx) => item(ctx, 'flight', '/api/flights', id),

        hotels: (_p, args, ctx) => list(ctx, 'hotel', '/api/hotels', args),
        hotel: (_p, { id }, ctx) => item(ctx, 'hotel', '/api/hotels', id),

        carRentals: (_p, args, ctx) => list(ctx, 'carRental', '/api/car-rentals', args),
        carRental: (_p, { id }, ctx) => item(ctx, 'carRental', '/api/car-rentals', id),

        activities: (_p, args, ctx) => list(ctx, 'search', '/api/activities', args),
        activity: (_p, { id }, ctx) => item(ctx, 'search', '/api/activities', id),

        // Trips need a login: the gateway asks the user service who the caller is, and the Trip Service trusts that
        myTrips: async (_p, args, ctx) => (await asUser(ctx, 'trip', { path: '/api/trips', query: args })) ?? [],
        trip: (_p, { id }, ctx) => asUser(ctx, 'trip', { path: `/api/trips/${encodeURIComponent(id)}` }),

        // One day with its places. Null when the trip is not the caller's or has no such day.
        itineraryDay: (_p, { tripId, dayNumber }, ctx) => asUser(ctx, 'trip', { path: dayPath(tripId, dayNumber) }),

        places: async (_p, args, ctx) => (await asUser(ctx, 'trip', { path: '/api/places', query: args })) ?? [],
        placesConfig: (_p, _a, ctx) => asUser(ctx, 'trip', { path: '/api/places/config' }),
        nearbyPlaces: async (_p, args, ctx) =>
            (await asUser(ctx, 'trip', { path: '/api/places/nearby', query: args })) ?? [],
        locatePlace: (_p, { query, language }, ctx) =>
            asUser(ctx, 'trip', { path: '/api/places/locate', query: { q: query, language } }),

        // Advice is stored per user. The caller's id comes from the user service, never from the client, and goes
        // to the LLM service as X-User-Id; it returns only that user's advice.
        myAdvice: async (_p, { tripId, topic, limit }, ctx) => {
            const body = await asUser(ctx, 'llm', {
                path: '/api/advice',
                query: { tripId, topic, sort: 'created_at', order: 'desc', limit },
            });
            return body?.data ?? [];
        },

        // A fixed AI chain in the LLM Service. It reads the trip as this user (X-User-Id) and the profile with the
        // caller's own token, so it can only see what the caller can.
        tripNotes: async (_p, { tripId }, ctx) => {
            const userId = await requireUserId(ctx);
            return upstream(ctx, 'llm', {
                method: 'POST',
                path: '/api/advice/trip-notes',
                body: { trip_id: num(tripId) },
                headers: { 'X-User-Id': String(userId), ...(ctx.authorization ? { Authorization: ctx.authorization } : {}) },
                notFound: 'error',
            });
        },

        // Admins only (403 FORBIDDEN for other accounts): it shows every service's traffic.
        // Two sources: the gateway's own traffic counts and the LLM Service's AI usage. The dashboard asks every
        // few seconds, so the call to /metrics is not itself counted as LLM traffic. Without the LLM Service
        // the traffic is still returned, with ai null and the reason in aiError.
        metrics: async (_p, _a, ctx) => {
            await requireRole(ctx, 'admin', 'Only admins can see the system dashboard');
            const traffic = ctx.config.metrics.snapshot();
            const llm = ctx.config.services.llm;
            try {
                const res = await fetch(new URL('/metrics', llm.url), {
                    headers: { Accept: 'application/json', 'X-Request-Id': ctx.requestId },
                    signal: AbortSignal.timeout(2000),
                });
                if (!res.ok) throw new Error(`LLM service returned ${res.status}`);
                return { ...traffic, ai: await res.json(), aiError: null };
            } catch (err) {
                const reason = err.name === 'TimeoutError' ? 'did not answer in time' : 'is unavailable';
                return { ...traffic, ai: null, aiError: `The LLM service ${reason}, so AI usage can't be shown` };
            }
        },

        // Account data lives in the User Service. These are null (not an error) when nobody is signed in.
        me: (_p, _a, ctx) => signedOut(asToken(ctx, 'user', { path: '/api/users/me' })),
        myLanguageSettings: (_p, _a, ctx) =>
            signedOut(asToken(ctx, 'user', { path: '/api/users/me/language-settings' })),
        myTravelPreferences: (_p, _a, ctx) =>
            signedOut(asToken(ctx, 'user', { path: '/api/users/me/travel-preferences' })),
    },

    AiModelCalls: {
        rateLimited: (calls) => calls.rate_limited,
    },

    Mutation: {
        createTrip: (_p, { input }, ctx) =>
            asUserMutation(ctx, 'trip', {
                method: 'POST', path: '/api/trips', body: compact({ ...input, flightId: num(input.flightId) }),
            }),
        updateTrip: (_p, { id, input }, ctx) =>
            asUserMutation(ctx, 'trip', { method: 'PUT', path: tripPath(id), body: input }),
        deleteTrip: async (_p, { id }, ctx) => {
            await asUserMutation(ctx, 'trip', { method: 'DELETE', path: tripPath(id) });
            return true;
        },
        attachFlight: (_p, { tripId, flightId }, ctx) =>
            asUserMutation(ctx, 'trip', { method: 'POST', path: `${tripPath(tripId)}/flights`, body: { flightId: num(flightId) } }),
        detachFlight: async (_p, { tripId, tripFlightId }, ctx) => {
            await asUserMutation(ctx, 'trip', { method: 'DELETE', path: `${tripPath(tripId)}/flights/${encodeURIComponent(tripFlightId)}` });
            return true;
        },

        addItineraryItem: (_p, { tripId, dayNumber, input }, ctx) =>
            asUserMutation(ctx, 'trip', {
                method: 'POST',
                path: `${dayPath(tripId, dayNumber)}/items`,
                body: compact({ ...input, placeId: num(input.placeId) }),
            }),
        removeItineraryItem: async (_p, { tripId, dayNumber, itemId }, ctx) => {
            await asUserMutation(ctx, 'trip', { method: 'DELETE', path: `${dayPath(tripId, dayNumber)}/items/${encodeURIComponent(itemId)}` });
            return true;
        },
        reorderItineraryItems: (_p, { tripId, dayNumber, itemIds }, ctx) =>
            asUserMutation(ctx, 'trip', {
                method: 'PUT', path: `${dayPath(tripId, dayNumber)}/items/order`, body: { itemIds: itemIds.map(num) },
            }),

        addTripMember: (_p, { tripId, name, email }, ctx) =>
            asUserMutation(ctx, 'trip', { method: 'POST', path: `${tripPath(tripId)}/members`, body: compact({ name, email }) }),
        linkTripMember: (_p, { tripId, memberId, email }, ctx) =>
            asUserMutation(ctx, 'trip', {
                method: 'PATCH',
                path: `${tripPath(tripId)}/members/${encodeURIComponent(memberId)}`,
                body: { email: email ?? null },
            }),
        removeTripMember: async (_p, { tripId, memberId }, ctx) => {
            await asUserMutation(ctx, 'trip', { method: 'DELETE', path: `${tripPath(tripId)}/members/${encodeURIComponent(memberId)}` });
            return true;
        },
        addExpense: (_p, { tripId, input }, ctx) =>
            asUserMutation(ctx, 'trip', { method: 'POST', path: expensePath(tripId), body: expenseBody(input) }),
        updateExpense: (_p, { tripId, expenseId, input }, ctx) =>
            asUserMutation(ctx, 'trip', { method: 'PUT', path: expensePath(tripId, expenseId), body: expenseBody(input) }),
        deleteExpense: async (_p, { tripId, expenseId }, ctx) => {
            await asUserMutation(ctx, 'trip', { method: 'DELETE', path: expensePath(tripId, expenseId) });
            return true;
        },

        // The pre-trip notes chain's last step: the LLM service hands the notes it stored to the Trip Service.
        saveTripNotesToChecklist: (_p, { notesId }, ctx) =>
            asUserMutation(ctx, 'llm', { method: 'POST', path: `/api/advice/trip-notes/${encodeURIComponent(notesId)}/checklist` }),
        setChecklistItemDone: (_p, { tripId, itemId, done }, ctx) =>
            asUserMutation(ctx, 'trip', { method: 'PATCH', path: `${tripPath(tripId)}/checklist/${encodeURIComponent(itemId)}`, body: { done } }),
        removeChecklistItem: async (_p, { tripId, itemId }, ctx) => {
            await asUserMutation(ctx, 'trip', { method: 'DELETE', path: `${tripPath(tripId)}/checklist/${encodeURIComponent(itemId)}` });
            return true;
        },

        // The LLM service sets user_id from X-User-Id, and reads the trip as that user.
        askAdvice: (_p, { tripId, topic, prompt }, ctx) =>
            asUserMutation(ctx, 'llm', {
                method: 'POST',
                path: '/api/advice',
                body: compact({ trip_id: num(tripId), topic, prompt }),
            }),

        register: (_p, { input }, ctx) => signIn(ctx, '/api/auth/register', input),
        login: (_p, args, ctx) => signIn(ctx, '/api/auth/login', args),
        loginWithGoogle: (_p, { credential }, ctx) => signIn(ctx, '/api/auth/google', { credential }),

        updateBasicInfo: (_p, { input }, ctx) =>
            asToken(ctx, 'user', { method: 'PATCH', path: '/api/users/me/basic-info', body: input }),
        updateLanguageSettings: (_p, { input }, ctx) =>
            asToken(ctx, 'user', { method: 'PATCH', path: '/api/users/me/language-settings', body: input }),
        updateTravelPreferences: (_p, { input }, ctx) =>
            asToken(ctx, 'user', { method: 'PATCH', path: '/api/users/me/travel-preferences', body: input }),
        updateMe: (_p, { input }, ctx) => asToken(ctx, 'user', { method: 'PUT', path: '/api/users/me', body: input }),
        deleteMe: async (_p, _a, ctx) => {
            await asToken(ctx, 'user', { method: 'DELETE', path: '/api/users/me' });
            return true;
        },
    },

    // The trip list has no nested data, so flights and days are read when a query asks for them, through
    // DataLoaders (loaders.js): for a list of trips that is one batch call, not one call per trip (no N+1).
    // The trip's destination is a city name, so hotels, activities and rental cars join by city.
    Trip: {
        // Every trip the Trip Service returns has role; owner is the safe default for older responses.
        role: (trip) => trip.role ?? 'owner',
        flights: (trip, _a, ctx) => trip.flights ?? ctx.loaders.tripFlights.load(trip.id),
        itineraries: (trip, _a, ctx) => ctx.loaders.tripDays.load(trip.id),
        hotels: (trip, args, ctx) => list(ctx, 'hotel', '/api/hotels', { city: trip.destination, ...args }),
        activities: (trip, args, ctx) => list(ctx, 'search', '/api/activities', { city: trip.destination, ...args }),
        carRentals: (trip, args, ctx) => list(ctx, 'carRental', '/api/car-rentals', { city: trip.destination, ...args }),

        // Shared expenses live in the Trip Service too (same database as the trip).
        members: async (trip, _a, ctx) => (await asUser(ctx, 'trip', { path: `${tripPath(trip.id)}/members` })) ?? [],
        expenses: async (trip, args, ctx) =>
            (await asUser(ctx, 'trip', { path: expensePath(trip.id), query: args })) ?? [],
        balances: async (trip, _a, ctx) =>
            (await asUser(ctx, 'trip', { path: `${tripPath(trip.id)}/balances` }))?.currencies ?? [],
        checklist: async (trip, _a, ctx) => (await asUser(ctx, 'trip', { path: `${tripPath(trip.id)}/checklist` })) ?? [],
    },

    // A day from the list has placeCount only; its places are read on demand, all days of the query in one
    // batch call (loaders.js).
    ItineraryDay: {
        items: (day, _a, ctx) => day.items ?? ctx.loaders.dayItems.load(`${day.tripId}:${day.dayNumber}`),
        placeCount: (day) => day.placeCount ?? day.items?.length ?? 0,
    },

    TripNotes: {
        tripId: pick('trip_id'),
        startDate: pick('start_date'),
        endDate: pick('end_date'),
        generatedAt: pick('generated_at'),
    },
    TripNote: { itemId: pick('item_id') },

    Advice: {
        tripId: pick('trip_id'),
        createdAt: pick('created_at'),
        // The LLM service stores these as JSON text.
        steps: (parent) => parseJsonList(parent.tool_steps),
        flights: (parent) => parseJsonList(parent.flights),
        pendingAction: (parent) => {
            try {
                const action = parent.pending_action ? JSON.parse(parent.pending_action) : null;
                return action && action.flight ? action : null;
            } catch {
                return null;
            }
        },
    },

    PendingAction: {
        tripId: pick('trip_id'),
        tripTitle: pick('trip_title'),
    },

    // The REST user has these nested objects already; the fallback covers a user without them.
    User: {
        // An older user service sends no role: a regular user.
        role: (u) => (u.role === 'admin' ? 'admin' : 'user'),
        languageSettings: (u) => u.languageSettings ?? { language: u.language, timezone: u.timezone },
        travelPreferences: (u) => u.travelPreferences ?? { budgetLevel: null, travelStyles: [] },
    },

    Flight: {
        flightNumber: pick('flight_number'),
        departAt: pick('depart_at'),
        arriveAt: pick('arrive_at'),
        seatsAvailable: pick('seats_available'),
        departLocal: pick('depart_local'),
        arriveLocal: pick('arrive_local'),
    },

    Hotel: {
        pricePerNight: pick('price_per_night'),
    },

    CarRental: {
        carType: pick('car_type'),
        pickupCity: pick('pickup_city'),
        pricePerDay: pick('price_per_day'),
    },

    Activity: {
        durationMinutes: pick('duration_minutes'),
    },

};

module.exports = { resolvers };
