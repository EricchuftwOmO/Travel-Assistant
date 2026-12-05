// Shared expenses on a trip: the people on the trip (members), what each of them paid (expenses, split
// into shares), and who owes whom (balances). The owner and members linked to an account (a shared trip)
// can read everything and manage expenses; only the owner adds, removes, links or unlinks people.
// The owner is always one of the people, linked to their account (see helpers/ownerMember.js).

const ApiError = require('../helpers/ApiError');
const {
  validateTripId,
  validateMember,
  validateMemberLink,
  validateMemberId,
  validateExpense,
  validateExpenseId,
  validateExpenseFilters,
} = require('../helpers/validators');
const { splitEvenly, toCents, toAmount, computeBalances } = require('../helpers/expenses');
const { withTransaction } = require('../data/db');
const { readableTrip, ownTrip } = require('../helpers/tripAccess');
const { findAccountByEmail } = require('../helpers/userClient');
const { ensureOwnerMember, isOwnerMember } = require('../helpers/ownerMember');
const expenses = require('../data/expenseQueries');

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

// Another user's trip gets the same 404 as a missing one; a member gets 403 for the owner's actions.
const findTripOrFail = (req) => readableTrip(validateTripId(req), req.user.id);
const findOwnTripOrFail = (req) => ownTrip(validateTripId(req), req.user.id);

// The trip, with its owner among its people (added on first use for trips made before that).
const withOwner = async (trip) => {
  await ensureOwnerMember(trip);
  return trip;
};

const ownerConflict = (message) => new ApiError(409, message);

// The account behind an email, or 400 when nobody uses it.
const findAccountOrFail = async (email) => {
  const account = await findAccountByEmail(email);
  if (!account) {
    throw new ApiError(400, 'Request validation failed', ['email: no Travel Assistant account uses this email']);
  }
  return account;
};

const memberConflict = (name) => (err) => {
  if (err.code === UNIQUE_VIOLATION) {
    if (err.constraint === 'trip_members_trip_user_key') {
      throw new ApiError(409, 'That account is already on this trip');
    }
    throw new ApiError(409, `${name} is already on this trip`);
  }
  throw err;
};

// ---- Members ----

const listMembers = async (req, res) => {
  const trip = await withOwner(await findTripOrFail(req));
  const results = await expenses.listMembers(trip.id);
  res.status(200).set('X-Total-Count', String(results.length)).json(results);
};

// With an email, the member is linked to that account, which shares the trip with them.
const addMember = async (req, res) => {
  const { name, email } = validateMember(req);
  const trip = await withOwner(await findOwnTripOrFail(req));
  const account = email ? await findAccountOrFail(email) : null;
  const memberName = name || account.name;
  const member = await expenses.addMember(trip.id, memberName, account).catch(memberConflict(memberName));
  res.status(201).location(`/api/trips/${trip.id}/members/${member.id}`).json(member);
};

// Shares the trip with an account through this member ({ email }), or stops sharing ({ email: null }).
const linkMember = async (req, res) => {
  const memberId = validateMemberId(req);
  const { email } = validateMemberLink(req);
  const trip = await withOwner(await findOwnTripOrFail(req));
  const current = await expenses.findMember(trip.id, memberId);
  if (!current) throw new ApiError(404, 'Member not found on this trip');
  if (isOwnerMember(trip, current)) throw ownerConflict("The trip owner's own account can't be changed");
  const account = email ? await findAccountOrFail(email) : null;
  const member = await expenses.linkMember(trip.id, memberId, account).catch(memberConflict('This member'));
  if (!member) throw new ApiError(404, 'Member not found on this trip');
  res.status(200).json(member);
};

const removeMember = async (req, res) => {
  const memberId = validateMemberId(req);
  const trip = await findOwnTripOrFail(req);
  const member = await expenses.findMember(trip.id, memberId);
  if (!member) throw new ApiError(404, 'Member not found on this trip');
  if (isOwnerMember(trip, member)) throw ownerConflict("The trip owner can't be removed from their own trip");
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
  const trip = await withOwner(await findTripOrFail(req));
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
  const trip = await withOwner(await findTripOrFail(req));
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
  const trip = await withOwner(await findTripOrFail(req));
  const [members, list] = await Promise.all([expenses.listMembers(trip.id), expenses.listExpenses(trip.id)]);
  res.status(200).json({ tripId: trip.id, currencies: computeBalances(members, list) });
};

module.exports = {
  listMembers,
  addMember,
  linkMember,
  removeMember,
  listExpenses,
  getExpense,
  createExpense,
  updateExpense,
  deleteExpense,
  getBalances,
};
