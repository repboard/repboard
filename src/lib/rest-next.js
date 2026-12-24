/**
 * rest-next.js: what you lift after this rest, for the rest bar.
 *
 * The Diary's rule for who is next (Diary.svelte updateExercise): the same
 * exercise again, or in a superset the first exercise of the group, because
 * the next round starts at the top. Rounds go by a set's optional `number`,
 * so a pairing can be uneven: the next round is the earliest one with a set
 * still to do, and an exercise that sits that round out is passed over. When the exercise, or the whole
 * group, has nothing left, the next is the first exercise after it in the
 * session with a working set to do: that is the hand-off to the next lift.
 * With no set left to do anywhere, a lift added without sets yet is next
 * (`noSets`, named only); with none of those either, nothing is.
 *
 * Pure, so it is tested on its own (scripts/rest-timer.test.js).
 */
import { isTimedSet, setKind, holdSides, fmtWeight, fmtSetDuration, fmtDistance, fmtCalories, defaultDistanceUnit, DISTANCE_UNITS, lastCompletedSession } from './workout.js';

const inSuperset = (ex) => ex?.superset_id != null && Number(ex?.superset_size) > 1;

/** Working sets, each with the number it goes by: its own, or its place. */
function numbered(ex) {
  let auto = 0;
  return (ex?.sets || []).filter(s => s && !s.warmup).map(s => {
    auto += 1;
    return { set: s, number: s.number != null ? Number(s.number) : auto };
  });
}

/** The group an exercise belongs to, in session order (just it when standalone). */
function groupOf(exercises, idx) {
  const ex = exercises[idx];
  if (!inSuperset(ex)) return [idx];
  const out = [];
  exercises.forEach((e, i) => { if (inSuperset(e) && e.superset_id === ex.superset_id) out.push(i); });
  return out.length ? out : [idx];
}

/** What a set says about itself, for the notification. */
function describe(ex, set, extra) {
  return {
    exerciseId: ex.exercise_id ?? null,
    name: ex.exercise_name || '',
    superset: inSuperset(ex),
    weight: Number(set.weight) || 0,
    reps: Number(set.reps) || 0,
    repsL: set.reps_l != null ? Number(set.reps_l) || 0 : null,
    repsR: set.reps_r != null ? Number(set.reps_r) || 0 : null,
    durationSec: Number(set.duration_sec) || 0,
    // A hold timed per side (issue #143), as split reps are shown.
    ...(holdSides(set) ? { durationL: holdSides(set).l, durationR: holdSides(set).r } : {}),
    timed: isTimedSet(ex, set),
    // Distance and calorie sets (issue #119).
    kind: setKind(ex, set),
    distanceM: Number(set.distance_m) || 0,
    calories: Number(set.calories) || 0,
    // The entry's own unit; without one setWords picks the default by name.
    distanceUnit: DISTANCE_UNITS[ex.distance_unit] ? ex.distance_unit : null,
    ...extra,
  };
}

/**
 * The next set in a group: the earliest round with work left, and in it the
 * first exercise of the group. A standalone exercise with a warm-up still to
 * do is next for that warm-up (a warm-up is not part of any round).
 */
function nextInGroup(exercises, members) {
  if (members.length === 1) {
    const ex = exercises[members[0]];
    const first = (ex?.sets || []).find(s => s && !s.completed);
    if (first?.warmup) return describe(ex, first, { warmup: true, number: 0, count: 0 });
  }
  let best = null;
  for (const i of members) {
    const todo = numbered(exercises[i]).filter(n => !n.set.completed);
    if (!todo.length) continue;
    const round = Math.min(...todo.map(n => n.number));
    if (best == null || round < best.round) best = { round, i };
  }
  if (!best) return null;
  const ex = exercises[best.i];
  const pick = numbered(ex).find(n => !n.set.completed && n.number === best.round);
  // "of 4": the highest round in the pairing, or the exercise's own last set.
  const count = Math.max(0, ...members.flatMap(i => numbered(exercises[i]).map(n => n.number)));
  return describe(ex, pick.set, { number: pick.number, count });
}

/**
 * The set to lift after the rest that starts now, given the session as it
 * reads with the set just ticked, and where that set was. Null when there is
 * nothing left to do in the session.
 */
export function nextUp(exercises, idx) {
  const list = Array.isArray(exercises) ? exercises : [];
  if (!list[idx]) return null;
  const own = groupOf(list, idx);
  const here = nextInGroup(list, own);
  if (here) return here;
  // This lift (or its group) is done: on to the next one with work left,
  // later in the session first, then anything earlier that was skipped.
  const seen = new Set(own);
  const order = [...list.keys()].filter(i => i > idx).concat([...list.keys()].filter(i => i < idx));
  for (const i of order) {
    if (seen.has(i)) continue;
    const members = groupOf(list, i);
    members.forEach(m => seen.add(m));
    const found = nextInGroup(list, members);
    if (found) return found;
  }
  // No set left anywhere, but a lift added without sets yet keeps the
  // workout open: that lift is next, though there is no set to describe.
  for (const i of order) {
    const ex = list[i];
    if (ex && !(ex.sets || []).length) {
      return { exerciseId: ex.exercise_id ?? null, name: ex.exercise_name || '', superset: inSuperset(ex), noSets: true };
    }
  }
  return null;
}
