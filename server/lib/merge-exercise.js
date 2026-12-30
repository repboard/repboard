/**
 * Merge one exercise into another: the same lift logged under two names
 * (imported as "Barbell Hang Power Clean", picked from the library as
 * "Hang Power Clean") becomes one, with one history and one set of records.
 *
 * Only this account's workouts change; the library is shared. The exercise
 * left behind goes if it is this account's own, or an unused one from a
 * library RepBoard no longer offers (clearOldLibraries).
 */
import db from '../db.js';
import { clearOldLibraries } from '../exercise-sources/index.js';
import { canChangeExercise } from './exercise-owner.js';
import { exerciseUsable, toId } from './exercise-access.js';
import { libraryNameIndex } from './exercise-names.js';
import { withNameIds } from './planned-workout.js';
import { foldText } from './search-text.js';
import { stampTimes } from './field-sync.js';
import { ensureExerciseUuids } from './workout-merge.js';

export function mergeExercise(userId, fromSent, intoSent) {
  const u = userId ?? null;
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const fromId = toId(fromSent), intoId = toId(intoSent);
  const from = fromId && db.prepare('SELECT * FROM exercises WHERE id = ?').get(fromId);
  const into = intoId && db.prepare('SELECT * FROM exercises WHERE id = ? AND deleted_at IS NULL').get(intoId);
  if (!from || !exerciseUsable(fromId, u)) fail(404, 'Exercise not found');
  if (!into || !(Number(into.is_global) === 1 || canChangeExercise(into, u))) fail(404, 'Exercise to merge into not found');
  if (fromId === intoId) fail(400, 'Choose another exercise to merge into');

  return db.transaction(() => {
    const now = Date.now(), at = new Date(now).toISOString();
    // An entry saved by name only belongs to the exercise its history shows
    // it under (exercise-names.js), so it moves with it.
    const index = libraryNameIndex(u);
    const save = db.prepare('UPDATE workout_log SET exercises = ?, field_times = ? WHERE id = ?');
    let workouts = 0;
    for (const row of db.prepare('SELECT id, exercises, field_times, deleted_at FROM workout_log WHERE user_id IS ?').all(u)) {
      let list;
      try { list = JSON.parse(row.exercises || '[]'); } catch { continue; }
      if (!Array.isArray(list)) continue;
      const linked = withNameIds(list, index, foldText);
      if (!linked.some(ex => toId(ex?.exercise_id) === fromId)) continue;
      const next = ensureExerciseUuids(list).map((ex, i) => {
        if (toId(linked[i]?.exercise_id) !== fromId) return ex;
        return {
          ...ex,
          // One arm or both was the old exercise's to say: said on the entry
          // now, so the volume lifted stays what it was.
          ...(!ex.load_type && (from.load_type || 'bilateral') !== (into.load_type || 'bilateral') ? { load_type: from.load_type || 'bilateral' } : {}),
          exercise_id: intoId,
          exercise_name: into.name,
          updatedAt: at, // kept over an older copy saved later (workout-merge.js)
        };
      });
      save.run(JSON.stringify(next), JSON.stringify(stampTimes(row.field_times, ['exercises'], now)), row.id);
      if (!row.deleted_at) workouts++;
    }

    if (canChangeExercise(from, u)) db.prepare('DELETE FROM exercises WHERE id = ?').run(fromId);
    else clearOldLibraries();
    const removed = !db.prepare('SELECT 1 FROM exercises WHERE id = ? AND deleted_at IS NULL').get(fromId);
    return { ok: true, workouts, removed, into: { id: intoId, name: into.name } };
  })();
}
