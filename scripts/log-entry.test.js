/** A workout is logged after it is done: a set counts once it is entered, a plan once it is saved. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { enterSets, saveAll, hasUnsaved, hasEntries, hasAmount } from '../src/lib/log-entry.js';

const set = (uuid, reps, weight, completed = false, more = {}) => ({ uuid, reps, weight, completed, ...more });
const ex = (sets, more = {}) => ({ exercise_id: 1, exercise_name: 'Back Squat', sets, ...more });
const done = (e) => e.sets.map(s => !!s.completed);
const edit = (e, i, change) => ({ ...e, sets: e.sets.map((s, j) => (j === i ? { ...s, ...change } : s)) });

test('typing the reps counts the set; the weight alone does not', () => {
  const blank = ex([set('a', 0, 0)]);
  const weighed = enterSets(blank, edit(blank, 0, { weight: 100 }));
  assert.deepEqual(done(weighed), [false]);
  assert.deepEqual(done(enterSets(weighed, edit(weighed, 0, { reps: 5 }))), [true]);
});

test('a bodyweight set counts without a weight', () => {
  const blank = ex([set('a', 0, 0)]);
  assert.deepEqual(done(enterSets(blank, edit(blank, 0, { reps: 12 }))), [true]);
});

test('clearing the reps stops it counting, and typing them again counts it', () => {
  const e = ex([set('a', 5, 100, true)]);
  const cleared = enterSets(e, edit(e, 0, { reps: 0 }));
  assert.deepEqual(done(cleared), [false]);
  assert.deepEqual(done(enterSets(cleared, edit(cleared, 0, { reps: 8 }))), [true]);
});

test('sets filled in from last time wait: changing one counts only that one', () => {
  const e = ex([set('a', 5, 100), set('b', 5, 100), set('c', 5, 100)]);
  assert.deepEqual(done(enterSets(e, edit(e, 1, { weight: 105 }))), [false, true, false]);
});

test('sets with no uuid yet are told apart when one is removed', () => {
  const sets = [set(undefined, 5, 100), set(undefined, 3, 110), set(undefined, 1, 120)];
  const e = ex(sets);
  assert.deepEqual(done(enterSets(e, { ...e, sets: sets.slice(1) })), [false, false]);
});

test('an added set counts when the one it repeats does', () => {
  const more = set(undefined, 5, 100);
  const entered = ex([set('a', 5, 100, true)]);
  assert.deepEqual(done(enterSets(entered, { ...entered, sets: [...entered.sets, more] })), [true, true]);
  const waiting = ex([set('a', 5, 100)]);
  assert.deepEqual(done(enterSets(waiting, { ...waiting, sets: [...waiting.sets, more] })), [false, false]);
  const blank = ex([set('a', 0, 0)]);
  assert.deepEqual(done(enterSets(blank, { ...blank, sets: [...blank.sets, set(undefined, 0, 0)] })), [false, false]);
});

test('warm-ups added above entered sets wait to be saved', () => {
  const e = ex([set('a', 5, 100, true)]);
  const next = { ...e, sets: [set(undefined, 8, 20, false, { warmup: true }), ...e.sets] };
  assert.deepEqual(done(enterSets(e, next)), [false, true]);
});

test('a time, a distance and calories count by their own amount', () => {
  for (const [type, field] of [['time', 'duration_sec'], ['distance', 'distance_m'], ['calories', 'calories']]) {
    const e = ex([set('a', 0, 0)], { set_type: type });
    assert.deepEqual(done(enterSets(e, edit(e, 0, { [field]: 60 }))), [true], type);
    assert.equal(hasAmount(e, { reps: 5 }), false, `${type}: reps left over are not its amount`);
  }
});

test('changing the exercise, not its sets, changes nothing that counts', () => {
  const e = ex([set('a', 5, 100, true), set('b', 5, 100)]);
  assert.deepEqual(done(enterSets(e, { ...e, set_type: 'time' })), [true, false]);
  assert.deepEqual(done(enterSets(e, edit(e, 1, { number: 3 }))), [true, false]);
});

test('a plan never counts early, today or on a day ahead', () => {
  const plan = ex([set('a', 5, 100)], { planned: true });
  assert.deepEqual(done(enterSets(plan, edit(plan, 0, { reps: 6 }))), [false]);
  const ahead = ex([set('a', 5, 100)]);
  assert.deepEqual(done(enterSets(ahead, edit(ahead, 0, { reps: 6 }), { future: true })), [false]);
});

test('saving counts what is filled in, leaves blank sets alone and ends the plan', () => {
  const day = [ex([set('a', 5, 100), set('b', 0, 100)], { planned: true }), ex([set('c', 3, 120, true)])];
  assert.equal(hasUnsaved(day), true);
  const saved = saveAll(day);
  assert.deepEqual(saved.map(done), [[true, false], [true]]);
  assert.equal(saved[0].planned, false);
  assert.equal('planned' in saved[1], false);
  assert.equal(hasUnsaved(saved), false);
  assert.equal(day[0].sets[0].completed, false, 'the workout passed in is left as it was');
});

test('nothing filled in is nothing to save', () => {
  assert.equal(hasEntries([ex([set('a', 0, 100)])]), false);
  assert.equal(hasEntries([ex([set('a', 1, 0)])]), true);
  assert.equal(hasEntries(undefined), false);
});

test('the Diary has no ticks and no clocks', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const diary = read('src/routes/Diary.svelte');
  const row = read('src/components/diary/SetRow.svelte');
  assert.doesNotMatch(row, /check-btn|toggleComplete|startHold/);
  assert.doesNotMatch(diary, /WorkoutTimer|RestTimer|HoldTimer|wakeLock|now-strip/);
  assert.match(diary, /ex = enterSets\(exercises\[idx\], ex, \{ future: isFuture \}\);/);
  assert.match(diary, /exercises: saveAll\(exercises\),\s*completed: 1,/);
  assert.doesNotMatch(read('src/components/diary/WorkoutSummary.svelte'), /duration/i);
});
