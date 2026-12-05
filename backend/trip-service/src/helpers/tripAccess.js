const ApiError = require('./ApiError');
const trips = require('../data/tripQueries');

// Who may do what with a trip:
//   the owner                  everything
//   a member linked to an      open the trip, its flights and days, and add, change and delete expenses
//   account (shared trip)      (changing the trip itself, its days, flights or people gets 403)
//   anyone else                404, the same as a trip that does not exist, so its existence stays hidden
// The trip comes back with role 'owner' or 'member'.
const readableTrip = async (tripId, userId) => {
  const trip = await trips.findAccessibleTrip(tripId, userId);
  if (!trip) throw new ApiError(404, 'Trip not found');
  return trip;
};

const ownTrip = async (tripId, userId) => {
  const trip = await readableTrip(tripId, userId);
  if (trip.role !== 'owner') throw new ApiError(403, 'Only the owner of this trip can do this');
  return trip;
};

module.exports = { readableTrip, ownTrip };
