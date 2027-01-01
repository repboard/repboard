/** The best set on a collapsed exercise card (bestSetLabel in src/lib/workout.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestSetLabel } from '../src/lib/workout.js';

const done = (s) => ({ completed: true, ...s });

test('the heaviest set wins, and of two at one weight the one with more reps', () => {
  assert.equal(bestSetLabel({}, [done({ weight: 80, reps: 5 }), done({ weight: 85, reps: 3 }), done({ weight: 60, reps: 12 })]), '85×3');
  assert.equal(bestSetLabel({}, [done({ weight: 85, reps: 2 }), done({ weight: 85, reps: 4 })]), '85×4');
  assert.equal(bestSetLabel({}, [done({ weight: '100', reps: '1' }), done({ weight: '95', reps: '3' })]), '100×1');
});

test('warm-ups, sets not done and empty sets are left out', () => {
  assert.equal(bestSetLabel({}, [done({ weight: 90, reps: 5, warmup: true }), { weight: 95, reps: 3, completed: false }, done({ weight: 100, reps: 0 }), done({ weight: 70, reps: 5 })]), '70×5');
  assert.equal(bestSetLabel({}, []), '');
  assert.equal(bestSetLabel({}, null), '');
  assert.equal(bestSetLabel({}, [done({ weight: 100 })]), '');
});

test('bodyweight reps show no zero weight', () => {
  assert.equal(bestSetLabel({}, [done({ weight: 0, reps: 12 }), done({ reps: 15 })]), '×15');
});

test('left and right reps, holds, distance and calories', () => {
  assert.equal(bestSetLabel({ load_type: 'unilateral' }, [done({ weight: 20, reps: 16, reps_l: 8, reps_r: 8 })]), '20×8/8');
  assert.equal(bestSetLabel({ set_type: 'time' }, [done({ duration_sec: 45 }), done({ duration_sec: 75 })]), '1:15');
  assert.equal(bestSetLabel({ set_type: 'distance', distance_unit: 'm' }, [done({ weight: 90, distance_m: 20 }), done({ weight: 70, distance_m: 40 })], 'm'), '90×20 m');
  assert.equal(bestSetLabel({ set_type: 'calories' }, [done({ calories: 15 }), done({ calories: 20 })]), '20 cal');
});
