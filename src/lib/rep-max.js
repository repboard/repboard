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

/**
 * Every rep max in an exercise's history, `[{ date, set_type?, sets }]`.
 * Only completed, non-warmup rep sets count.
 */
export function repMaxesOf(history) {
  const repMax = {};
  if (!Array.isArray(history)) return repMax;
  for (const entry of history) {
    if (!entry || !Array.isArray(entry.sets)) continue;
    for (const set of entry.sets) {
      if (!set?.completed || set.warmup) continue;
      if (!_isRepSet(entry.set_type, set)) continue;
      foldRepMax(repMax, set.weight, _setReps(set), entry.date);
    }
  }
  return repMax;
}
