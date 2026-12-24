// The exercise libraries earlier versions could import. Only the Free
// Exercise DB is offered now, so one lift isn't listed under four names;
// their unused exercises are cleared where it is in place
// (server/exercise-sources/index.js, src/lib/api-native.js).
export const OLD_SOURCES = ['wger', 'exercisedb', 'exercisedb-oss'];

/**
 * Exercise ids still in use, so clearing a library never takes one a workout
 * points at: every exercise_id in workouts, and every number in a setting
 * (favorites, per-exercise load types). Counting too many only keeps a row.
 *
 * @param {{ exerciseBlobs?: string[], settingValues?: string[] }} sources
 * @returns {Set<number>}
 */
export function referencedExerciseIds({ exerciseBlobs = [], settingValues = [] } = {}) {
  const ids = new Set();
  const num = (v) => {
    const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN);
    if (Number.isInteger(n)) ids.add(n);
  };
  const parse = (b) => { try { return JSON.parse(b); } catch { return b; } };
  for (const b of exerciseBlobs) {
    const list = b == null ? null : parse(b);
    if (!Array.isArray(list)) continue;
    for (const ex of list) if (ex && typeof ex === 'object') num(ex.exercise_id);
  }
  const walk = (v) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { num(k); walk(x); }
    else num(v);
  };
  for (const b of settingValues) if (b != null) walk(parse(b));
  return ids;
}
