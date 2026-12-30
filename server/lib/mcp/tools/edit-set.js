/**
 * MCP tools: edit_set and move_exercise (write)
 *
 * Correct what is already logged. edit_set changes the numbers of one set
 * (87.5 kg x 1 that was really x 3); move_exercise files a day's lift under
 * another exercise (a power snatch logged as a snatch). Neither can remove
 * anything: deleting stays in the app, or behind mcp:destroy.
 *
 * Both go through mutateWorkoutDay, and stamp what they changed with
 * updatedAt so the per-uuid merge keeps the correction over an older copy
 * saved later by a client that doesn't send changed_uuids.
 */
import { z } from 'zod';
import db from '../../../db.js';
import { mutateWorkoutDay } from '../_workout-write.js';
import { recordsBeforeSave, sendNewRecords } from '../../log-webhooks.js';
import { DATE_RE, isCalendarDate, toolResult, toolError } from '../_util.js';
import { setKind, setReps } from '../../volume.js';

const FIELD = { reps: 'reps', time: 'duration_sec', distance: 'distance_m', calories: 'calories' };
const UNIT = { reps: ' reps', time: ' sec', distance: ' m', calories: ' cal' };
const AMOUNT_FIELDS = Object.values(FIELD);

const libraryExercise = (userId, id) => db.prepare(
  'SELECT id, name, set_type FROM exercises WHERE id = ? AND deleted_at IS NULL AND (is_global = 1 OR created_by = ?)'
).get(id, userId);

const entriesOf = (exercises, exerciseId) => exercises.filter(ex => ex?.exercise_id === exerciseId);
const parsed = (row) => { try { return JSON.parse(row.exercises || '[]') || []; } catch { return []; } };
const amountOf = (ex, s) => (setKind(ex, s) === 'reps' ? setReps(s) : s[FIELD[setKind(ex, s)]]) ?? 0;
const setText = (ex, s) => `${s.weight ?? 0} x ${amountOf(ex, s)}${UNIT[setKind(ex, s)]}`;

// One set as the caller reads it back.
const shown = (ex, s) => ({
  [FIELD[setKind(ex, s)]]: amountOf(ex, s),
  weight: s.weight ?? 0,
  warmup: !!s.warmup,
  rpe: s.rpe ?? null,
});

/**
 * The day's workout holding the exercise: the one named by workout_id, else
 * the only one that has it. Never a guess between two, and never a new one.
 */
function pickWith(live, { exerciseId, workoutId, day }) {
  if (!live.length) throw new Error(`Nothing is logged on ${day}.`);
  if (workoutId != null && !live.some(r => Number(r.id) === workoutId)) throw new Error(`No workout ${workoutId} on ${day}.`);
  const having = live.filter(r => (workoutId == null || Number(r.id) === workoutId) && entriesOf(parsed(r), exerciseId).length);
  if (!having.length) throw new Error(`Exercise ${exerciseId} is not logged on ${day}. Use get_workout to see what is.`);
  if (having.length > 1) {
    const list = having.map(r => `${r.id} (${entriesOf(parsed(r), exerciseId).flatMap(ex => (ex.sets || []).map(s => setText(ex, s))).join(', ')})`);
    throw new Error(`More than one workout on ${day} has it; send workout_id: ${list.join('; ')}.`);
  }
  return having[0];
}

function checkDay(date) {
  if (!isCalendarDate(String(date ?? ''))) throw new Error(`Invalid date '${date}'; expected YYYY-MM-DD.`);
  return date;
}

export function editSetCore(userId, { date, exercise_id, set, workout_id, ...sent } = {}) {
  const day = checkDay(date);
  const fields = [...AMOUNT_FIELDS, 'weight', 'rpe', 'warmup'].filter(f => sent[f] != null);
  if (!fields.length) throw new Error('Send what to change: reps, weight, duration_sec, distance_m, calories, rpe or warmup.');

  // Records before the save, when the new numbers could move one (pr.set).
  const recordsBefore = recordsBeforeSave(userId, [{ exercise_id, sets: [{ reps: 1, weight: 1, completed: true }] }]);
  let out = null;
  const result = mutateWorkoutDay(userId, day, (exercises) => {
    // Numbered from 1 in the order get_workout shows them, on across the
    // entries when a workout has the exercise twice.
    const sets = entriesOf(exercises, exercise_id).flatMap(ex => (ex.sets || []).map(s => ({ ex, s })));
    const list = () => sets.map(({ ex, s }, i) => `${i + 1}: ${setText(ex, s)}`).join(', ');
    if (set == null && sets.length !== 1) throw new Error(`Say which set to change with set: ${list() || 'it has none'}.`);
    const hit = sets[(set ?? 1) - 1];
    if (!hit) throw new Error(`There is no set ${set}; it has ${list() || 'none'}.`);

    const field = FIELD[setKind(hit.ex, hit.s)];
    const wrong = fields.find(f => AMOUNT_FIELDS.includes(f) && f !== field);
    if (wrong) throw new Error(`${hit.ex.exercise_name} is logged by ${field} here; send ${field} instead of ${wrong}.`);

    const next = { ...hit.s, updatedAt: new Date().toISOString() };
    for (const f of fields) next[f] = sent[f];
    // Left and right sides would otherwise outrank the new number (setReps).
    if (sent.reps != null) { delete next.reps_l; delete next.reps_r; }
    if (sent.duration_sec != null) { delete next.duration_l_sec; delete next.duration_r_sec; }

    out = { name: hit.ex.exercise_name, set: set ?? 1, before: shown(hit.ex, hit.s), after: shown(hit.ex, next) };
    return exercises.map(ex => (ex === hit.ex ? { ...ex, sets: ex.sets.map(s => (s === hit.s ? next : s)) } : ex));
  }, { pick: (live) => pickWith(live, { exerciseId: exercise_id, workoutId: workout_id, day }) });

  sendNewRecords(userId, day, recordsBefore);
  return { ok: true, date: day, workout_id: result.id, exercise_id, exercise_name: out.name, set: out.set, before: out.before, after: out.after };
}

