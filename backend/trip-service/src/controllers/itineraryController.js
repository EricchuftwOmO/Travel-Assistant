const ApiError = require('../helpers/ApiError');
const {
  validateTripId,
  validateTripIds,
  validateIncludeItems,
  validateDayNumber,
  validateItemId,
  validateNewItem,
  validateItemOrder,
} = require('../helpers/validators');
const { withTransaction } = require('../data/db');
const trips = require('../data/tripQueries');
const { readableTrip, ownTrip } = require('../helpers/tripAccess');
const itineraries = require('../data/itineraryQueries');
const places = require('../data/placeQueries');
const google = require('../helpers/googlePlaces');

const itemNotFound = () => new ApiError(404, 'Itinerary item not found');

const invalidRequest = (detail) => new ApiError(400, 'Request validation failed', [detail]);

// A day lookup fails either because the trip is not the user's, or because
// the trip has no such day. The message says which.
const missingDay = async (tripId, userId) => {
  const trip = await trips.findAccessibleTrip(tripId, userId);
  return new ApiError(404, trip ? 'Day not found' : 'Trip not found');
};

const findDayOrFail = async (req) => {
  const tripId = validateTripId(req);
  const day = await itineraries.findDay(tripId, req.user.id, validateDayNumber(req));
  if (!day) throw await missingDay(tripId, req.user.id);
  return day;
};

// Runs work(day, client) in a transaction that holds a lock on the day, so
// changes to the same day's positions never interleave. Only the owner changes days (403 for members).
const withLockedDay = async (req, work) => {
  const tripId = validateTripId(req);
  const dayNumber = validateDayNumber(req);
  await ownTrip(tripId, req.user.id);
  return withTransaction(async (client) => {
    const day = await itineraries.lockDay(tripId, req.user.id, dayNumber, client);
    if (!day) throw await missingDay(tripId, req.user.id);
    return work(day, client);
  });
};

const listDays = async (req, res) => {
  const tripId = validateTripId(req);
  await readableTrip(tripId, req.user.id);

  const days = await itineraries.listDays(tripId);
  res.status(200).set('X-Total-Count', String(days.length)).json(days);
};

// GET /api/trips/itineraries?tripIds=1,2,3[&include=items]: the days of several trips in one request, for the
// gateway's DataLoader (a GraphQL query over many trips or days does not make one request per trip or day).
// Trips the user cannot read are left out, so the answer never says whether they exist.
const listDaysForTrips = async (req, res) => {
  const requested = validateTripIds(req);
  const withItems = validateIncludeItems(req);
  const tripIds = await trips.readableTripIds(requested, req.user.id);
  const days = tripIds.length ? await itineraries.listDaysForTrips(tripIds) : [];

  if (withItems) {
    const itemsByDay = new Map(days.map((day) => [day.id, []]));
    const items = tripIds.length ? await itineraries.listItemsForTrips(tripIds) : [];
    for (const { itineraryId, ...item } of items) itemsByDay.get(itineraryId)?.push(item);
    for (const day of days) day.items = itemsByDay.get(day.id);
  }

  res.status(200).json(tripIds.map((tripId) => ({ tripId, days: days.filter((day) => day.tripId === tripId) })));
};

const getDay = async (req, res) => {
  const day = await findDayOrFail(req);
  res.status(200).json({ ...day, items: await itineraries.listItems(day.id) });
};

const getItem = async (req, res) => {
  const itemId = validateItemId(req);
  const day = await findDayOrFail(req);
  const item = await itineraries.findItem(day.id, itemId);
  if (!item) throw itemNotFound();
  res.status(200).json(item);
};

// A Google place is looked up first (outside the transaction), so its name and location come from
// Google, not the client, and are saved in places before the item points at it.
const resolveGooglePlace = async (googlePlaceId, language) => {
  const details = await google.getPlace(googlePlaceId, language);
  if (!details) throw invalidRequest('googlePlaceId does not match any Google place');
  return details;
};

const addItem = async (req, res) => {
  const { placeId: localPlaceId, googlePlaceId, position, language } = validateNewItem(req);
  const googleDetails = googlePlaceId ? await resolveGooglePlace(googlePlaceId, language) : null;

  const { day, item } = await withLockedDay(req, async (lockedDay, client) => {
    let placeId = localPlaceId;
    if (googleDetails) {
      placeId = (await places.upsertGooglePlace(googleDetails, client)).id;
    } else if (!(await places.findPlace(placeId, client))) {
      throw invalidRequest('placeId does not match any place');
    }

    const count = (await itineraries.listItemIds(lockedDay.id, client)).length;
    const target = position ?? count + 1;
    if (target > count + 1) {
      throw invalidRequest(`position must be between 1 and ${count + 1}`);
    }

    const itemId = await itineraries.insertItem(lockedDay.id, placeId, target, client);
    return { day: lockedDay, item: await itineraries.findItem(lockedDay.id, itemId, client) };
  });

  res
    .status(201)
    .location(`/api/trips/${day.tripId}/itineraries/${day.dayNumber}/items/${item.id}`)
    .json(item);
};

const reorderItems = async (req, res) => {
  const itemIds = validateItemOrder(req);

  const result = await withLockedDay(req, async (day, client) => {
    const currentIds = await itineraries.listItemIds(day.id, client);
    // itemIds has no duplicates, so equal length plus full overlap means the same set.
    const sameItems =
      itemIds.length === currentIds.length && itemIds.every((id) => currentIds.includes(id));
    if (!sameItems) throw invalidRequest('itemIds must list every item of this day exactly once');

    await itineraries.reorderItems(day.id, itemIds, client);
    return { ...day, items: await itineraries.listItems(day.id, client) };
  });

  res.status(200).json(result);
};

const removeItem = async (req, res) => {
  const itemId = validateItemId(req);

  await withLockedDay(req, async (day, client) => {
    if (!(await itineraries.deleteItem(day.id, itemId, client))) throw itemNotFound();
  });

  res.status(204).end();
};

// Empties the day. The day itself stays, because the trip's dates define its days.
const clearItems = async (req, res) => {
  await withLockedDay(req, (day, client) => itineraries.clearItems(day.id, client));
  res.status(204).end();
};

module.exports = {
  listDays,
  listDaysForTrips,
  getDay,
  getItem,
  addItem,
  reorderItems,
  removeItem,
  clearItems,
};
