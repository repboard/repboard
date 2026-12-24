/**
 * log-entry.js: when a set in the Diary counts.
 *
 * A workout is logged after it is done, so there is nothing to tick off: a
 * set counts as soon as it is entered. Two kinds of set are on screen
 * without having been entered, and wait for the workout to be saved:
 *   - one filled in from last time, until its numbers are changed;
 *   - every set of a planned exercise (one loaded from another workout, or
 *     added to a day ahead), whatever is changed in it, so a plan never
 *     counts early.
 * `completed` on the set stays the one thing statistics, records and the
 * API read.
 */
import { setKind, setReps } from './workout.js';

const FIELD = { time: 'duration_sec', distance: 'distance_m', calories: 'calories' };
// What typing in a row changes. The set's number and note say nothing about
// whether it was done.
const ENTERED = ['weight', 'reps', 'reps_l', 'reps_r', 'duration_sec', 'duration_l_sec', 'duration_r_sec',
  'distance_m', 'calories', 'rpe'];

/** Whether a set says how much was done: reps, a time, a distance or calories. */
export function hasAmount(exercise, set) {
  const field = FIELD[setKind(exercise, set)];
  return Number(field ? set?.[field] : setReps(set)) > 0;
}

const _changed = (a, b) => ENTERED.some(f => (a?.[f] ?? null) !== (b?.[f] ?? null));

// The set as it was: by uuid, else the very same object (an edit keeps the
// others as they are), else by place when no set was added or removed.
function _before(oldSets, set, i, sameLength) {
  if (set?.uuid) {
    const hit = oldSets.find(o => o?.uuid === set.uuid);
    if (hit) return hit;
  }
  if (oldSets.includes(set)) return set;
  return sameLength && !oldSets[i]?.uuid ? oldSets[i] : undefined;
}

/** `next`, an exercise as just edited from `old`, with each set entered by that edit counted. */
export function enterSets(old, next, { future = false } = {}) {
  if (future || next?.planned || !Array.isArray(next?.sets)) return next;
  const oldSets = old?.sets || [];
  const sameLength = oldSets.length === next.sets.length;
  const sets = [];
  next.sets.forEach((set, i) => {
    const was = _before(oldSets, set, i, sameLength);
    let done = !!set.completed;
    if (was) {
      if (_changed(was, set)) done = hasAmount(next, set);
    } else if (!done) {
      // Added: it repeats the set above it, so it counts when that one does.
      const above = sets[i - 1];
      done = !!above?.completed && !!above.warmup === !!set.warmup && hasAmount(next, set);
    }
    sets.push(done === !!set.completed ? set : { ...set, completed: done });
  });
  return { ...next, sets };
}

/** A workout as saved: every set that says how much was done counts, and nothing is planned any more. */
export function saveAll(exercises) {
  return (exercises || []).map(ex => ({
    ...ex,
    // false, not gone: a save merges into the stored exercise, which would keep it.
    ...(ex.planned ? { planned: false } : {}),
    sets: (ex.sets || []).map(s => (s.completed || !hasAmount(ex, s) ? s : { ...s, completed: true })),
  }));
}

/** Whether saving would count anything more. */
export function hasUnsaved(exercises) {
  return (exercises || []).some(ex => (ex.sets || []).some(s => !s.completed && hasAmount(ex, s)));
}

/** Whether there is anything to save at all. */
export function hasEntries(exercises) {
  return (exercises || []).some(ex => (ex.sets || []).some(s => hasAmount(ex, s)));
}
