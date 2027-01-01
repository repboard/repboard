/** What Load Workout offers: the benchmarks with how they went, and the
 *  user's own workouts by name (src/lib/load-list.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { benchmarkList, ownWorkouts, plannedCopy } from '../src/lib/load-list.js';
import { BENCHMARKS, BENCHMARK_GROUPS } from '../src/lib/wod-benchmarks.js';
import { wodHistory } from '../src/lib/wod.js';

const ex = [{ uuid: 'a', exercise_id: 1, exercise_name: 'Back Squat', sets: [{ weight: 100, reps: 5, completed: true }] }];
const fran = (time_sec, scaling = 'rx') => ({ format: 'for_time', name: 'Fran', scaling, score: { time_sec } });
const row = (id, date, o = {}) => ({ id, date, name: null, exercises: [], wod: null, ...o });

test('every benchmark is in a group, and there are girls, heroes and Hyrox', () => {
  for (const b of BENCHMARKS) assert.ok(BENCHMARK_GROUPS.includes(b.group), b.name);
  for (const n of ['Murph', 'DT', 'Hyrox Sim', 'Hyrox Half Sim']) assert.ok(BENCHMARKS.some(b => b.name === n), n);
});

test('benchmarkList: each group in name order, with the best scores and the last date', () => {
  const history = wodHistory([row(1, '2026-10-01', { wod: fran(300) }), row(2, '2026-11-01', { wod: fran(272) }), row(3, '2026-12-01', { wod: fran(250, 'scaled') })]);
  const girls = benchmarkList(history, 'girls');
  assert.deepEqual(girls.map(b => b.name), [...girls.map(b => b.name)].sort((a, b) => a.localeCompare(b)));
  const f = girls.find(b => b.name === 'Fran');
  assert.deepEqual([f.count, f.last_date, f.best], [3, '2026-12-01', { rx: '4:32', scaled: '4:10' }]);
  const annie = girls.find(b => b.name === 'Annie');
  assert.deepEqual([annie.count, annie.last_date, annie.best], [0, null, { rx: null, scaled: null }]);
  assert.ok(annie.description && annie.format, 'the WOD itself comes with it');
  assert.deepEqual(benchmarkList(history, 'hyrox').map(b => b.name), ['Hyrox Race', 'Hyrox Sim', 'Hyrox Half Race', 'Hyrox Half Sim'], 'Hyrox in the order written');
  assert.equal(benchmarkList(null, 'heroes').every(b => b.count === 0), true);
});

test('benchmarkList: another format under the name is another WOD', () => {
  const history = wodHistory([row(1, '2026-10-01', { wod: { format: 'amrap', name: 'Fran', score: { rounds: 5 } } })]);
  assert.equal(benchmarkList(history, 'girls').find(b => b.name === 'Fran').count, 0);
});

test('ownWorkouts: named ones, newest first, the newest of each name', () => {
  const list = ownWorkouts([
    row(1, '2026-10-01', { name: 'Leg Day', exercises: ex }),
    row(4, '2026-12-02', { name: ' leg  day ', exercises: ex }),
    row(3, '2026-12-01', { name: 'Tuesday class', exercises: ex, wod: { format: 'amrap', name: 'Tuesday', score: { rounds: 5 } } }),
    row(5, '2026-12-03', { exercises: ex }),
    row(6, '2026-12-04', { name: 'Empty' }),
    row(7, '2026-12-05', { name: 'Gone', exercises: ex, deleted_at: '2026-12-06' }),
  ]);
  assert.deepEqual(list.map(w => [w.id, w.name, w.exercise_count, w.wod_name, w.times]), [
    [4, 'leg  day', 1, null, 2], [3, 'Tuesday class', 1, 'Tuesday', 1],
  ]);
  assert.equal(list[0].workout.id, 4, 'the row itself, to load');
});

test('ownWorkouts: a WOD on its own goes by its name, unless it is a benchmark', () => {
  const list = ownWorkouts([
    row(1, '2026-12-01', { wod: { format: 'amrap', name: 'Saturday Special', score: { rounds: 5 } } }),
    row(2, '2026-12-02', { wod: fran(272) }),
    row(3, '2026-12-03', { name: 'Fran', wod: fran(260) }),
    row(4, '2026-12-04', { name: 'Fran and squats', wod: fran(260), exercises: ex }),
  ]);
  assert.deepEqual(list.map(w => w.name), ['Fran and squats', 'Saturday Special'], 'benchmarks have their own list');
});

test('ownWorkouts takes exercises and WOD as text, and survives odd rows', () => {
  assert.equal(ownWorkouts([row(1, '2026-12-01', { name: 'A', exercises: JSON.stringify(ex) })]).length, 1);
  assert.deepEqual(ownWorkouts([null, {}, row(1, '2026-12-01', { name: 'A', exercises: '{bad' })]), []);
  assert.deepEqual(ownWorkouts(null), []);
});

test('plannedCopy: the WOD to do again, without its score or scaling', () => {
  const wod = { format: 'for_time', name: 'Fran', description: '21-15-9', cap_sec: 600, scaling: 'rx', score: { time_sec: 272 } };
  assert.deepEqual(plannedCopy(wod), { ...wod, scaling: null, score: null });
  assert.equal(wod.scaling, 'rx', 'the original stays');
  assert.equal(plannedCopy(null), null);
  assert.deepEqual(plannedCopy(BENCHMARKS.find(b => b.name === 'Cindy')).cap_sec, 1200);
  assert.equal('group' in plannedCopy(BENCHMARKS[0]), false);
});
