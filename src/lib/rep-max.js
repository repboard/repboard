/**
 * rep-max.js — rep maxes (1RM, 3RM, 5RM, 10RM) per exercise: the heaviest
 * actual weight lifted for at least N reps. A lift of 100 kg for 5 reps is
 * also a 3RM and a 1RM of 100 kg. Actual lifts only, never an estimate.
 *
 * Pure, with no imports, so the server can load it from here: it imports
 * ../../src/lib/rep-max.js, and the Dockerfile copies this file to that
 * place in the image.
 */

/** The rep counts a rep max is kept for, lightest count first. */
export const REP_MAXES = [1, 3, 5, 10];

/**
 * Fold one lift into `repMax`, in place: `{ [n]: { weight, reps, date } }`
 * for every rep max the lift covers. Heavier wins; on equal weight the
 * earlier date wins; on equal weight and date the most reps wins. No
 * weight, or under one rep, is no rep max. Text numbers count as numbers.
 */
export function foldRepMax(repMax, weight, reps, date) {
  if (!repMax || typeof repMax !== 'object') return;
  const w = Number(weight);
  const r = Number(reps);
  if (!Number.isFinite(w) || w <= 0) return;
  if (!Number.isFinite(r) || r < 1) return;
  for (const n of REP_MAXES) {
    if (r < n) continue;
    const current = repMax[n];
    if (!current) {
      repMax[n] = { weight: w, reps: r, date };
      continue;
    }
    if (w > current.weight) {
      repMax[n] = { weight: w, reps: r, date };
      continue;
    }
    if (w === current.weight) {
      const d = date ?? '';
      const currentDate = current.date ?? '';
      if (d < currentDate || (d === currentDate && r > current.reps)) {
        repMax[n] = { weight: w, reps: r, date };
      }
    }
  }
}

/**
 * Fold one lift into the exercise's 1RM, in place: `record.single` is the
 * heaviest set of exactly one rep, and `record.e1rm` (with `e1rmDate` and
 * `e1rmFrom`, the set it comes from) the best estimate over every set. On
 * equal weight the earlier date stands.
 */
export function foldOneRm(record, weight, reps, date) {
  const w = Number(weight);
  const r = Number(reps);
  if (!record || !(w > 0)) return;
  const earlier = (was) => (date ?? '') < (was ?? '');
  if (r === 1 && (!record.single || w > record.single.weight || (w === record.single.weight && earlier(record.single.date)))) {
    record.single = { weight: w, date };
  }
  const e1rm = r === 1 ? w : Math.round(w * (1 + r / 30));
  if (e1rm > (record.e1rm || 0) || (e1rm === record.e1rm && earlier(record.e1rmDate))) {
    record.e1rm = e1rm;
    record.e1rmDate = date;
    record.e1rmFrom = { weight: w, reps: r };
  }
}

/**
 * The one 1RM to show for a record: the heaviest single lifted, or the best
 * estimate, marked `estimated`, when there is no single or a heavier weight
 * has since been lifted for more reps. Null when there is neither.
 */
export function oneRm(record) {
  if (record?.single && !(record.maxWeight > record.single.weight)) return { ...record.single, estimated: false };
  if (!(record?.e1rm > 0)) return null;
  return { weight: record.e1rm, date: record.e1rmDate || record.date || '', from: record.e1rmFrom || null, estimated: true };
}

// The set-kind and split-reps rules, copied from setKind and setReps in
// server/lib/volume.js (there are no imports here, so they are repeated
// rather than shared). An explicit set type wins; without one, a duration
// is timed, then a distance, then calories, and anything else is a rep set.

const SET_TYPES = ['reps', 'time', 'distance', 'calories'];

function _isRepSet(setType, set) {
  if (SET_TYPES.includes(setType)) return setType === 'reps';
  if (Number(set?.duration_sec) > 0) return false;
  if (Number(set?.distance_m) > 0) return false;
  if (Number(set?.calories) > 0) return false;
  return true;
}

/** The weaker of two sides, a side not given left out, null for neither. */
function _sideReps(l, r) {
  const given = [l, r].filter(v => v != null && v !== '').map(Number).filter(Number.isFinite);
  return given.length ? Math.min(...given) : null;
}

/** A set's reps: the weaker side when it has sides, else `reps` as it is. */
function _setReps(set) {
  if (!set) return undefined;
  return _sideReps(set.reps_l, set.reps_r) ?? set.reps;
}

/** Each completed, non-warmup rep set in `[{ date, set_type?, sets }]`. */
function _eachLift(history, fn) {
  for (const entry of Array.isArray(history) ? history : []) {
    for (const set of Array.isArray(entry?.sets) ? entry.sets : []) {
      if (!set?.completed || set.warmup || !_isRepSet(entry.set_type, set)) continue;
      fn(set.weight, _setReps(set), entry.date);
    }
  }
}

/** Every rep max in an exercise's history. */
export function repMaxesOf(history) {
  const repMax = {};
  _eachLift(history, (weight, reps, date) => foldRepMax(repMax, weight, reps, date));
  return repMax;
}

/** The 1RM to show for an exercise's history (oneRm). */
export function oneRmOf(history) {
  const record = { maxWeight: 0 };
  _eachLift(history, (weight, reps, date) => {
    foldOneRm(record, weight, reps, date);
    record.maxWeight = Math.max(record.maxWeight, Number(weight) || 0);
  });
  return oneRm(record);
}
