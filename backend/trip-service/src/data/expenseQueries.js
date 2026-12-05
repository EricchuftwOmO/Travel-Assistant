const db = require('./db');

// ---- Members: the people on a trip, by name, optionally linked to an account (a shared trip) ----

const MEMBER_COLUMNS = `id, trip_id AS "tripId", name, user_id AS "userId", email, created_at AS "createdAt"`;

const listMembers = async (tripId, client = db) => {
  const { rows } = await client.query(
    `SELECT ${MEMBER_COLUMNS} FROM trip_members WHERE trip_id = $1 ORDER BY id`,
    [tripId]
  );
  return rows;
};

// account: { id, email } from the user service, or null for a name only.
const addMember = async (tripId, name, account = null) => {
  const { rows } = await db.query(
    `INSERT INTO trip_members (trip_id, name, user_id, email) VALUES ($1, $2, $3, $4)
     RETURNING ${MEMBER_COLUMNS}`,
    [tripId, name, account?.id ?? null, account?.email ?? null]
  );
  return rows[0];
};

// Links a member to an account (shares the trip with them), or unlinks it with account = null.
const linkMember = async (tripId, memberId, account) => {
  const { rows } = await db.query(
    `UPDATE trip_members SET user_id = $3, email = $4 WHERE trip_id = $1 AND id = $2
     RETURNING ${MEMBER_COLUMNS}`,
    [tripId, memberId, account?.id ?? null, account?.email ?? null]
  );
  return rows[0] || null;
};

const findMember = async (tripId, memberId) => {
  const { rows } = await db.query(`SELECT ${MEMBER_COLUMNS} FROM trip_members WHERE trip_id = $1 AND id = $2`, [
    tripId,
    memberId,
  ]);
  return rows[0] || null;
};

const deleteMember = async (tripId, memberId) => {
  const { rowCount } = await db.query('DELETE FROM trip_members WHERE trip_id = $1 AND id = $2', [
    tripId,
    memberId,
  ]);
  return rowCount > 0;
};

// ---- Expenses, each with its payer and shares ----

// One row per expense, with the payer's name and the shares as a JSON array (in member order).
const EXPENSE_SELECT = `
  SELECT e.id, e.trip_id AS "tripId", e.title, e.amount::float AS amount, e.currency, e.category,
         e.spent_on AS "spentOn", e.created_at AS "createdAt",
         json_build_object('memberId', e.paid_by, 'name', payer.name) AS "paidBy",
         COALESCE((
           SELECT json_agg(json_build_object('memberId', s.member_id, 'name', m.name, 'amount', s.amount::float)
                           ORDER BY s.member_id)
           FROM expense_shares s JOIN trip_members m ON m.id = s.member_id
           WHERE s.expense_id = e.id
         ), '[]'::json) AS shares
  FROM expenses e
  JOIN trip_members payer ON payer.id = e.paid_by`;

const listExpenses = async (tripId, { category } = {}, client = db) => {
  const params = [tripId];
  let filter = '';
  if (category) {
    params.push(category);
    filter = ` AND e.category = $${params.length}`;
  }
  const { rows } = await client.query(
    `${EXPENSE_SELECT} WHERE e.trip_id = $1${filter} ORDER BY e.spent_on, e.id`,
    params
  );
  return rows;
};

const findExpense = async (tripId, expenseId, client = db) => {
  const { rows } = await client.query(`${EXPENSE_SELECT} WHERE e.trip_id = $1 AND e.id = $2`, [
    tripId,
    expenseId,
  ]);
  return rows[0] || null;
};

const insertShares = async (expenseId, shares, client) => {
  for (const { memberId, amount } of shares) {
    await client.query('INSERT INTO expense_shares (expense_id, member_id, amount) VALUES ($1, $2, $3)', [
      expenseId,
      memberId,
      amount,
    ]);
  }
};

// Call inside a transaction: the expense and its shares are saved together.
const createExpense = async (tripId, fields, shares, client) => {
  const { rows } = await client.query(
    `INSERT INTO expenses (trip_id, paid_by, title, amount, currency, category, spent_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [tripId, fields.paidBy, fields.title, fields.amount, fields.currency, fields.category, fields.spentOn]
  );
  await insertShares(rows[0].id, shares, client);
  return rows[0].id;
};

// Call inside a transaction: replaces the expense and all of its shares. False when it is not on the trip.
const replaceExpense = async (tripId, expenseId, fields, shares, client) => {
  const { rowCount } = await client.query(
    `UPDATE expenses SET paid_by = $3, title = $4, amount = $5, currency = $6, category = $7, spent_on = $8
     WHERE trip_id = $1 AND id = $2`,
    [tripId, expenseId, fields.paidBy, fields.title, fields.amount, fields.currency, fields.category, fields.spentOn]
  );
  if (!rowCount) return false;
  await client.query('DELETE FROM expense_shares WHERE expense_id = $1', [expenseId]);
  await insertShares(expenseId, shares, client);
  return true;
};

const deleteExpense = async (tripId, expenseId) => {
  const { rowCount } = await db.query('DELETE FROM expenses WHERE trip_id = $1 AND id = $2', [tripId, expenseId]);
  return rowCount > 0;
};

module.exports = {
  listMembers,
  addMember,
  linkMember,
  findMember,
  deleteMember,
  listExpenses,
  findExpense,
  createExpense,
  replaceExpense,
  deleteExpense,
};
