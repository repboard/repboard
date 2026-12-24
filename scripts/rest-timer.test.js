/**
 * A rest between sets: pausing it, what is lifted next, and the phone app's
 * "Rest complete" notification (training-depth plan 6b and 6c).
 *
 * The arithmetic (pause, resume, +30s) and what comes next run for real here.
 * The store is checked by its wiring, since it pulls in Capacitor.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const {
  restLeftMs, restIsLive, restProgress, pausedRest, resumedRest, extendedRest,
  REST_ADD_SEC,
} = await import('../src/lib/rest-state.js');
const { nextUp } = await import('../src/lib/rest-next.js');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

const T0 = 1_791_700_000_000;
const running = (over = {}) => ({
  startedAt: T0, endTime: T0 + 90_000, total: 90, exerciseId: 3, exerciseName: 'Bench Press', ...over,
});

// ── Pause and resume ─────────────────────────────────────────────────────

test('pausing holds what was left, however long the pause lasts', () => {
  const p = pausedRest(running(), T0 + 18_000);
  assert.equal(p.paused, true);
  assert.equal(p.leftMs, 72_000);
  assert.equal(restLeftMs(p, T0 + 18_000), 72_000);
  assert.equal(restLeftMs(p, T0 + 600_000), 72_000, 'ten minutes later it has not moved');
  assert.equal(restIsLive(p, T0 + 600_000), true);
});

test('resuming counts on from what was left, from now', () => {
  const p = pausedRest(running(), T0 + 18_000);
  const r = resumedRest(p, T0 + 300_000);
  assert.equal(r.paused, undefined);
  assert.equal(r.leftMs, undefined);
  assert.equal(r.endTime, T0 + 300_000 + 72_000);
  assert.equal(r.total, 90, 'the bar still fills toward the whole rest');
  assert.ok(Math.abs(restProgress(r, T0 + 300_000) - 0.2) < 1e-9);
});

test('pausing twice or resuming a running rest changes nothing', () => {
  const p = pausedRest(running(), T0 + 18_000);
  assert.equal(pausedRest(p, T0 + 50_000), p);
  const r = running();
  assert.equal(resumedRest(r, T0 + 50_000), r);
});

test('+30s adds to the deadline, or to what is left while paused', () => {
  const r = extendedRest(running(), REST_ADD_SEC, T0 + 10_000);
  assert.equal(r.endTime, T0 + 120_000);
  assert.equal(r.total, 120);
  const p = extendedRest(pausedRest(running(), T0 + 30_000), 30, T0 + 40_000);
  assert.equal(p.leftMs, 90_000);
  assert.equal(p.total, 120);
  assert.equal(p.paused, true);
});

// ── What is next ─────────────────────────────────────────────────────────

const ex = (name, sets, over = {}) => ({ exercise_id: name.length, exercise_name: name, sets, ...over });
const s = (weight, reps, completed = false, over = {}) => ({ weight, reps, completed, ...over });

test('the same lift\'s next set, numbered among the working sets', () => {
  const bench = ex('Bench Press', [s(95, 5, true, { warmup: true }), s(150, 8, true), s(150, 8, true), s(150, 8), s(150, 8)]);
  const n = nextUp([bench], 0);
  assert.equal(n.name, 'Bench Press');
  assert.equal(n.number, 3);
  assert.equal(n.count, 4);
  assert.equal(n.weight, 150);
  assert.equal(n.reps, 8);
});

test('a superset goes back to the top for the next round', () => {
  const a = ex('Bench Press', [s(150, 8, true), s(150, 8)], { superset_id: 'g', superset_size: 2 });
  const b = ex('Barbell Row', [s(135, 10, true), s(135, 10)], { superset_id: 'g', superset_size: 2 });
  const n = nextUp([a, b], 1);
  assert.equal(n.name, 'Bench Press');
  assert.equal(n.superset, true);
  assert.equal(n.number, 2);
  assert.equal(n.count, 2);
});

test('an uneven pairing goes by the earliest round with work left', () => {
  // The third exercise only joins rounds 2 and 3.
  const a = ex('Squat', [s(225, 5, true), s(225, 5), s(225, 5)], { superset_id: 'g', superset_size: 3 });
  const b = ex('Lunge', [s(50, 10, true), s(50, 10), s(50, 10)], { superset_id: 'g', superset_size: 3 });
  const c = ex('Calf Raise', [s(100, 15, false, { number: 2 }), s(100, 15, false, { number: 3 })], { superset_id: 'g', superset_size: 3 });
  const n = nextUp([a, b, c], 1);
  assert.equal(n.name, 'Squat');
  assert.equal(n.number, 2);
  assert.equal(n.count, 3);
});

test('a finished lift hands off to the next one with work left', () => {
  const bench = ex('Bench Press', [s(150, 8, true), s(150, 8, true)]);
  const squat = ex('Squat', [s(135, 5, false, { warmup: true }), s(225, 5)]);
  const n = nextUp([bench, squat], 0);
  assert.equal(n.name, 'Squat');
  assert.equal(n.warmup, true, 'its warm-up comes first');
  const done = ex('Squat', [s(135, 5, true, { warmup: true }), s(225, 5)]);
  const m = nextUp([bench, done], 0);
  assert.equal(m.name, 'Squat');
  assert.equal(m.number, 1);
});

test('nothing left in the session is nothing next', () => {
  assert.equal(nextUp([ex('Bench Press', [s(150, 8, true)])], 0), null);
  assert.equal(nextUp([], 0), null);
});

test('the last set done with a lift still to add sets to: that lift is next, by name only', () => {
  const list = [ex('Barbell Row', [s(145, 8, true), s(145, 8, true)]), ex('Biceps Curl', [])];
  const next = nextUp(list, 0);
  assert.equal(next.name, 'Biceps Curl');
  assert.equal(next.noSets, true);
  // A set still to do anywhere comes first, as before.
  const withWork = [ex('Barbell Row', [s(145, 8, true)]), ex('Biceps Curl', []), ex('Face Pull', [s(30, 12)])];
  assert.equal(nextUp(withWork, 0).name, 'Face Pull');
  assert.equal(nextUp(withWork, 0).noSets, undefined);
  // In a superset too: its partner added without sets yet is next.
  const ss = { superset_id: 's1', superset_size: 2 };
  const pair = [ex('Barbell Row', [s(145, 8, true)], ss), ex('Biceps Curl', [], ss)];
  assert.equal(nextUp(pair, 0).name, 'Biceps Curl');
});

test('the rest bar names what is next, never the lift just finished', () => {
  assert.match(diary, /exerciseName: next \? next\.name \|\| '' : '',/);
  assert.doesNotMatch(diary, /exerciseName: next\?\.name \|\| nextEx\.exercise_name/);
});

// ── Wiring ───────────────────────────────────────────────────────────────

const store = read('../src/stores/restTimer.js');
const bar = read('../src/components/diary/RestTimer.svelte');
const diary = read('../src/routes/Diary.svelte');

test('the rest bar pauses and resumes, on the web as in the app', () => {
  assert.match(store, /export function pauseRest\(\)/);
  assert.match(store, /export function resumeRest\(\)/);
  assert.match(bar, /paused \? resumeRest\(\) : pauseRest\(\)/);
});

test('pausing takes the notification down; resuming schedules it only from the background', () => {
  const pause = store.slice(store.indexOf('export function pauseRest'), store.indexOf('export function resumeRest'));
  assert.match(pause, /_clearBeeps\(\)/);
  assert.match(pause, /_cancelNativeFinish\(\)/);
  const resume = store.slice(store.indexOf('export function resumeRest'), store.indexOf('export function stopRest'));
  assert.match(resume, /_scheduleBeeps\(next\.endTime\)/);
  assert.match(resume, /visibilityState === 'hidden'[\s\S]*_scheduleNativeFinish\(next\)/);
});

test('+30s in the app schedules no notification over the app\'s own countdown', () => {
  const add = store.slice(store.indexOf('export function addRestTime'), store.indexOf('export function pauseRest'));
  assert.match(add, /visibilityState === 'hidden'[\s\S]*_scheduleNativeFinish\(next\)/);
});

test('a paused rest survives a reload, and a running one past its end does not', () => {
  assert.match(store, /if \(state\.paused\) \{\s*if \(Number\(state\.leftMs\) > 0\) return state;/);
});

test('the notification is scheduled only for the rest as it now is, with the app still away', () => {
  const fin = store.slice(store.indexOf('async function _scheduleNativeFinish'), store.indexOf('async function _cancelNativeFinish'));
  const check = fin.indexOf("if (document.visibilityState !== 'hidden' || !cur || cur.paused || cur.endTime !== state.endTime) return;");
  assert.ok(check > 0 && check < fin.indexOf('LocalNotifications.schedule('));
});
