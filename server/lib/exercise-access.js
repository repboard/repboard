/**
 * exercise-access.js: which exercises an account may log, and an id from a
 * request read as one number.
 */
import db from '../db.js';

/** An id from a request as a positive whole number, or null. Checked and
 *  stored as this one value: SQLite stores "4.0e1" as 40 where parseInt
 *  reads 4, so checking one form and storing another let a write through
 *  to a row the check never looked at. */
export function toId(v) {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v > 0 ? v : null;
  if (typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v)) return Number(v);
  return null;
}

/**
 * The exercises a saved workout names, each id kept only where this account
 * has business with it. A workout made offline on a phone used to go up
 * carrying the phone's own ids, which name whatever row the server has under
 * that number, often another account's. An id the workout already had stays,
 * so editing an old session never strips it. Anything else becomes null, as
 * an unknown id would. Undefined for anything but a list.
 */
export function cleanExerciseIds(userId, exercises, existing = null) {
  if (!Array.isArray(exercises)) return undefined;
  const had = new Set();
  try {
    for (const e of JSON.parse(existing?.exercises || '[]')) if (e?.exercise_id != null) had.add(Number(e.exercise_id));
  } catch { /* unreadable: nothing kept on trust */ }
  const seen = new Map();
  const ok = (id) => {
    if (!seen.has(id)) seen.set(id, had.has(id) || exerciseUsable(id, userId));
    return seen.get(id);
  };
  return exercises.map(e => {
    if (!e || typeof e !== 'object' || e.exercise_id == null) return e;
    const id = toId(e.exercise_id);
    return { ...e, exercise_id: id && ok(id) ? id : null };
  });
}

/**
 * An exercise this account may log: the shared catalog, its own, or one
 * already in its own history (a workout repeated from the past). One
 * deleted since is still a fair reference (history keeps its id); a number
 * the server never handed out is not.
 */
export function exerciseUsable(id, userId) {
  const row = db.prepare('SELECT is_global, created_by FROM exercises WHERE id = ?').get(id);
  if (!row) {
    const seq = db.prepare(`SELECT seq FROM sqlite_sequence WHERE name = 'exercises'`).get()?.seq ?? 0;
    return id <= seq;
  }
  if (userId == null || Number(row.is_global) === 1) return true;
  if (row.created_by != null && Number(row.created_by) === Number(userId)) return true;
  const named = (col) => `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(${col}) AND json_type(${col}) = 'array' THEN ${col} ELSE '[]' END) je
                                  WHERE CAST(json_extract(je.value, '$.exercise_id') AS INTEGER) = ?)`;
  return !!db.prepare(
    `SELECT 1 FROM workout_log w WHERE w.user_id = ? AND ${named('w.exercises')} LIMIT 1`
  ).get(userId, id);
}
