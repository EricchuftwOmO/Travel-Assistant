const ApiError = require('../helpers/ApiError');
const { validateTripId, validateTripIds, validateTripFlightId, validateFlightId } = require('../helpers/validators');
const { fetchFlight } = require('../helpers/flightClient');
const { readableTrip, ownTrip } = require('../helpers/tripAccess');
const flights = require('../data/flightQueries');
const trips = require('../data/tripQueries');

const UNIQUE_VIOLATION = '23505';

// Members of a shared trip see its flights; only the owner attaches or removes them (403 for members).
const findTripOrFail = (req) => readableTrip(validateTripId(req), req.user.id);
const findOwnTripOrFail = (req) => ownTrip(validateTripId(req), req.user.id);

const listFlights = async (req, res) => {
  const trip = await findTripOrFail(req);
  const results = await flights.listFlights(trip.id);
  res.status(200).set('X-Total-Count', String(results.length)).json(results);
};

// GET /api/trips/flights?tripIds=1,2,3: the flights of several trips in one request, for the gateway's
// DataLoader (a list of trips that asks for their flights is one request, not one per trip).
// Trips the user cannot read are left out, so the answer never says whether they exist.
const listFlightsForTrips = async (req, res) => {
  const tripIds = await trips.readableTripIds(validateTripIds(req), req.user.id);
  const rows = tripIds.length ? await flights.listFlightsForTrips(tripIds) : [];
  res.status(200).json(tripIds.map((tripId) => ({ tripId, flights: rows.filter((f) => f.tripId === tripId) })));
};

// Attaches a flight from the flight service; its details are copied onto the trip.
const addFlight = async (req, res) => {
  const flightId = validateFlightId(req);
  const trip = await findOwnTripOrFail(req);
  const flight = await fetchFlight(flightId);

  const added = await flights.addFlight(trip.id, flight).catch((err) => {
    if (err.code === UNIQUE_VIOLATION) throw new ApiError(409, 'This flight is already on the trip');
    throw err;
  });

  res.status(201).location(`/api/trips/${trip.id}/flights/${added.id}`).json(added);
};

const removeFlight = async (req, res) => {
  const tripFlightId = validateTripFlightId(req);
  const trip = await findOwnTripOrFail(req);
  if (!(await flights.deleteFlight(trip.id, tripFlightId))) {
    throw new ApiError(404, 'Flight not found on this trip');
  }
  res.status(204).end();
};

module.exports = { listFlights, listFlightsForTrips, addFlight, removeFlight };
