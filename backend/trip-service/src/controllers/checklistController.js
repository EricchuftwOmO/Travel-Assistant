// The pre-trip checklist of a trip: notes the traveler kept. The last step of the LLM service's pre-trip
// notes chain (a fixed chain) sends its validated notes here once the traveler confirms in the app.
// The owner and members of a shared trip can read the list, add to it, tick items and delete them,
// like expenses; anyone else gets 404, the same as a trip that does not exist.

const ApiError = require('../helpers/ApiError');
const {
  validateTripId,
  validateChecklistItemId,
  validateChecklistItems,
  validateChecklistUpdate,
} = require('../helpers/validators');
const { readableTrip } = require('../helpers/tripAccess');
const checklist = require('../data/checklistQueries');

const findTripOrFail = (req) => readableTrip(validateTripId(req), req.user.id);
const itemNotFound = () => new ApiError(404, 'Checklist item not found');

const listItems = async (req, res) => {
  const trip = await findTripOrFail(req);
  const items = await checklist.listItems(trip.id);
  res.status(200).set('X-Total-Count', String(items.length)).json(items);
};

// Adds items; titles the trip already has are skipped. Answers how many were added and skipped, and the
// whole list as it is now.
const addItems = async (req, res) => {
  const trip = await findTripOrFail(req);
  const items = validateChecklistItems(req);
  const added = await checklist.addItems(trip.id, items);
  res.status(201).json({ added: added.length, skipped: items.length - added.length, items: await checklist.listItems(trip.id) });
};

const updateItem = async (req, res) => {
  const trip = await findTripOrFail(req);
  const id = validateChecklistItemId(req);
  const { done } = validateChecklistUpdate(req);
  const item = await checklist.setDone(trip.id, id, done);
  if (!item) throw itemNotFound();
  res.status(200).json(item);
};

const removeItem = async (req, res) => {
  const trip = await findTripOrFail(req);
  if (!(await checklist.deleteItem(trip.id, validateChecklistItemId(req)))) throw itemNotFound();
  res.status(204).end();
};

module.exports = { listItems, addItems, updateItem, removeItem };
