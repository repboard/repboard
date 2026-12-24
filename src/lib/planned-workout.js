/**
 * planned-workout.js: sets still to do in a workout, and logging a done set
 * into them (issue #140); exercises saved by name only; warm-up ramps.
 *
 * Two copies, kept byte for byte the same: src/lib/planned-workout.js (the
 * Diary and Trace's log_set, in the browser and the phone app) and
 * server/lib/planned-workout.js (log_set over MCP and /api/v1). Change both;
 * scripts/planned-workout.test.js checks they are the same file and runs them
 * through the same cases. No imports, so it runs unchanged in the browser,
 * the phone's web view and Node.
 */

/**
 * Parse a typed duration to whole seconds. Returns null for anything that
 * isn't one.
 *
 * Bare digits fill from the right like a microwave or a phone timer: the last
 * two digits are seconds and anything before them is minutes. That is what
 * the set row's number pad produces, and it avoids making anyone convert
 * "2 minutes" into 120.
 *
 *   "45"   -> 45      "130" -> 90 (1:30)     "200" -> 120 (2:00)
 *   "90"   -> 90      overflowing seconds carry, as on a microwave
 *   "1:30" -> 90      "0:90" -> 90           "1:02:05" -> 3725
 *   "45s"  -> 45      "2m" / "2min" -> 120   "1m30s" -> 90
 */
export function parseDuration(input) {
  if (input == null) return null;
  const str = String(input).trim().toLowerCase();
  if (!str) return null;
  // m:ss. Seconds may overflow ("0:90"), because that is exactly what the
  // digit mask shows mid-typing and the two must read the same.
  if (/^\d+:\d{1,2}$/.test(str)) {
    const [m, sec] = str.split(':').map(Number);
    const total = m * 60 + sec;
    return total > 0 ? total : null;
  }
  if (/^\d+:\d{1,2}:\d{1,2}$/.test(str)) {
    const parts = str.split(':').map(Number);
    if (parts.slice(1).some(p => p >= 60)) return null;
    const total = parts[0] * 3600 + parts[1] * 60 + parts[2];
    return total > 0 ? total : null;
  }
  if (/^\d+$/.test(str)) {
    const n = Number(str);
    const total = Math.floor(n / 100) * 60 + (n % 100);
    return total > 0 ? total : null;
  }
  const m = str.match(/^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours))?\s*(?:(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes))?\s*(?:(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds))?$/);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  const sec = Math.round((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0));
  return sec > 0 ? sec : null;
}

/**
 * The most recent session in an exercise's history (newest first, as
 * GET /api/workout/history/:id returns it) with at least one completed
 * working set. History also lists sessions where the exercise was added but
 * nothing was ticked, such as today's unfinished workout, so the first entry
 * isn't necessarily the last completed session (issue #103).
 *
 * Returns { ...entry, completed, working }: every completed set (the Last
 * Time row shows these, warm-ups included) and the completed working sets
 * (what auto-fill copies, since a warm-up weight is not a working weight).
 * Null when there is no such session.
 *
 * `before` is the diary's date. History includes that day, so the session
 * being logged came back as its own "last time" once a set was ticked, and a
 * day viewed in the past compared itself with later ones. Only days before it
 * count; the PR badges and celebrations leave
 * the day out too, so a second session the same day is not "last time" either.
 */
export function lastCompletedSession(history, { before } = {}) {
  for (const entry of history || []) {
    if (before && !(typeof entry?.date === 'string' && entry.date < before)) continue;
    const completed = (entry?.sets || []).filter(s => s?.completed);
    const working = completed.filter(s => !s.warmup);
    if (working.length) return { ...entry, completed, working };
  }
  return null;
}

/**
 * Exercises saved by name only, with no id (#171): those in workouts
 * logged from LiftTrace's starter programs before it linked them. Each such
 * name stands for one library exercise, the same everywhere that reads a
 * workout (history, the Last row, Auto-Fill, statistics, records): the one
 * named the same, case and accents aside (`fold`, foldText), your own before
 * a catalog's, then the lowest id. `library`: the exercises you see, as
 * GET /api/exercises lists them.
 */
export function nameIndex(library, fold) {
  const rank = (e) => [e?.is_global ? 1 : 0, Number(e?.id) > 0 ? 0 : 1, Math.abs(Number(e?.id))];
  const sorted = [...(library || [])].filter(e => e && e.id != null && e.name)
    .sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  const ids = new Map();
  for (const e of sorted) {
    const key = fold(String(e.name).trim());
    if (key && !ids.has(key)) ids.set(key, Number(e.id));
  }
  return ids;
}

/** `exercises` with each name-only one given its id from `index` (nameIndex); the rest as they were. */
export function withNameIds(exercises, index, fold) {
  if (!Array.isArray(exercises)) return exercises;
  return exercises.map(ex => {
    if (!ex || typeof ex !== 'object' || (ex.exercise_id != null && ex.exercise_id !== '') || !ex.exercise_name) return ex;
    const id = index.get(fold(String(ex.exercise_name).trim()));
    return id == null ? ex : { ...ex, exercise_id: id };
  });
}

