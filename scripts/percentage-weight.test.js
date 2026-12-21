/**
 * percentage-weight.test.js — calculatePercentageWeight (issue #1 foundation).
 *
 * Usage:  node --test scripts/percentage-weight.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePercentageWeight } from '../src/lib/percentage-weight.js';

const calc = calculatePercentageWeight;

test('basic percentage of the reference weight', () => {
  assert.deepEqual(calc(100, 75, 2.5), { targetWeight: 75, roundedWeight: 75 });
  assert.deepEqual(calc(140, 100, 2.5), { targetWeight: 140, roundedWeight: 140 });
  assert.deepEqual(calc(200, 62.5, 5), { targetWeight: 125, roundedWeight: 125 });
});

test('rounds to the nearest increment in both directions', () => {
  assert.deepEqual(calc(100, 73, 5), { targetWeight: 73, roundedWeight: 75 });
  assert.deepEqual(calc(100, 72, 5), { targetWeight: 72, roundedWeight: 70 });
  assert.deepEqual(calc(100, 74.9, 5), { targetWeight: 74.9, roundedWeight: 75 });
  assert.deepEqual(calc(100, 72.4, 5), { targetWeight: 72.4, roundedWeight: 70 });
});

test('an exact half-way tie rounds down', () => {
  assert.deepEqual(calc(100, 72.5, 5), { targetWeight: 72.5, roundedWeight: 70 });
  // 81.25 is 32.5 steps of 2.5
  assert.deepEqual(calc(125, 65, 2.5), { targetWeight: 81.25, roundedWeight: 80 });
  // 2.5 is half of one 5 step: down to 0
  assert.deepEqual(calc(50, 5, 5), { targetWeight: 2.5, roundedWeight: 0 });
});

test('decimal increments', () => {
  assert.deepEqual(calc(100, 70.3, 0.5), { targetWeight: 70.3, roundedWeight: 70.5 });
  assert.deepEqual(calc(100, 63, 1.25), { targetWeight: 63, roundedWeight: 62.5 });
  assert.deepEqual(calc(102.5, 85, 1.25), { targetWeight: 87.125, roundedWeight: 87.5 });
  assert.deepEqual(calc(60, 82.5, 0.5), { targetWeight: 49.5, roundedWeight: 49.5 });
});

test('no floating-point tails on ordinary decimals', () => {
  // 3 * 0.1 is 0.30000000000000004 in plain float arithmetic
  assert.deepEqual(calc(3, 10, 0.1), { targetWeight: 0.3, roundedWeight: 0.3 });
  // 7 * 0.1 is 0.7000000000000001 in plain float arithmetic
  assert.deepEqual(calc(10, 7, 0.1), { targetWeight: 0.7, roundedWeight: 0.7 });
  // 1.1 * 1.1 is 1.2100000000000002 in plain float arithmetic
  assert.deepEqual(calc(1.1, 1.1, 0.0001), { targetWeight: 0.0121, roundedWeight: 0.0121 });
  // String(1e-8) is "1e-8": exponent-form input is read exactly too
  assert.deepEqual(calc(1, 1e-5, 1e-8), { targetWeight: 1e-7, roundedWeight: 1e-7 });
});

test('decimal ties are exact ties, so they round down', () => {
  assert.deepEqual(calc(0.7, 50, 0.1), { targetWeight: 0.35, roundedWeight: 0.3 });
  assert.deepEqual(calc(1.5, 30, 0.1), { targetWeight: 0.45, roundedWeight: 0.4 });
  assert.deepEqual(calc(0.3, 50, 0.1), { targetWeight: 0.15, roundedWeight: 0.1 });
  assert.deepEqual(calc(1.15, 100, 0.1), { targetWeight: 1.15, roundedWeight: 1.1 });
});

test('near-ties one ulp either side of a decimal tie are not treated as ties', () => {
  // The doubles next to 0.35 must round by which side of the tie they are on,
  // so a future tolerance-based rounding can't quietly fold them into it.
  assert.deepEqual(calc(0.35000000000000003, 100, 0.1),
    { targetWeight: 0.35000000000000003, roundedWeight: 0.4 });
  assert.deepEqual(calc(0.3499999999999999, 100, 0.1),
    { targetWeight: 0.3499999999999999, roundedWeight: 0.3 });
});

test('a small target may round to zero, and it is +0', () => {
  const { targetWeight, roundedWeight } = calc(20, 10, 5);
  assert.equal(targetWeight, 2);
  assert.ok(Object.is(roundedWeight, 0));
});

test('percentage of exactly 100 is allowed', () => {
  assert.deepEqual(calc(97.5, 100, 2.5), { targetWeight: 97.5, roundedWeight: 97.5 });
});

test('wrong types throw TypeError', () => {
  const bad = ['100', null, undefined, true, 10n, new Number(5), {}, [], () => 1];
  for (const v of bad) {
    assert.throws(() => calc(v, 50, 2.5), TypeError);
    assert.throws(() => calc(100, v, 2.5), TypeError);
    assert.throws(() => calc(100, 50, v), TypeError);
  }
  assert.throws(() => calc(), TypeError);
  assert.throws(() => calc(100, 50), TypeError);
});

test('non-finite or out-of-range numbers throw RangeError', () => {
  const bad = [NaN, Infinity, -Infinity, 0, -0, -1, -Number.MIN_VALUE];
  for (const v of bad) {
    assert.throws(() => calc(v, 50, 2.5), RangeError);
    assert.throws(() => calc(100, v, 2.5), RangeError);
    assert.throws(() => calc(100, 50, v), RangeError);
  }
  assert.throws(() => calc(100, 100.5, 2.5), RangeError);
  assert.throws(() => calc(100, 1e6, 2.5), RangeError);
});

test('no intermediate overflow near Number.MAX_VALUE', () => {
  // plain MAX_VALUE * 100 is Infinity
  const max = Number.MAX_VALUE;
  assert.deepEqual(calc(max, 100, max), { targetWeight: max, roundedWeight: max });
  assert.deepEqual(calc(1e300, 100, 1e290), { targetWeight: 1e300, roundedWeight: 1e300 });
});

test('unrepresentable results throw RangeError rather than returning Infinity or 0', () => {
  const max = Number.MAX_VALUE;
  // target is MAX_VALUE, nearest multiple is 2 steps, past MAX_VALUE
  assert.throws(() => calc(max, 100, max * 0.6), RangeError);
  // step count far beyond Number.MAX_SAFE_INTEGER
  assert.throws(() => calc(max, 100, Number.MIN_VALUE), RangeError);
  assert.throws(() => calc(1e20, 100, 1), RangeError);
  // target underflows to 0
  assert.throws(() => calc(Number.MIN_VALUE, 1, 1), RangeError);
});

test('returns a fresh plain object with only the two fields', () => {
  const a = calc(100, 80, 2.5);
  const b = calc(100, 80, 2.5);
  assert.notEqual(a, b);
  assert.deepEqual(Object.keys(a).sort(), ['roundedWeight', 'targetWeight']);
});
