/**
 * An exercise's history: every live workout it's in, newest first, with that
 * workout's sets of it. GET /api/workout/history/:exerciseId answers with
 * this, and so does the Diary's Load Workout for last session's weights.
 */
import db from '../db.js';
import { linkRowNames } from './exercise-names.js';

export function exerciseHistory(userId, exerciseId) {
  const rows = userId != null
    ? db.prepare('SELECT * FROM workout_log WHERE user_id = ? AND deleted_at IS NULL ORDER BY date DESC').all(userId)
    : db.prepare('SELECT * FROM workout_log WHERE user_id IS NULL AND deleted_at IS NULL ORDER BY date DESC').all();

  for (const row of rows) row.exercises = JSON.parse(row.exercises || '[]');
  // Entries logged by name only count as the library's exercise of that name (#171).
  linkRowNames(rows, userId);
  const history = [];
  for (const row of rows) {
    const exercises = row.exercises;
    const match = exercises.find(e => Number(e?.exercise_id) === exerciseId);
    if (match) {
      history.push({
        date: row.date, sets: match.sets || [], notes: match.notes,
        ...(match.set_type ? { set_type: match.set_type } : {}),
        // The unit a distance entry was shown in (issue #119).
        ...(match.distance_unit ? { distance_unit: match.distance_unit } : {}),
      });
    }
  }
  return history;
}