export function moveExerciseCore(userId, { date, exercise_id, to_exercise_id, workout_id } = {}) {
  const day = checkDay(date);
  if (exercise_id === to_exercise_id) throw new Error('It is already logged under that exercise.');
  const to = libraryExercise(userId, to_exercise_id);
  if (!to) throw new Error(`No exercise with id ${to_exercise_id} in the catalog. Use search_exercises to find a valid id.`);

  const recordsBefore = recordsBeforeSave(userId, [{ exercise_id: to.id, sets: [{ reps: 1, weight: 1, completed: true }] }]);
  let from = null, moved = [];
  const result = mutateWorkoutDay(userId, day, (exercises) => {
    const at = new Date().toISOString();
    const want = to.set_type || 'reps';
    return exercises.map(ex => {
      if (ex?.exercise_id !== exercise_id) return ex;
      const other = (ex.sets || []).map(s => setKind(ex, s)).find(k => k !== want);
      if (other) throw new Error(`${to.name} is logged by ${FIELD[want]}, and these sets are logged by ${FIELD[other]}.`);
      from = ex.exercise_name;
      moved = moved.concat((ex.sets || []).map(s => shown(ex, s)));
      // One arm or two is the old exercise's own; the new one's applies.
      const { load_type, ...rest } = ex;
      return { ...rest, exercise_id: to.id, exercise_name: to.name, updatedAt: at };
    });
  }, { pick: (live) => pickWith(live, { exerciseId: exercise_id, workoutId: workout_id, day }) });

  sendNewRecords(userId, day, recordsBefore);
  return {
    ok: true, date: day, workout_id: result.id,
    from: { exercise_id, exercise_name: from }, to: { exercise_id: to.id, exercise_name: to.name },
    sets_moved: moved.length, sets: moved,
  };
}

const DAY = z.string().regex(DATE_RE, 'YYYY-MM-DD');
const ID = z.number().int().positive();

export function registerEditSet(server, { userId }) {
  server.registerTool(
    'edit_set',
    {
      title: 'Edit Set',
      description:
        'Correct one set that is already logged: its reps, weight, ' +
        'duration_sec, distance_m, calories, RPE or warm-up mark. Only what ' +
        'is sent changes. Name the day and the exercise_id, and the set by ' +
        'its number, counting from 1 in the order get_workout lists them ' +
        '(needed when the exercise has more than one). Returns the set ' +
        'before and after. Only use it when the user asked for the ' +
        'correction. It cannot delete a set; log_wod corrects a WOD.',
      inputSchema: {
        date: DAY,
        exercise_id: ID,
        set: z.number().int().min(1).max(1000).optional(),
        reps: z.number().int().min(0).max(1000).optional(),
        weight: z.number().min(0).max(10000).optional(),
        duration_sec: z.number().int().min(1).max(86400).optional(),
        distance_m: z.number().positive().max(1000000).optional(),
        calories: z.number().int().min(1).max(100000).optional(),
        rpe: z.number().min(1).max(10).optional(),
        warmup: z.boolean().optional(),
        workout_id: ID.optional(),
      },
    },
    async (args) => {
      try { return toolResult(editSetCore(userId, args)); } catch (e) { return toolError(e.message); }
    }
  );
}

export function registerMoveExercise(server, { userId }) {
  server.registerTool(
    'move_exercise',
    {
      title: 'Move Exercise',
      description:
        'File a lift already logged on a day under another exercise, with ' +
        'all its sets, when it was logged under the wrong name (a power ' +
        'snatch logged as a snatch). Both ids come from get_workout or ' +
        'search_exercises. The records of both follow. Only use it when the ' +
        'user asked for the correction.',
      inputSchema: { date: DAY, exercise_id: ID, to_exercise_id: ID, workout_id: ID.optional() },
    },
    async (args) => {
      try { return toolResult(moveExerciseCore(userId, args)); } catch (e) { return toolError(e.message); }
    }
  );
}
