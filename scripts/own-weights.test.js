/** Built-in WODs are written men / women; a profile that says which gets its own. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BENCHMARKS, ownWeights } from '../src/lib/wod-benchmarks.js';
import { barWeight, generateWarmupSets } from '../src/lib/planned-workout.js';
import { benchmarkList, plannedCopy } from '../src/lib/load-list.js';

const of = (name) => BENCHMARKS.find((b) => b.name === name).description;
const PAIR = /\d\/\d/;

test('every pair in every built-in WOD becomes one weight', () => {
  for (const b of BENCHMARKS) {
    for (const g of ['male', 'female']) assert.doesNotMatch(ownWeights(b.description, g), PAIR, `${b.name} ${g}`);
    for (const g of ['other', '', null, undefined]) assert.equal(ownWeights(b.description, g), b.description);
  }
});

test('men are first, women second, in kg, lb, cm and in, with decimals', () => {
  assert.equal(ownWeights(of('DT'), 'female').split('\n')[0], '5 rounds, 47.5 kg (105 lb)');
  assert.equal(ownWeights(of('DT'), 'male').split('\n')[0], '5 rounds, 70 kg (155 lb)');
  assert.match(ownWeights(of('McGhee'), 'female'), /box jumps 50 cm \(20 in\)/);
  assert.match(ownWeights(of('Hyrox Sim'), 'male'), /2 x 24 kg/);
  assert.equal(ownWeights(of('Cindy'), 'male'), of('Cindy'), 'rep schemes and times are left alone');
  assert.equal(ownWeights(undefined, 'male'), undefined);
});

test('Load Workout lists and loads the same weights', () => {
  const fran = benchmarkList([], 'girls', 'female').find((b) => b.name === 'Fran');
  assert.match(fran.description, /Thrusters 30 kg \(65 lb\)/);
  assert.match(plannedCopy(fran).description, /Thrusters 30 kg \(65 lb\)/);
  assert.match(benchmarkList([], 'girls').find((b) => b.name === 'Fran').description, PAIR);
});

test('both screens read the profile', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/components/diary/WodCard.svelte'), /ownWeights\(b\.description, \$currentUser\?\.gender\)/);
  assert.equal(read('../src/components/diary/LoadWorkout.svelte').match(/benchmarkList\(history, '\w+', \$currentUser\?\.gender\)/g).length, 3);
});

test('the empty bar is 15 kg for women, 20 kg otherwise', () => {
  assert.deepEqual([barWeight('kg', 'female'), barWeight('lbs', 'female')], [15, 35]);
  for (const g of ['male', 'other', '', null, undefined]) assert.deepEqual([barWeight('kg', g), barWeight('lbs', g)], [20, 45]);
  const ramp = (...a) => generateWarmupSets(...a).map((s) => s.weight);
  assert.deepEqual(ramp(60, 'kg', 'female'), [15, 30, 42.5, 50]);
  assert.deepEqual(ramp(60, 'kg'), [20, 30, 42.5, 50]);
  assert.deepEqual(ramp(20, 'kg', 'female'), [15, 17.5]);
});
