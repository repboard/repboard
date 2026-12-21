import test from 'node:test';
import assert from 'node:assert/strict';
import { selectReferenceWeight } from '../src/lib/reference-weight.js';

test('tested 1RM takes priority, without rounding', () => {
  assert.deepEqual(selectReferenceWeight(101.25, [{weight: 200, reps: 10}]), {weight: 101.25, source: 'tested'});
  assert.deepEqual(selectReferenceWeight(80, null), {weight: 80, source: 'tested'});
});
test('estimate with Epley and select greatest estimate, not greatest load', () => {
  const result = selectReferenceWeight(null, [{weight: 100, reps: 1}, {weight: 90, reps: 5}]);
  assert.equal(result.source, 'estimated');
  assert.ok(Math.abs(result.weight - 105) < 1e-10);
});
test('one repetition uses the actual weight', () => {
  assert.deepEqual(selectReferenceWeight(null, [{weight: 101.25, reps: 1}]), {weight: 101.25, source: 'estimated'});
});
test('only integer reps 1 through 10 and positive finite numeric loads count', () => {
  const bad = [null, undefined, [], 'set', 9,
    {weight: 0,reps: 5}, {weight: -10,reps: 5}, {weight: '100',reps: 5},
    {weight: NaN,reps: 5}, {weight: Infinity,reps: 5},
    {weight: 100,reps: 0}, {weight: 100,reps: 11}, {weight: 100,reps: 2.5},
    {weight: 100,reps: '5'}, {weight: 100,reps: NaN}, {weight: 100,reps: Infinity},
    {weight: 100}, {reps: 5}];
  assert.equal(selectReferenceWeight(null, bad), null);
  assert.deepEqual(selectReferenceWeight(null, [...bad, {weight: 75,reps: 1}]), {weight: 75,source: 'estimated'});
});
test('invalid tested values fall back; missing history returns null', () => {
  for (const value of [null,undefined,0,-1,'100',NaN,Infinity,{},true]) {
    assert.deepEqual(selectReferenceWeight(value, [{weight: 60,reps: 1}]), {weight: 60,source:'estimated'});
    for (const history of [null,undefined,{},'sets',[]]) assert.equal(selectReferenceWeight(value,history),null);
  }
});
test('ten reps is included and estimates retain fractional precision', () => {
  const result = selectReferenceWeight(0, [{weight: 61.25,reps: 10}]);
  assert.equal(result.source, 'estimated');
  assert.ok(Math.abs(result.weight - 81.66666666666667) < 1e-10);
});
test('input stays untouched and each result is independent', () => {
  const sets = Object.freeze([Object.freeze({weight:90,reps:5}), Object.freeze({weight:100,reps:1})]);
  const first = selectReferenceWeight(null, sets);
  first.weight = -1;
  assert.ok(Math.abs(selectReferenceWeight(null, sets).weight - 105) < 1e-10);
  assert.deepEqual(sets, [{weight:90,reps:5},{weight:100,reps:1}]);
});
test('nonfinite computed estimates are ignored', () => {
  assert.equal(selectReferenceWeight(null,[{weight:Number.MAX_VALUE,reps:10}]), null);
  assert.deepEqual(selectReferenceWeight(null,[{weight:Number.MAX_VALUE,reps:10},{weight:40,reps:1}]), {weight:40,source:'estimated'});
});
