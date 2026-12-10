const db = require('./db');

const TRIP_COLUMNS = `id, owner_id AS "ownerId", title, destination,
  start_date AS "startDate", end_date AS "endDate", created_at AS "createdAt"`;

// A trip is readable by its owner and by members the owner linked to an account (a shared trip).
// p is the SQL parameter holding the user's id.
const readableBy = (p) => `(trips.owner_id = ${p} OR EXISTS (
  SELECT 1 FROM trip_members m WHERE m.trip_id = trips.id AND m.user_id = ${p}))`;
const roleOf = (p) => `CASE WHEN trips.owner_id = ${p} THEN 'owner' ELSE 'member' END AS role`;

// Treat % and _ in the search text as literal characters, not ILIKE wildcards.
const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

const createTrip = async (ownerId, { title, destination, startDate, endDate }, client = db) => {
  const { rows } = await client.query(
    `INSERT INTO trips (owner_id, title, destination, start_date, end_date)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${TRIP_COLUMNS}, 'owner' AS role`,
    [ownerId, title, destination, startDate, endDate]
  );
  return rows[0];
};

// The user's own trips and the trips shared with them.
const listTrips = async (userId, { search, status }) => {
  const conditions = [readableBy('$1')];
  const params = [userId];

  if (search) {
    params.push(`%${escapeLike(search)}%`);
    conditions.push(`title ILIKE $${params.length}`);
  }
  // A trip in progress counts as upcoming until its last day has passed.
  if (status === 'upcoming') conditions.push('end_date >= CURRENT_DATE');
  if (status === 'past') conditions.push('end_date < CURRENT_DATE');

  const { rows } = await db.query(
    `SELECT ${TRIP_COLUMNS}, ${roleOf('$1')} FROM trips
     WHERE ${conditions.join(' AND ')}
     ORDER BY start_date, id`,
    params
  );
  return rows;
};

// A trip the user owns or that was shared with them, with their role; null for anyone else's trip.
const findAccessibleTrip = async (id, userId) => {
  const { rows } = await db.query(
    `SELECT ${TRIP_COLUMNS}, ${roleOf('$2')} FROM trips WHERE id = $1 AND ${readableBy('$2')}`,
    [id, userId]
  );
  return rows[0] || null;
};

// Of the given trip ids, the ones the user may read, in the order given (for the batch reads).
const readableTripIds = async (ids, userId) => {
  const { rows } = await db.query(
    `SELECT id FROM trips WHERE id = ANY($1::int[]) AND ${readableBy('$2')}`,
    [ids, userId]
  );
  const readable = new Set(rows.map((r) => r.id));
  return ids.filter((id) => readable.has(id));
};

// The lookups below are scoped by owner_id: only the owner changes or deletes a trip.
const findTrip = async (id, ownerId) => {
  const { rows } = await db.query(
    `SELECT ${TRIP_COLUMNS} FROM trips WHERE id = $1 AND owner_id = $2`,
    [id, ownerId]
  );
  return rows[0] || null;
};

const updateTrip = async (
  id,
  ownerId,
  { title, destination, startDate, endDate },
  client = db
) => {
  const { rows } = await client.query(
    `UPDATE trips
     SET title = $3, destination = $4, start_date = $5, end_date = $6
     WHERE id = $1 AND owner_id = $2
     RETURNING ${TRIP_COLUMNS}, 'owner' AS role`,
    [id, ownerId, title, destination, startDate, endDate]
  );
  return rows[0] || null;
};

const deleteTrip = async (id, ownerId) => {
  const { rowCount } = await db.query(
    'DELETE FROM trips WHERE id = $1 AND owner_id = $2',
    [id, ownerId]
  );
  return rowCount > 0;
};

// Removes every trip of a user (their days, places and flights cascade).
// Called when the user service deletes the account.
const deleteTripsByOwner = async (ownerId, client = db) => {
  const { rowCount } = await client.query('DELETE FROM trips WHERE owner_id = $1', [ownerId]);
  return rowCount;
};

// When an account is deleted, the trips shared with it stay with their owners: the person stays on them by
// name (their expenses still count), but the link to the account is removed.
const unlinkAccount = async (userId, client = db) => {
  const { rowCount } = await client.query(
    'UPDATE trip_members SET user_id = NULL, email = NULL WHERE user_id = $1',
    [userId]
  );
  return rowCount;
};

module.exports = {
  createTrip,
  listTrips,
  findAccessibleTrip,
  readableTripIds,
  findTrip,
  updateTrip,
  deleteTrip,
  deleteTripsByOwner,
  unlinkAccount,
};
