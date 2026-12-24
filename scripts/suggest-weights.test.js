/**
 * suggestStrengthWeights (issue #5): a written strength line and the user's
 * own records in, the weight for each planned set out.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestStrengthWeights as suggest, weightStep } from '../src/lib/suggest-weights.js';
import { newRecord, accumulateRecord } from '../server/lib/volume.js';

const lib = (...names) => names.map((name, i) => ({ id: i + 1, name }));
const rec = (exerciseId, name, e1rm) => ({ exerciseId: String(exerciseId), name, e1rm, maxWeight: e1rm });
const exercises = lib('Barbell Back Squat', 'Front Squat', 'Bench Press', 'Leg Press', 'Clean & Jerk', 'Pull-up', 'Romanian Deadlift', 'Deadlift', 'Press Francés');

test('each set gets its weight, from the estimated 1RM on the records page', () => {
  assert.deepEqual(suggest('Front squat 2x3 @ 75%', { exercises, records: [rec(2, 'Front Squat', 112)], step: 2.5 }), {
    ok: true, exercise: 'Front squat', match: { id: 2, name: 'Front Squat' },
    reference: { weight: 112, source: 'estimated' }, step: 2.5,
    sets: [{ reps: 3, percent: 75, weight: 85 }, { reps: 3, percent: 75, weight: 85 }],
  });
  const build = suggest('Front squat: build to 80% over 3 sets', { exercises, records: [rec(2, 'Front Squat', 101)], step: 1 });
  assert.deepEqual(build.sets, [{ reps: null, percent: 70, weight: 71 }, { reps: null, percent: 75, weight: 76 }, { reps: null, percent: 80, weight: 81 }]);
});

test('the reference is the record itself, whatever set made it', () => {
  const r = newRecord('Deadlift');
  accumulateRecord(r, {}, { completed: true, weight: 100, reps: 12 }, '2026-12-01');
  const out = suggest('Deadlift 1x5 @ 70%', { exercises, records: [{ exerciseId: '8', ...r }], step: 2.5 });
  assert.equal(out.reference.weight, r.e1rm);
  assert.equal(r.e1rm, 140);
  assert.equal(out.sets[0].weight, 97.5, '98 to the nearest 2.5');
});

test('names match however they are written, and only when it is clear which lift is meant', () => {
  const records = exercises.map(e => rec(e.id, e.name, 100));
  const match = (name) => suggest(`${name} 1x1 @ 50%`, { exercises, records, step: 2.5 }).match?.name ?? null;
  for (const [written, name] of [
    ['back squat', 'Barbell Back Squat'], ['Back Squats', 'Barbell Back Squat'], ['FRONT  SQUAT', 'Front Squat'],
    ['Clean and jerk', 'Clean & Jerk'], ['pull ups', 'Pull-up'], ['Pullup', 'Pull-up'],
    ['RDL', 'Romanian Deadlift'], ['deadlift', 'Deadlift'], ['press frances', 'Press Francés'], ['BB bench press', 'Bench Press'],
  ]) assert.equal(match(written), name, written);
  for (const unclear of ['Press', 'Squat']) assert.equal(match(unclear), null, unclear);
  assert.equal(match('Snatch'), null);
});

test('an unclear name offers the lifts it could be, those with records first; choosing one settles it', () => {
  const opts = { exercises, records: [rec(4, 'Leg Press', 200), rec(3, 'Bench Press', 100)], step: 2.5 };
  const out = suggest('Press 3x5 @ 60%', opts);
  assert.deepEqual([out.ok, out.reason, out.exercise], [false, 'unclear', 'Press']);
  assert.deepEqual(out.candidates.map(c => c.name), ['Bench Press', 'Leg Press'], 'only lifts a weight can be worked out for');
  const chosen = suggest('Press 3x5 @ 60%', { ...opts, exerciseId: out.candidates[0].id });
  assert.deepEqual([chosen.ok, chosen.match.name, chosen.sets[0].weight], [true, 'Bench Press', 60]);
  assert.equal(suggest('Press 3x5 @ 60%', { ...opts, exerciseId: '3' }).match.name, 'Bench Press', 'an id as text too');
});

test('a single looser match is offered, never assumed', () => {
  const out = suggest('Squat 3x5 @ 60%', { exercises: lib('Goblet Squat'), records: [rec(1, 'Goblet Squat', 40)], step: 2.5 });
  assert.deepEqual([out.reason, out.candidates.map(c => c.name)], ['unclear', ['Goblet Squat']]);
});

test('no weight: each reason is its own', () => {
  const why = (text, records = []) => { const r = suggest(text, { exercises, records, step: 2.5 }); return [r.ok, r.reason]; };
  assert.deepEqual(why('21-15-9 thrusters'), [false, 'not_understood']);
  assert.deepEqual(why(''), [false, 'not_understood']);
  assert.deepEqual(why('Snatch 3x2 @ 70%'), [false, 'no_match']);
  assert.deepEqual(why('Front squat 3x2 @ 70%'), [false, 'no_records']);
  assert.deepEqual(why('Press 3x2 @ 70%'), [false, 'no_records'], 'could be several, none with a record');
  assert.deepEqual(why('Front squat 3x2 @ 70%', [{ exerciseId: '2', name: 'Front Squat', e1rm: 0, maxDuration: 60 }]), [false, 'no_records'], 'a hold has no 1RM');
  assert.equal(suggest('Front squat 3x2 @ 70%', { exercises, records: [], step: 2.5 }).match.name, 'Front Squat');
});

test('a lift gone from the library still counts by its records, and two of one name use the one with records', () => {
  assert.equal(suggest('Yoke walk 1x1 @ 50%', { exercises: [], records: [rec(99, 'Yoke Walk', 200)], step: 2.5 }).sets[0].weight, 100);
  const twins = [{ id: 1, name: 'Snatch' }, { id: 2, name: 'Snatch' }];
  assert.equal(suggest('Snatch 1x1 @ 50%', { exercises: twins, records: [rec(2, 'Snatch', 80)], step: 2.5 }).match.id, 2);
});

test('weightStep: what is set, else 2.5 kg or 5 lb', () => {
  assert.equal(weightStep(null, 'kg'), 2.5);
  assert.equal(weightStep(undefined, 'lbs'), 5);
  assert.equal(weightStep(1, 'kg'), 1);
  assert.equal(weightStep('1', 'kg'), 1, 'a setting can come back as text');
  for (const bad of [0, -1, NaN, 'x', '', Infinity]) assert.equal(weightStep(bad, 'kg'), 2.5, String(bad));
});

test('missing data never throws, and inputs are left as they were', () => {
  assert.equal(suggest('Snatch 1x1 @ 50%').reason, 'no_match');
  assert.equal(suggest('Snatch 1x1 @ 50%', { exercises: null, records: [null, {}] }).reason, 'no_match');
  assert.equal(suggest(null, {}).reason, 'not_understood');
  const records = Object.freeze([Object.freeze(rec(2, 'Front Squat', 100))]);
  assert.equal(suggest('Front squat 1x1 @ 50%', { exercises: Object.freeze([...exercises]), records }).step, 2.5, 'step has a default');
});

test('names in other alphabets match too', () => {
  const others = lib('Приседания со штангой', '深蹲');
  const records = others.map(e => rec(e.id, e.name, 100));
  assert.equal(suggest('приседания со штангой 1x1 @ 50%', { exercises: others, records, step: 2.5 }).match?.id, 1);
  assert.equal(suggest('深蹲 1x1 @ 50%', { exercises: others, records, step: 2.5 }).match?.id, 2);
});

test('the lift you do is used, not a namesake in the library you have never done', () => {
  const library = lib('Front Barbell Squat', 'Front Squat (Clean Grip)', 'Barbell Squat', 'Barbell Deadlift', 'Deadlift with Bands', 'Sumo Deadlift');
  const run = (text, ...records) => suggest(text, { exercises: library, records, step: 2.5 });
  const front = run('Front squat 3@50%', rec(2, 'Front Squat (Clean Grip)', 100));
  assert.deepEqual([front.ok, front.match?.id, front.sets?.[0].weight], [true, 2, 50]);
  assert.equal(run('Back squat 1x5 @ 70%', rec(3, 'Barbell Squat', 100)).match.id, 3, 'by its gym name');
  const dead = run('Deadlift 1x5 @ 70%', rec(5, 'Deadlift with Bands', 140), rec(6, 'Sumo Deadlift', 100));
  assert.deepEqual([dead.reason, dead.candidates.map(c => c.id)], ['unclear', [5, 6]], 'others are offered, never assumed');
  assert.equal(run('Deadlift 1x5 @ 70%', rec(4, 'Barbell Deadlift', 120), rec(6, 'Sumo Deadlift', 100)).match.id, 4);
});
