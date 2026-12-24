/**
 * planned-workout.js: how a workout is prepared before it is done, in two
 * identical copies, src/lib (the Diary, Trace, the phone app) and server/lib
 * (log_set over MCP and /api/v1, the statistics).
 *
 * - The two copies are the same file and give the same answers.
 * - Auto Warm-Ups climb from the bar to below the working weight.
 * - logIntoSets fills the next planned set still to do, of the same kind,
 *   and adds a set when none is left (issue #140).
 * log-set-planned.test.js runs the server side end to end.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const client = await import('../src/lib/planned-workout.js');
const server = await import('../server/lib/planned-workout.js');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the two copies are the same file', () => {
  assert.equal(read('../src/lib/planned-workout.js'), read('../server/lib/planned-workout.js'));
});

test('the moved helpers are still where every caller imports them from', async () => {
  const workout = await import('../src/lib/workout.js');
  assert.equal(workout.parseDuration, client.parseDuration);
  assert.equal(workout.generateWarmupSets, client.generateWarmupSets);
  assert.equal(workout.lastCompletedSession, client.lastCompletedSession);
});

test('the Diary, Trace and the server go through it', () => {
  const diary = read('../src/routes/Diary.svelte');
  assert.match(diary, /import \{ generateWarmupSets \} from '\.\.\/lib\/planned-workout\.js';/);
  const tools = read('../src/lib/aiTools.js');
  const logSet = tools.slice(tools.indexOf('async function _logSet('), tools.indexOf('async function _logBodyStat('));
  assert.match(logSet, /logIntoSets\(exs\[idx\]\.sets, \{/);
  assert.match(read('../server/lib/mcp/tools/log-set.js'), /logIntoSets\(target\.sets, sent, newSet, \{ at: new Date\(\)\.toISOString\(\) \}\)/);
});

// ── Auto Warm-Ups ───────────────────────────────────────────────────────

// The ramp as it was before the light-load fix (dev 2ebb436), to show the
// fix changed only the ramps that went down or repeated a weight.
function warmupsBefore(workingWeight, unit = 'lbs') {
  const W = parseFloat(workingWeight) || 0;
  const bar = unit === 'kg' ? 20 : 45;
  const step = unit === 'kg' ? 2.5 : 5;
  const roundTo = (n) => Math.round(n / step) * step;
  if (W <= bar) return [];
  const sets = [bar];
  const p50 = roundTo(W * 0.5);  if (p50 > bar) sets.push(p50);
  const p70 = roundTo(W * 0.7);  if (p70 > p50) sets.push(p70);
  const p85 = roundTo(W * 0.85); if (p85 > p70) sets.push(p85);
  return sets;
}

test('warm-ups only climb, from the bar to below the working weight', () => {
  for (const lib of [client, server]) {
    const ramp = (w, unit) => lib.generateWarmupSets(w, unit).map(s => [s.weight, s.reps]);
    // A light load gets fewer steps, never a ramp that goes down.
    assert.deepEqual(ramp(25, 'kg'), [[20, 8], [22.5, 2]], '25 kg used to be 20, 17.5, 22.5');
    assert.deepEqual(ramp(30, 'kg'), [[20, 8], [25, 2]], '30 kg used to be 20, 20, 25');
    assert.deepEqual(ramp(22.5, 'kg'), [[20, 8]], '22.5 kg used to be 20, 15, 20');
    assert.deepEqual(ramp(50, 'lbs'), [[45, 8]], '50 lbs used to be 45, 35, 45');
    assert.deepEqual(ramp(60, 'lbs'), [[45, 8], [50, 2]]);
    // A load that ramps as before is unchanged.
    assert.deepEqual(ramp(100, 'kg'), [[20, 8], [50, 5], [70, 3], [85, 2]]);
    assert.deepEqual(ramp(225, 'lbs'), [[45, 8], [115, 5], [160, 3], [190, 2]]);
    // At or under the bar, or nothing usable: no warm-ups.
    for (const [w, unit] of [[20, 'kg'], [45, 'lbs'], [0, 'kg'], [-5, 'lbs'], ['', 'kg'], [null, 'lbs'], ['abc', 'kg'], [NaN, 'kg']]) {
      assert.deepEqual(ramp(w, unit), [], `${w} ${unit}`);
    }
    assert.deepEqual(ramp('25', 'kg'), ramp(25, 'kg'), 'a weight typed as text');
    assert.ok(lib.generateWarmupSets(100, 'kg').every(s => s.warmup === true && s.completed === false && s.notes === ''));
  }
});

test('warm-ups over every weight in both units: climbing, below the work, nothing else changed', () => {
  for (const lib of [client, server]) {
    let changed = 0, kept = 0;
    for (const unit of ['kg', 'lbs']) {
      const bar = unit === 'kg' ? 20 : 45;
      const top = unit === 'kg' ? 500 : 1100;
      for (let W = 0; W <= top; W += unit === 'kg' ? 0.25 : 0.5) {
        const ws = lib.generateWarmupSets(W, unit).map(s => s.weight);
        const at = `${W} ${unit}: [${ws}]`;
        if (W <= bar) { assert.deepEqual(ws, [], at); continue; }
        assert.equal(ws[0], bar, `${at} starts at the bar`);
        for (let i = 1; i < ws.length; i++) assert.ok(ws[i] > ws[i - 1], `${at} climbs`);
        assert.ok(ws.every(w => w < W), `${at} stays below the working weight`);
        assert.ok(ws.length <= 4, at);
        // Every step is a whole plate step.
        const step = unit === 'kg' ? 2.5 : 5;
        assert.ok(ws.every(w => Math.abs(w / step - Math.round(w / step)) < 1e-9), `${at} in plate steps`);
        // Where the old ramp was already sound, the new one is the same.
        const before = warmupsBefore(W, unit);
        const sound = before.every((w, i) => (i === 0 || w > before[i - 1]) && w < W);
        if (sound) { assert.deepEqual(ws, before, `${at} unchanged`); kept++; } else changed++;
      }
    }
    // The fix reaches only the light loads (under 2.5 x the bar or so).
    assert.ok(changed > 0 && kept > changed * 10, `${changed} changed, ${kept} kept`);
  }
});

// ── Logging a done set into planned ones ────────────────────────────────

test('a done set fills the first planned set still to do, of its own kind, keeping what it doesn\'t send', () => {
  for (const lib of [client, server]) {
    const sets = [
      { uuid: 'w', weight: 20, reps: 10, completed: false, warmup: true, notes: '' },
      { uuid: 'a', weight: 60, reps: 8, completed: true, notes: '' },
      { uuid: 'b', weight: 60, reps: 8, completed: false, notes: '', rpe: 8, reps_l: 4, reps_r: 4, number: 2 },
      { uuid: 'c', weight: 60, reps: 8, completed: false, notes: '' },
    ];
    const added = { uuid: 'new', weight: 0, reps: 5, completed: true, warmup: false, rpe: null };
    const working = lib.logIntoSets(sets, { reps: 6, warmup: false, completed: true }, added);
    assert.deepEqual([working.index, working.filled], [2, true]);
    assert.deepEqual(working.sets[2], { uuid: 'b', weight: 60, reps: 6, completed: true, notes: '', rpe: 8, number: 2 }, 'planned weight, RPE and round kept; the L/R target goes');
    assert.equal(sets[2].completed, false, 'the sets given are not changed');
    const warm = lib.logIntoSets(sets, { reps: 10, weight: 25, warmup: true }, added);
    assert.deepEqual([warm.index, warm.sets[0].weight, warm.sets[0].completed], [0, 25, true]);
    const held = lib.logIntoSets([{ uuid: 'h', weight: 0, reps: 0, duration_sec: 30, completed: false }], { duration_sec: 33, weight: 10, rpe: 9 }, added);
    assert.deepEqual(held.sets[0], { uuid: 'h', weight: 10, reps: 0, duration_sec: 33, completed: true, rpe: 9 }, 'the hold logged replaces the one planned');
  }
});

test('nothing left to do, a set sent as not done, or no sets: added, as before', () => {
  for (const lib of [client, server]) {
    const added = { uuid: 'new', weight: 0, reps: 5, completed: true, warmup: false, rpe: null };
    const done = [{ uuid: 'a', reps: 5, weight: 0, completed: true }];
    assert.deepEqual(lib.logIntoSets(done, { reps: 5 }, added), { sets: [...done, added], index: 1, filled: false });
    const todo = [{ uuid: 'a', reps: 5, weight: 0, completed: false }];
    const notDone = { ...added, completed: false };
    assert.deepEqual(lib.logIntoSets(todo, { reps: 5, completed: false }, notDone), { sets: [...todo, notDone], index: 1, filled: false });
    assert.deepEqual(lib.logIntoSets(undefined, { reps: 5 }, added), { sets: [added], index: 0, filled: false });
    assert.deepEqual(lib.logIntoSets([{ uuid: 'w', completed: false, warmup: true }], { reps: 5 }, added).filled, false, 'a working set never fills a warm-up');
  }
});

test('a filled set keeps when it was done, so a copy saved from before it can\'t untick it', async () => {
  const { mergeExercises } = await import('../server/lib/workout-merge.js');
  for (const lib of [client, server]) {
    const planned = [{ uuid: 's1', weight: 0, reps: 0, duration_sec: 30, completed: false }, { uuid: 's2', weight: 0, reps: 0, duration_sec: 30, completed: false }];
    const at = '2026-10-28T08:00:00.000Z';
    const { sets } = lib.logIntoSets(planned, { duration_sec: 31 }, { uuid: 'x' }, { at });
    assert.equal(sets[0].completedAt, at);
    const server = [{ uuid: 'e', exercise_id: 1, sets }];
    // An older app's save of its copy from before the fill, ticking s2.
    const stale = [{ uuid: 'e', exercise_id: 1, sets: [planned[0], { ...planned[1], duration_sec: 27, completed: true }] }];
    const merged = mergeExercises(server, stale, [], [], {}, {}).merged[0].sets;
    assert.deepEqual(merged.map(x => [x.uuid, x.duration_sec, x.completed]), [['s1', 31, true], ['s2', 27, true]]);
    // A copy loaded after it carries the time along, and its own edit stays.
    const later = [{ uuid: 'e', exercise_id: 1, sets: [{ ...sets[0], duration_sec: 33 }, sets[1]] }];
    assert.equal(mergeExercises(server, later, [], [], {}, {}).merged[0].sets[0].duration_sec, 33);
  }
});
