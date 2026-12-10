// Where the pre-trip notes chain keeps every answer it validated. The chain's last step (handing the notes to
// the Trip Service as the trip's checklist) reads them back from here by id, so it sends exactly what the code
// checked, never notes the browser could have changed. Each row belongs to the user who asked for it.

const TABLE = `
  CREATE TABLE IF NOT EXISTS trip_notes (
    id         SERIAL PRIMARY KEY,
    user_id    INTEGER NOT NULL,
    trip_id    INTEGER NOT NULL,
    notes      JSONB NOT NULL,
    source     TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    saved_at   TIMESTAMPTZ
  )`;

// Backed by PostgreSQL (llm_db). Creates its table on first use.
async function pgNotesStore(pool) {
    await pool.query(TABLE);
    return {
        async save({ userId, tripId, notes, source }) {
            const { rows } = await pool.query(
                'INSERT INTO trip_notes (user_id, trip_id, notes, source) VALUES ($1, $2, $3, $4) RETURNING id',
                [userId, tripId, JSON.stringify(notes), source]);
            return rows[0].id;
        },
        // The caller's own notes, or null (another user's notes look missing too).
        async find(id, userId) {
            const { rows } = await pool.query(
                'SELECT id, user_id, trip_id, notes, source, saved_at FROM trip_notes WHERE id = $1 AND user_id = $2',
                [id, userId]);
            return rows[0] || null;
        },
        async markSaved(id) {
            await pool.query('UPDATE trip_notes SET saved_at = now() WHERE id = $1', [id]);
        },
    };
}

// The same, in memory (tests).
function memoryNotesStore() {
    const rows = [];
    return {
        rows,
        async save({ userId, tripId, notes, source }) {
            rows.push({ id: rows.length + 1, user_id: userId, trip_id: tripId, notes: structuredClone(notes), source, saved_at: null });
            return rows.length;
        },
        async find(id, userId) {
            return rows.find((r) => r.id === id && r.user_id === userId) || null;
        },
        async markSaved(id) {
            rows.find((r) => r.id === id).saved_at = new Date().toISOString();
        },
    };
}

module.exports = { pgNotesStore, memoryNotesStore };
