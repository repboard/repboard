/** One 1RM per lift (src/lib/rep-max.js): a real single, or a marked estimate. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { foldOneRm, oneRm, oneRmOf } from '../src/lib/rep-max.js';
import { newRecord, accumulateRecord } from '../server/lib/volume.js';

const set = (weight, reps, extra = {}) => ({ weight, reps, completed: true, ...extra });
const day = (date, ...sets) => ({ date, sets });

test('the heaviest single is the 1RM, even where a lighter set estimates higher', () => {
  const h = [day('2026-12-01', set(100, 1)), day('2026-12-05', set(95, 5)), day('2026-12-08', set(90, 1))];
  assert.deepEqual(oneRmOf(h), { weight: 100, date: '2026-12-01', estimated: false });
});

test('with no single it is the best estimate, with the set it comes from', () => {
  assert.deepEqual(oneRmOf([day('2026-12-01', set(100, 3)), day('2026-12-02', set(90, 3))]),
    { weight: 110, date: '2026-12-01', from: { weight: 100, reps: 3 }, estimated: true });
});

test('a heavier set of more reps outdates an old single', () => {
  const r = oneRmOf([day('2026-12-01', set(100, 1)), day('2026-12-09', set(110, 3))]);
  assert.deepEqual([r.weight, r.estimated, r.from], [121, true, { weight: 110, reps: 3 }]);
});

test('warm-ups, planned sets and timed sets never count; nothing lifted is null', () => {
  assert.equal(oneRmOf([day('2026-12-01', set(140, 1, { warmup: true }), set(150, 1, { completed: false })), { date: 'x', set_type: 'time', sets: [set(200, 1, { duration_sec: 9 })] }]), null);
  assert.equal(oneRmOf(null), null);
  assert.equal(oneRm(newRecord('a')), null);
});

test('on equal weight the first date stands, whichever order they come in', () => {
  const r = {};
  foldOneRm(r, 100, 1, '2026-12-09');
  foldOneRm(r, 100, 1, '2026-12-01');
  assert.equal(r.single.date, '2026-12-01');
  assert.equal(r.e1rmDate, '2026-12-01');
});

test('the server records give the same 1RM as the exercise page', () => {
  for (const sets of [[set(100, 1), set(95, 5)], [set(100, 1), set(110, 3)], [set(80, 8), set(90, 4)]]) {
    const r = newRecord('Squat');
    for (const s of sets) accumulateRecord(r, {}, s, '2026-12-01');
    assert.deepEqual(oneRm(r), oneRmOf([day('2026-12-01', ...sets)]));
  }
});
