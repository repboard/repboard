/**
 * strength-line.test.js — parseStrengthLine (issue #1, slice 2). Acceptance tests written by the
 * orchestrator before implementation; the implementer must not edit them.
 *
 * Usage:  node --test scripts/strength-line.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStrengthLine as parse } from '../src/lib/strength-line.js';

const same = (n, reps, percent) => Array.from({ length: n }, () => ({ reps, percent }));

test('sets x reps at one percentage', () => {
  assert.deepEqual(parse('Back squat 5x3 @ 75%'), { exercise: 'Back squat', sets: same(5, 3, 75) });
  assert.deepEqual(parse('Deadlift 3 x 5 at 70 %'), { exercise: 'Deadlift', sets: same(3, 5, 70) });
  assert.deepEqual(parse('Bench press: 4X6@72.5%'), { exercise: 'Bench press', sets: same(4, 6, 72.5) });
  assert.deepEqual(parse('  Push press 2×4 @ 65%  '), { exercise: 'Push press', sets: same(2, 4, 65) });
});

test('a list of reps@percent, in order', () => {
  assert.deepEqual(parse('Snatch 2@70%, 2@75%, 1@80%'), {
    exercise: 'Snatch',
    sets: [{ reps: 2, percent: 70 }, { reps: 2, percent: 75 }, { reps: 1, percent: 80 }],
  });
  assert.deepEqual(parse('Clean and jerk: 1 at 85%,1 at 90%'), {
    exercise: 'Clean and jerk',
    sets: [{ reps: 1, percent: 85 }, { reps: 1, percent: 90 }],
  });
});

test('build to a percentage in 5-point steps', () => {
  assert.deepEqual(parse('Clean: build to 80% over 5 sets'), {
    exercise: 'Clean',
    sets: [60, 65, 70, 75, 80].map(percent => ({ reps: null, percent })),
  });
  assert.deepEqual(parse('Front squat build to 90% over 4 sets of 2'), {
    exercise: 'Front squat',
    sets: [75, 80, 85, 90].map(percent => ({ reps: 2, percent })),
  });
  assert.deepEqual(parse('Snatch: Build To 72.5% Over 2 Sets'), {
    exercise: 'Snatch',
    sets: [67.5, 72.5].map(percent => ({ reps: null, percent })),
  });
});

test('a build whose steps would reach 0 or below is not understood', () => {
  assert.equal(parse('Clean: build to 20% over 5 sets'), null);
});

test('lines without percentage work are not understood', () => {
  for (const line of ['21-15-9 thrusters 43/30 kg', 'Run 400m', 'Back squat 5x3', 'AMRAP 12: 5 pull-ups, 10 push-ups', '75%', '']) {
    assert.equal(parse(line), null, line);
  }
});

test('invalid numbers are not understood', () => {
  for (const line of ['Back squat 0x3 @ 75%', 'Back squat 5x0 @ 75%', 'Back squat 5x3 @ 0%', 'Back squat 5x3 @ 105%', 'Clean: build to 80% over 0 sets']) {
    assert.equal(parse(line), null, line);
  }
});

test('non-string input is not understood', () => {
  for (const v of [null, undefined, 42, {}, ['Back squat 5x3 @ 75%']]) assert.equal(parse(v), null);
});

test('exercise names may contain digits', () => {
  assert.deepEqual(parse('Zone 2 row 3@70%'), { exercise: 'Zone 2 row', sets: [{ reps: 3, percent: 70 }] });
  assert.deepEqual(parse('1-arm DB row 2@60%, 2@65%'), { exercise: '1-arm DB row', sets: [{ reps: 2, percent: 60 }, { reps: 2, percent: 65 }] });
  assert.deepEqual(parse('Zone 2 row 2x3 @ 70%'), { exercise: 'Zone 2 row', sets: [{ reps: 3, percent: 70 }, { reps: 3, percent: 70 }] });
});

test('an invalid item in a list makes the whole line not understood', () => {
  for (const line of ['Snatch 2@70%, 0@75%, 3@80%', 'Snatch 2@105%, 2@75%', 'Snatch 2@70%, 2@75%x, 1@80%', 'Press 3x5 @ 70%\nBench 3x5 @ 70%']) {
    assert.equal(parse(line), null, line);
  }
});

test('the ways a whiteboard says it: 1RM after the percentage, "sets of", sets before the lift', () => {
  const want = { exercise: 'Back squat', sets: same(5, 3, 75) };
  for (const line of [
    'Back squat 5x3 @ 75% 1RM', 'Back squat 5x3 @ 75% of 1RM', 'Back squat 5x3 @75% of your 1 rep max',
    'Back squat 5 sets of 3 @ 75%', 'Back squat: 5 sets of 3 reps at 75%', 'Back squat 5x3 reps @ 75%',
    '5x3 Back squat @ 75%', '5 sets of 3 Back squat at 75% of 1RM', 'Back squat - 5x3 @ 75%', 'Back squat 5x3 @ 75%.',
  ]) assert.deepEqual(parse(line), want, line);
  assert.deepEqual(parse('Snatch 2@70%, 1@80% of 1RM'), { exercise: 'Snatch', sets: [{ reps: 2, percent: 70 }, { reps: 1, percent: 80 }] });
  assert.deepEqual(parse('Clean: build to 70% of 1RM over 2 sets of 2'), { exercise: 'Clean', sets: [{ reps: 2, percent: 65 }, { reps: 2, percent: 70 }] });
});

test('a percentage of something else, or an absurd count, is not understood', () => {
  for (const line of ['Back squat 5x3 @ 75% of 3RM', 'Back squat 5x3 @ 75% of bodyweight', 'Back squat 51x3 @ 75%', 'Back squat 999999999x3 @ 75%', 'Clean: build to 80% over 999999999 sets', '5x3 @ 75%', '5 sets of 3 @ 75%']) {
    assert.equal(parse(line), null, line);
  }
  assert.equal(parse('Back squat 50x1 @ 50%').sets.length, 50);
});

test('two-digit counts are read whole, and a number alone is not an exercise', () => {
  const build = parse('Clean: build to 80% over 10 sets of 2');
  assert.deepEqual([build.sets.length, build.sets[0], build.sets[9]], [10, { reps: 2, percent: 35 }, { reps: 2, percent: 80 }]);
  assert.equal(parse('Clean: build to 80% over 5 sets of 2 reps').sets[0].reps, 2);
  assert.deepEqual(parse('Back squat 12 sets of 10 @ 50%').sets, same(12, 10, 50));
  for (const line of ['15x3 @ 75%', '12@70%', '15 sets of 3 @ 75%']) assert.equal(parse(line), null, line);
});

test('no lookbehind, which older Safari cannot load', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['strength-line', 'suggest-weights']) {
    assert.doesNotMatch(readFileSync(new URL(`../src/lib/${f}.js`, import.meta.url), 'utf8'), /\(\?<[!=]/, f);
  }
});
