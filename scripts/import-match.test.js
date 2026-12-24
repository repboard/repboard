/** Names from Hevy and Strong land on the library's own exercise. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as app from '../src/lib/workout-import/common.js';
import * as server from '../server/lib/workout-import/common.js';

const names = ['Deadlift with Bands', 'Barbell Deadlift', 'Squat Jerk', 'Barbell Squat', 'Front Squat (Clean Grip)', 'Front Barbell Squat',
  'Bench Press with Chains', 'Barbell Bench Press - Medium Grip', 'Dumbbell Bench Press', 'Standing Military Press', 'Pullups', 'Romanian Deadlift', 'Thruster', 'Seated Cable Rows'];
const library = names.map((name, i) => ({ id: i + 1, name }));

for (const [where, { matchExercise }] of Object.entries({ app, server })) {
  test(`${where}: the equipment in brackets picks the lift`, () => {
    for (const [from, to] of [
      ['Deadlift (Barbell)', 'Barbell Deadlift'], ['Squat (Barbell)', 'Barbell Squat'], ['Front Squat (Barbell)', 'Front Barbell Squat'],
      ['Bench Press (Barbell)', 'Barbell Bench Press - Medium Grip'], ['Bench Press (Dumbbell)', 'Dumbbell Bench Press'],
      ['Overhead Press (Barbell)', 'Standing Military Press'], ['Pull Up', 'Pullups'], ['Romanian Deadlift (Barbell)', 'Romanian Deadlift'],
      ['Thruster (Barbell)', 'Thruster'], ['Squat Jerk', 'Squat Jerk'], ['Deadlift with Bands', 'Deadlift with Bands'], ['Front Squat (Clean Grip)', 'Front Squat (Clean Grip)'],
    ]) assert.equal(matchExercise(from, library)?.name, to, from);
  });
  test(`${where}: looser names still match as before, and nonsense does not`, () => {
    assert.equal(matchExercise('Seated Cable Row', library)?.name, 'Seated Cable Rows');
    assert.equal(matchExercise('Zercher Carry', library), null);
    assert.equal(matchExercise('', library), null);
  });
}

test('the image has the module where the server imports it', () => {
  const docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
  for (const f of ['exercise-aliases', 'search-text']) assert.match(docker, new RegExp(`COPY src/lib/${f}\\.js /src/lib/${f}\\.js`));
});
