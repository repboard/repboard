/** An assistant finds a lift by the name people use for it, over a real database and the whole library. */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';
import { findExercises, theExercise } from '../src/lib/exercise-aliases.js';

const NAMES = ['Barbell Deadlift', 'Barbell Squat', 'Barbell Squat To A Bench', 'Deadlift with Bands', 'Dumbbell Snatch', 'Front Squat (Clean Grip)',
  'Kipping Muscle Up', 'Muscle Up', 'One-Arm Kettlebell Swings', 'Prédicateur Curl', 'Pullups', 'Snatch', 'Squat Jerk', 'Toes to Bar', 'Wall Ball'];
const list = NAMES.map((name, i) => ({ id: i + 1, name }));
list.push({ id: 90, name: 'Thruster' }, { id: 91, name: 'Thruster' }, { id: 92, name: 'Front Barbell Squat' }, { id: 93, name: 'Front Squats With Two Kettlebells' },
  { id: 94, name: 'Rocky Pull-Ups/Pulldowns' }, { id: 95, name: 'Ab Crunch Machine' }, { id: 96, name: 'Running, Treadmill' }, { id: 97, name: 'Hurdle Hops' }, { id: 98, name: 'Romanian Deadlift' },
  { id: 99, name: 'Box Jump (Multiple Response)' }, { id: 100, name: 'Front Box Jump' });
const first = (q) => findExercises(list, q)[0]?.name;

test('gym names, plurals, shorthand and word order all find the lift, closest first', () => {
  for (const [q, name] of [['back squat', 'Barbell Squat'], ['Back Squats', 'Barbell Squat'], ['squat', 'Barbell Squat'], ['deadlift', 'Barbell Deadlift'],
    ['T2B', 'Toes to Bar'], ['wall balls', 'Wall Ball'], ['pull-ups', 'Pullups'], ['KB swings', 'One-Arm Kettlebell Swings'], ['DB snatch', 'Dumbbell Snatch'],
    ['snatch', 'Snatch'], ['deadlift barbell', 'Barbell Deadlift'], ['predicateur', 'Prédicateur Curl'], ['RDL', 'Romanian Deadlift'], ['run', 'Running, Treadmill'], ['box jumps', 'Front Box Jump']]) assert.equal(first(q), name, q);
  for (const [q, not] of [['run', /Crunch/], ['RDL', /Hurdle/]]) assert.ok(!findExercises(list, q).some((e) => not.test(e.name)), q);
  assert.equal(first('unch'), 'Ab Crunch Machine', 'inside a word, when nothing better');
  assert.ok(['front squat', 'front squats'].every((q) => /^Front (Barbell Squat|Squat \()/.test(first(q))));
  assert.deepEqual(findExercises(list, 'zzz'), []);
  assert.equal(findExercises(list, ' ').length, list.length);
  assert.deepEqual(findExercises([{ name: null }], 'squat'), [], 'a row with no name is skipped');
});

test('one meaning is answered, several are asked about', () => {
  const the = (q) => theExercise(findExercises(list, q), q)?.name ?? null;
  assert.equal(the('Barbell Squat'), 'Barbell Squat', 'an exact name, though a longer one holds it');
  assert.equal(the('back squats'), 'Barbell Squat');
  assert.equal(the('ring muscle-up'), null, 'two lifts go by it');
  assert.equal(the('bar'), null);
  assert.equal(the('zzz'), null);
});

test('of two alike, the one logged last', () => {
  const last = new Map([[6, '2026-12-01'], [91, '2026-12-18'], [90, '2025-01-01']]);
  for (const [q, id] of [['thrusters', 91], ['front squat', 6], ['front squats', 6]]) {
    assert.equal(findExercises(list, q, last)[0].id, id, q);
    assert.equal(theExercise(findExercises(list, q, last), q, last).id, id, q);
  }
  assert.equal(theExercise(findExercises(list, 'thruster'), 'thruster'), null, 'neither logged');
  assert.equal(findExercises(list, 'squat', new Map([[13, '2026-12-20']]))[0].name, 'Barbell Squat', 'a closer name still comes first');
});

let db = null, dir = null;
try {
  createRequire(new URL('../server/package.json', import.meta.url))('better-sqlite3');
  dir = mkdtempSync(join(tmpdir(), 'agent-search-'));
  process.env.DB_PATH = join(dir, 'test.db');
  db = (await import('../server/db.js')).default;
} catch { /* better-sqlite3 not built for this Node: the case skips */ }
test.after(() => { try { db?.close(); } catch {} if (dir) rmSync(dir, { recursive: true, force: true }); });

test('exercises, records and progress agree on "back squat", and others\' own exercises stay theirs', async (t) => {
  if (!db) return t.skip('better-sqlite3 is not built for this Node');
  const T = '../server/lib/mcp/tools/';
  const { searchExercisesCore } = await import(`${T}search-exercises.js`);
  const { getRecordsCore } = await import(`${T}get-records.js`);
  const { getExerciseProgressCore } = await import(`${T}get-exercise-progress.js`);
  const user = (n) => Number(db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(n, 'x').lastInsertRowid);
  const me = user('me'), other = user('other');
  const add = (name, by = null) => Number(db.prepare('INSERT INTO exercises (name, is_global, created_by) VALUES (?, ?, ?)').run(name, by ? 0 : 1, by).lastInsertRowid);
  const squat = add('Barbell Squat'); add('Barbell Squat To A Bench'); add('Back Squat Secret', other);
  db.prepare('INSERT INTO workout_log (user_id, date, exercises) VALUES (?, ?, ?)').run(me, '2026-12-01',
    JSON.stringify([{ exercise_id: squat, exercise_name: 'Barbell Squat', sets: [{ weight: 90, reps: 1, completed: true }] }]));
  const found = searchExercisesCore(me, { query: 'back squat' });
  assert.deepEqual([found.exercises[0].exercise_id, found.exercises.some((e) => /Secret/.test(e.name))], [squat, false]);
  assert.deepEqual([found.exercises[0].last_logged, searchExercisesCore(other, { query: 'back squat' }).exercises.find((e) => e.exercise_id === squat).last_logged], ['2026-12-01', null], 'my own date only');
  assert.equal(searchExercisesCore(me, { query: 'barbell', limit: 1 }).count, 1);
  assert.equal(getRecordsCore(me, { exercise_name: 'back squat' }).records[0].name, 'Barbell Squat');
  for (const q of ['back squat', 'Barbell Squat']) assert.equal(getExerciseProgressCore(me, { exercise_name: q, start: '2026-11-01' }).exercise_name, 'Barbell Squat', q);
  assert.equal(getExerciseProgressCore(me, { exercise_name: 'barbell' }).ambiguous, true);
  assert.throws(() => getExerciseProgressCore(me, { exercise_name: 'zzz' }), /No exercise matching/);
});