/** The empty barbell: 20 kg, or 15 kg when the profile says female (45 and 35 lb). */
export function barWeight(unit = 'lbs', gender = null) {
  if (unit === 'kg') return gender === 'female' ? 15 : 20;
  return gender === 'female' ? 35 : 45;
}

/**
 * Generate a reasonable warm-up progression from a working weight.
 * Classic 5-step ramp: bar x 8, 50% x 5, 70% x 3, 85% x 2, then the working set.
 * Returns only the warm-up sets (up to 4); caller appends working sets.
 * If the working weight is at or below the empty bar, returns [] (no warm-up
 * needed for bodyweight / light accessory work).
 *
 * Each step is rounded to the plate step (2.5 kg / 5 lbs) and kept only when
 * it is heavier than the set before it and lighter than the working weight,
 * so the ramp only ever climbs, never repeats a weight and never drops below
 * the bar. A light load gets fewer steps (25 kg: bar x 8, 22.5 x 2), not a
 * ramp that goes down.
 */
export function generateWarmupSets(workingWeight, unit = 'lbs', gender = null) {
  const W = parseFloat(workingWeight) || 0;
  const bar = barWeight(unit, gender);
  const step = unit === 'kg' ? 2.5 : 5;
  const roundTo = (n) => Math.round(n / step) * step;
  if (W <= bar) return [];
  const base = { completed: false, warmup: true, notes: '' };
  const sets = [{ ...base, weight: bar, reps: 8 }];
  let last = bar;
  for (const [pct, reps] of [[0.5, 5], [0.7, 3], [0.85, 2]]) {
    const weight = roundTo(W * pct);
    if (weight > last && weight < W) {
      sets.push({ ...base, weight, reps });
      last = weight;
    }
  }
  return sets;
}

// Distances (issue #119) are kept in meters and shown in a unit: meters or
// yards for a rower, sled or carry, kilometers or miles for a run or a ride,
// following the account's weight unit (lbs reads as imperial).
export const METERS_PER = { m: 1, km: 1000, yd: 0.9144, mi: 1609.344 };
const LONG_DISTANCE_BY_NAME = new Set([
  'running treadmill', 'jogging treadmill', 'walking treadmill', 'trail running walking',
  'run', 'running', 'bicycling', 'cycling',
]);
export const exerciseNameKey = (name) => String(name || '').toLowerCase().replace(/[’'`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export function defaultDistanceUnit(name, imperial = false) {
  const long = LONG_DISTANCE_BY_NAME.has(exerciseNameKey(name));
  if (imperial) return long ? 'mi' : 'yd';
  return long ? 'km' : 'm';
}

/**
 * Log one set into an exercise's sets. A done set goes into the first set
 * still to do of the same kind (a warm-up into a planned warm-up, a working
 * set into a planned working set), as ticking it in the Diary would: what
 * was sent replaces what was planned, and anything not sent (the weight,
 * say) stays as planned. With no such set, or a set sent as not done,
 * `added` goes after the others, as before.
 *
 *   sent   { reps, weight, duration_sec, duration_l_sec, duration_r_sec,
 *          distance_m, calories, rpe, warmup, completed }, each
 *          undefined (or null) when not sent; a hold per side (issue #143)
 *          sends both sides and duration_sec, the shorter one
 *   added  the whole set to add when there's nothing to fill
 *   at     when it was done (ISO), kept on a filled set as completedAt: the
 *          merge (server/lib/workout-merge.js) then keeps it over a copy
 *          saved from before it that doesn't say what it changed (an older
 *          app, a phone's queued edit), which would otherwise untick it.
 *          A copy that has it carries it along, so later edits still win.
 *
 * Returns { sets (a new array), index, filled }.
 */
export function logIntoSets(sets, sent, added, { at = null } = {}) {
  const list = Array.isArray(sets) ? sets.slice() : [];
  const given = (v) => v !== undefined && v !== null;
  const index = sent.completed !== false
    ? list.findIndex(s => s && typeof s === 'object' && !s.completed && !!s.warmup === !!sent.warmup)
    : -1;
  if (index < 0) {
    list.push(added);
    return { sets: list, index: list.length - 1, filled: false };
  }
  const set = { ...list[index], completed: true };
  if (given(sent.weight)) set.weight = sent.weight;
  if (given(sent.duration_sec)) {
    set.duration_sec = sent.duration_sec;
    // One time says nothing about each side's, as with reps below.
    delete set.duration_l_sec;
    delete set.duration_r_sec;
  }
  if (given(sent.duration_l_sec) && given(sent.duration_r_sec)) {
    set.duration_l_sec = sent.duration_l_sec;
    set.duration_r_sec = sent.duration_r_sec;
  }
  if (given(sent.distance_m)) set.distance_m = sent.distance_m;
  if (given(sent.calories)) set.calories = sent.calories;
  if (given(sent.reps)) {
    set.reps = sent.reps;
    // A left/right target says nothing about the reps done.
    delete set.reps_l;
    delete set.reps_r;
  }
  if (given(sent.rpe)) set.rpe = sent.rpe;
  if (at) set.completedAt = at;
  if (set.weight == null) set.weight = 0;
  if (set.reps == null) set.reps = 0;
  list[index] = set;
  return { sets: list, index, filled: true };
}
