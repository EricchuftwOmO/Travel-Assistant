const db = require('./db');

const ITEM_COLUMNS = `id, trip_id AS "tripId", category, priority, title, detail, day_number AS "day", done,
  created_at AS "createdAt"`;

// Open items first, then the most important, then in the order they were saved.
const ORDER = `done, CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id`;

const listItems = async (tripId) => {
  const { rows } = await db.query(
    `SELECT ${ITEM_COLUMNS} FROM trip_checklist_items WHERE trip_id = $1 ORDER BY ${ORDER}`,
    [tripId]
  );
  return rows;
};

// Adds the items in one statement. A title the trip already has (any case) is skipped, so saving the same
// notes twice adds nothing. Returns the items that were added.
const addItems = async (tripId, items) => {
  const { rows } = await db.query(
    `INSERT INTO trip_checklist_items (trip_id, category, priority, title, detail, day_number)
     SELECT $1, i.category, i.priority, i.title, i.detail, i.day
     FROM jsonb_to_recordset($2::jsonb) AS i(category TEXT, priority TEXT, title TEXT, detail TEXT, day INTEGER)
     ON CONFLICT (trip_id, lower(title)) DO NOTHING
     RETURNING ${ITEM_COLUMNS}`,
    [tripId, JSON.stringify(items)]
  );
  return rows;
};

const setDone = async (tripId, id, done) => {
  const { rows } = await db.query(
    `UPDATE trip_checklist_items SET done = $3 WHERE trip_id = $1 AND id = $2 RETURNING ${ITEM_COLUMNS}`,
    [tripId, id, done]
  );
  return rows[0] || null;
};

const deleteItem = async (tripId, id) => {
  const { rowCount } = await db.query('DELETE FROM trip_checklist_items WHERE trip_id = $1 AND id = $2', [tripId, id]);
  return rowCount > 0;
};

module.exports = { listItems, addItems, setDone, deleteItem };
