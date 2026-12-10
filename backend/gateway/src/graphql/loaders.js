// DataLoaders: one set per GraphQL request, so nothing is shared between callers.
//
// Without them, a list field that reads something per item makes one REST call per item (the N+1 problem):
//   myTrips { flights }                  1 call for the trips + 1 per trip for its flights
//   myTrips { itineraries { items } }    1 + 1 per trip for its days + 1 per day for its places
// A loader collects every key asked for while the query runs, then makes ONE batch call for all of them:
//   Trip.flights        -> GET /api/trips/flights?tripIds=1,2,3
//   Trip.itineraries    -> GET /api/trips/itineraries?tripIds=1,2,3
//   ItineraryDay.items  -> GET /api/trips/itineraries?tripIds=1,2,3&include=items
// so those queries cost a fixed number of calls however many trips and days there are.
// The catalog loader cannot batch (each city is its own search), but it reads each distinct search only once,
// e.g. two trips to Tokyo asking for hotels share one call.

const DataLoader = require('dataloader');
const { upstreamGet, asUser } = require('./upstream');

const MAX_BATCH = 100; // the Trip Service accepts at most 100 trip ids per batch call

// Values in the same order as the keys; a trip the batch did not return (not the caller's) gets an empty list.
function byTrip(ctx, path, field, extraQuery = {}) {
    return new DataLoader(async (tripIds) => {
        const body = (await asUser(ctx, 'trip', { path, query: { tripIds: tripIds.join(','), ...extraQuery } })) ?? [];
        const found = new Map(body.map((entry) => [String(entry.tripId), entry[field]]));
        return tripIds.map((id) => found.get(String(id)) ?? []);
    }, { maxBatchSize: MAX_BATCH, cacheKeyFn: String });
}

// The places of each day, keyed "tripId:dayNumber". One batch call for every trip the days belong to.
function dayItems(ctx) {
    return new DataLoader(async (keys) => {
        const tripIds = [...new Set(keys.map((key) => key.split(':')[0]))];
        const body = (await asUser(ctx, 'trip', {
            path: '/api/trips/itineraries',
            query: { tripIds: tripIds.join(','), include: 'items' },
        })) ?? [];
        const items = new Map();
        for (const { tripId, days } of body) {
            for (const day of days) items.set(`${tripId}:${day.dayNumber}`, day.items ?? []);
        }
        return keys.map((key) => items.get(key) ?? []);
    }, { maxBatchSize: MAX_BATCH });
}

// GET of a public catalog search (hotels, activities, car rentals), at most once per distinct search.
// The key is the service, path and query, with the query's keys sorted so equal searches match.
function catalog(ctx) {
    // batch: false, so each distinct search is its own call and a failure reaches only the fields that asked for it.
    return new DataLoader(async ([key]) => {
        const { service, path, query } = JSON.parse(key);
        return [await upstreamGet(ctx, service, path, query)];
    }, { batch: false });
}

const catalogKey = (service, path, query) => JSON.stringify({
    service,
    path,
    query: Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null).sort(([a], [b]) => a.localeCompare(b))),
});

function createLoaders(ctx) {
    return {
        tripFlights: byTrip(ctx, '/api/trips/flights', 'flights'),
        tripDays: byTrip(ctx, '/api/trips/itineraries', 'days'),
        dayItems: dayItems(ctx),
        catalog: catalog(ctx),
    };
}

module.exports = { createLoaders, catalogKey };
