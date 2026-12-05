// Shared expenses on a trip: the people on the trip (members), what each of them paid (expenses, split
// into shares), and who owes whom (balances). Everything is scoped to a trip the signed-in user owns.

const ApiError = require('../helpers/ApiError');
const {
  validateTripId,
  validateMember,
  validateMemberId,
  validateExpense,
  validateExpenseId,
  validateExpenseFilters,
} = require('../helpers/validators');
const { splitEvenly, toCents, toAmount, computeBalances } = require('../helpers/expenses');
const { withTransaction } = require('../data/db');
const trips = require('../data/tripQueries');
const expenses = require('../data/expenseQueries');

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

// Another user's trip gets the same 404 as a missing one.
const findTripOrFail = async (req) => {
  const trip = await trips.findTrip(validateTripId(req), req.user.id);
  if (!trip) throw new ApiError(404, 'Trip not found');
  return trip;
};

// ---- Members ----

const listMembers = async (req, res) => {
  const trip = await findTripOrFail(req);
  const results = await expenses.listMembers(trip.id);
  res.status(200).set('X-Total-Count', String(results.length)).json(results);
};

const addMember = async (req, res) => {
  const { name } = validateMember(req);
  const trip = await findTripOrFail(req);
  const member = await expenses.addMember(trip.id, name).catch((err) => {
    if (err.code === UNIQUE_VIOLATION) throw new ApiError(409, `${name} is already on this trip`);
    throw err;
  });
  res.status(201).location(`/api/trips/${trip.id}/members/${member.id}`).json(member);
};

const removeMember = async (req, res) => {
  const memberId = validateMemberId(req);
  const trip = await findTripOrFail(req);
  const deleted = await expenses.deleteMember(trip.id, memberId).catch((err) => {
    if (err.code === FOREIGN_KEY_VIOLATION) {
      throw new ApiError(409, 'This member paid for or shares an expense; delete or change those expenses first');
    }
    throw err;
  });
  if (!deleted) throw new ApiError(404, 'Member not found on this trip');
  res.status(204).end();
};

// ---- Expenses ----

// Turns the validated split into shares in dollars, checking that every member named is on the trip.
const buildShares = (fields, members) => {
  const onTrip = new Set(members.map((m) => m.id));
  const errors = [];
  if (!onTrip.has(fields.paidBy)) errors.push(`paidBy: member ${fields.paidBy} is not on this trip`);

  let shares;
  const { split } = fields;
  if (split.kind === 'exact') {
    shares = split.shares;
  } else {
    const memberIds = split.kind === 'even' ? split.memberIds : members.map((m) => m.id);
    if (!memberIds.length) errors.push('the trip has no members yet; add members first');
    shares = memberIds.length
      ? splitEvenly(toCents(fields.amount), memberIds).map((s) => ({ memberId: s.memberId, amount: toAmount(s.cents) }))
      : [];
  }
  for (const { memberId } of shares) {
    if (!onTrip.has(memberId)) errors.push(`member ${memberId} is not on this trip`);
  }
  if (errors.length) throw new ApiError(400, 'Request validation failed', errors);
  return shares;
};

const listExpenses = async (req, res) => {
  const filters = validateExpenseFilters(req);
  const trip = await findTripOrFail(req);
  const results = await expenses.listExpenses(trip.id, filters);
  res.status(200).set('X-Total-Count', String(results.length)).json(results);
};

const getExpense = async (req, res) => {
  const expenseId = validateExpenseId(req);
  const trip = await findTripOrFail(req);
  const expense = await expenses.findExpense(trip.id, expenseId);
  if (!expense) throw new ApiError(404, 'Expense not found on this trip');
  res.status(200).json(expense);
};

// The expense and its shares are saved together, or not at all.
const createExpense = async (req, res) => {
  const fields = validateExpense(req);
  const trip = await findTripOrFail(req);
  const expense = await withTransaction(async (client) => {
    const shares = buildShares(fields, await expenses.listMembers(trip.id, client));
    const id = await expenses.createExpense(trip.id, fields, shares, client);
    return expenses.findExpense(trip.id, id, client);
  });
  res.status(201).location(`/api/trips/${trip.id}/expenses/${expense.id}`).json(expense);
};

// PUT replaces the whole expense, shares included.
const updateExpense = async (req, res) => {
  const expenseId = validateExpenseId(req);
  const fields = validateExpense(req);
  const trip = await findTripOrFail(req);
  const expense = await withTransaction(async (client) => {
    const shares = buildShares(fields, await expenses.listMembers(trip.id, client));
    if (!(await expenses.replaceExpense(trip.id, expenseId, fields, shares, client))) {
      throw new ApiError(404, 'Expense not found on this trip');
    }
    return expenses.findExpense(trip.id, expenseId, client);
  });
  res.status(200).json(expense);
};

const deleteExpense = async (req, res) => {
  const expenseId = validateExpenseId(req);
  const trip = await findTripOrFail(req);
  if (!(await expenses.deleteExpense(trip.id, expenseId))) throw new ApiError(404, 'Expense not found on this trip');
  res.status(204).end();
};

// ---- Balances ----

// Per currency: what each member paid and owes, and the transfers that settle the trip.
const getBalances = async (req, res) => {
  const trip = await findTripOrFail(req);
  const [members, list] = await Promise.all([expenses.listMembers(trip.id), expenses.listExpenses(trip.id)]);
  res.status(200).json({ tripId: trip.id, currencies: computeBalances(members, list) });
};

module.exports = {
  listMembers,
  addMember,
  removeMember,
  listExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  getBalances,
};
