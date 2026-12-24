/**
 * Rep maxes: the heaviest weight lifted for at least 1, 3, 5 and 10 reps
 * (src/lib/rep-max.js), on the records (accumulateRecord, so also the REST API
 * and MCP), on the phone's own records, and on the exercise page.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { REP_MAXES, foldRepMax, repMaxesOf } from '../src/lib/rep-max.js';
import { newRecord, accumulateRecord } from '../server/lib/volume.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const set = (weight, reps, extra = {}) => ({ weight, reps, completed: true, ...extra });

test('the rep maxes are 1, 3, 5 and 10', () => assert.deepEqual(REP_MAXES, [1, 3, 5, 10]));

test('a set counts for every rep max it covers, and no higher one', () => {
  const m = {};
  foldRepMax(m, 100, 5, '2026-12-01');
  const five = { weight: 100, reps: 5, date: '2026-12-01' };
  assert.deepEqual(m, { 1: five, 3: five, 5: five });
});

test('a heavier set of fewer reps moves only the rep maxes it covers', () => {
  const m = {};
  foldRepMax(m, 100, 5, '2026-12-01');
  foldRepMax(m, 110, 4, '2026-12-02');
  foldRepMax(m, 120, 1, '2026-12-03');
  foldRepMax(m, 80, 12, '2026-12-04');
  assert.deepEqual(m, {
    1: { weight: 120, reps: 1, date: '2026-12-03' },
    3: { weight: 110, reps: 4, date: '2026-12-02' },
    5: { weight: 100, reps: 5, date: '2026-12-01' },
    10: { weight: 80, reps: 12, date: '2026-12-04' },
  });
});

test('a tie keeps the earliest date, whichever order the sets are read in; the same day, the most reps', () => {
  const sets = [[100, 5, '2026-12-01'], [100, 6, '2026-12-08'], [100, 7, '2026-12-01']];
  for (const order of [sets, [...sets].reverse()]) {
    const m = {};
    for (const s of order) foldRepMax(m, ...s);
    assert.deepEqual(m[5], { weight: 100, reps: 7, date: '2026-12-01' });
  }
});

test('no weight, or under one rep, is no rep max; text numbers count as numbers', () => {
  const m = {};
  for (const [w, r] of [[0, 5], [null, 5], [-20, 5], [100, 0], [100, null], [100, undefined], ['x', 5], [100, 'x']]) foldRepMax(m, w, r, '2026-12-01');
  assert.deepEqual(m, {});
  foldRepMax(m, '62.5', '3', '2026-12-01');
  assert.deepEqual(m[3], { weight: 62.5, reps: 3, date: '2026-12-01' });
});

test('an exercise history: completed working rep sets only, split reps at the weaker side', () => {
  const history = [
    { date: '2026-12-10', sets: [set(200, 5, { completed: false }), set(190, 5, { warmup: true }), set(60, 12, { reps_l: 10, reps_r: 6 })] },
    { date: '2026-12-01', sets: [set(50, 10)] },
    { date: '2026-11-01', set_type: 'time', sets: [set(300, 5, { duration_sec: 30 })] },
    { date: '2026-10-01' },
  ];
  assert.deepEqual(repMaxesOf(history), {
    1: { weight: 60, reps: 6, date: '2026-12-10' },
    3: { weight: 60, reps: 6, date: '2026-12-10' },
    5: { weight: 60, reps: 6, date: '2026-12-10' },
    10: { weight: 50, reps: 10, date: '2026-12-01' },
  });
  assert.deepEqual(repMaxesOf([]), {});
  assert.deepEqual(repMaxesOf(null), {});
});

test('the records carry the rep maxes, and leave the rest as it was', () => {
  const r = newRecord('Back Squat');
  assert.deepEqual(r.repMax, {});
  const ex = { exercise_name: 'Back Squat' };
  accumulateRecord(r, ex, set(100, 5), '2026-12-01');
  accumulateRecord(r, ex, set(140, 1, { warmup: true }), '2026-12-01');
  accumulateRecord(r, { set_type: 'time' }, set(500, 1, { duration_sec: 20 }), '2026-12-01');
  assert.deepEqual(r.repMax[5], { weight: 100, reps: 5, date: '2026-12-01' });
  assert.equal(r.repMax[1].weight, 100);
  assert.equal(r.repMax[10], undefined);
  assert.deepEqual([r.maxWeight, r.maxReps, r.e1rm], [100, 5, 117]);
  assert.notEqual(newRecord('a').repMax, newRecord('b').repMax, 'never shared between exercises');
});

test('the image has the module where the server imports it, and it needs no other file', () => {
  assert.match(read('../Dockerfile'), /COPY src\/lib\/rep-max\.js \/src\/lib\/rep-max\.js/);
  assert.match(read('../server/lib/volume.js'), /from '\.\.\/\.\.\/src\/lib\/rep-max\.js'/);
  assert.doesNotMatch(read('../src/lib/rep-max.js'), /^import /m);
});

test('the phone records, the AI tools, MCP and the exercise page use them too', () => {
  const native = read('../src/lib/api-native.js');
  const records = native.slice(native.indexOf('  async records() {'), native.indexOf('  async progressFor('));
  assert.match(records, /repMax: \{\}/);
  assert.match(records, /foldRepMax\(/);
  assert.match(read('../src/lib/aiTools.js'), /rep_maxes/);
  assert.match(read('../server/lib/mcp/tools/get-records.js'), /repMax/);
  const page = read('../src/routes/ExerciseDetail.svelte');
  assert.match(page, /<RepMaxes /);
  assert.match(page, /repMaxesOf\(history\)/);
});
