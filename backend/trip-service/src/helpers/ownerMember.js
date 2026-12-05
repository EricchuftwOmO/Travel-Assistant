// The trip owner is always one of the people sharing the costs, linked to their account. New trips get the
// owner when they are created; older trips the first time their people or balances are read (the person
// with the owner's name, added by hand before, is linked instead of adding a second one).
// Best effort: when the user service cannot say the owner's name, it is tried again on the next read.

const { findAccountById } = require('./userClient');
const { planOwnerMember } = require('./expenses');
const expenses = require('../data/expenseQueries');

const UNIQUE_VIOLATION = '23505';

const ensureOwnerMember = async (trip) => {
  const members = await expenses.listMembers(trip.id);
  if (members.some((m) => m.userId === trip.ownerId)) return;

  let account;
  try {
    account = await findAccountById(trip.ownerId);
  } catch (err) {
    console.warn(`Could not add the owner to trip ${trip.id}: ${err.message}`);
    return;
  }
  if (!account) return;

  const plan = planOwnerMember(members, account);
  try {
    if (plan.action === 'link') await expenses.linkMember(trip.id, plan.memberId, account);
    if (plan.action === 'add') await expenses.addMember(trip.id, plan.name, account);
  } catch (err) {
    if (err.code !== UNIQUE_VIOLATION) throw err; // otherwise a request running at the same time added them
  }
};

// The owner's own row: it can be neither removed nor given to another account.
const isOwnerMember = (trip, member) => member.userId != null && member.userId === trip.ownerId;

module.exports = { ensureOwnerMember, isOwnerMember };
