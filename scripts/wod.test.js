/**
 * The WOD on a workout: its format, Rx or scaled, its score, and the history
 * of a named one (src/lib/wod.js). Pure rules, shared by server and app.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  WOD_FORMATS, SCALINGS, scoreKind, cleanWod, parseClock, fmtClock, fmtScore, betterScore, hasWodScore, wodHistory,
} from '../src/lib/wod.js';

test('formats and what each is scored in', () => {
  assert.deepEqual(WOD_FORMATS, ['for_time', 'amrap', 'emom', 'ladder']);
  assert.deepEqual(SCALINGS, ['rx', 'scaled']);
  assert.deepEqual(WOD_FORMATS.map(scoreKind), ['time', 'rounds', 'rounds', 'reps']);
  assert.equal(scoreKind('nope'), null);
});

test('clock text to seconds and back', () => {
  for (const [text, sec] of [['4:32', 272], ['0:45', 45], [':45', 45], ['12:00', 720], ['1:02:05', 3725], [' 75:10 ', 4510]]) assert.equal(parseClock(text), sec, text);
  for (const bad of ['', null, undefined, '45', '4:5', '4:75', '1:75:10', 'abc', '-1:20', '4:32:', '0:00']) assert.equal(parseClock(bad), null, String(bad));
  assert.deepEqual([45, 272, 720, 3725].map(fmtClock), ['0:45', '4:32', '12:00', '1:02:05']);
});

test('a WOD is kept as its known fields only', () => {
  assert.deepEqual(cleanWod({
    format: 'for_time', name: '  Fran  ', description: ' 21-15-9 \n Thrusters ', cap_sec: '600', scaling: 'rx',
    score: { time_sec: 272.4, junk: 1 }, junk: true,
  }), { format: 'for_time', name: 'Fran', description: '21-15-9 \n Thrusters', cap_sec: 600, scaling: 'rx', score: { time_sec: 272 } });
  // Everything but the format can be missing: always the same keys.
  const empty = { format: 'amrap', name: null, description: null, cap_sec: null, scaling: null, score: null };
  assert.deepEqual(cleanWod({ format: 'amrap' }), empty);
  assert.deepEqual(cleanWod({ format: 'amrap', name: ' ', description: '', cap_sec: -5, scaling: 'RX+', score: 'x' }), empty);
});

test('stored JSON text reads as the object; anything without a known format is no WOD', () => {
  assert.equal(cleanWod(JSON.stringify({ format: 'emom', name: 'E' })).name, 'E');
  for (const bad of [null, undefined, '', '{broken', '[]', 'null', 5, [], {}, { format: 'tabata' }]) assert.equal(cleanWod(bad), null, String(bad));
});

test('long text is cut: name 100, description 2000', () => {
  const w = cleanWod({ format: 'amrap', name: 'n'.repeat(150), description: 'd'.repeat(3000) });
  assert.deepEqual([w.name.length, w.description.length], [100, 2000]);
});

test('scores: only what the format is scored in', () => {
  const s = (format, score) => cleanWod({ format, score }).score;
  assert.deepEqual(s('for_time', { time_sec: 300, rounds: 3 }), { time_sec: 300 });
  assert.equal(s('for_time', { time_sec: 0 }), null);
  assert.equal(s('for_time', { rounds: 3, reps: 5 }), null, 'reps alone do not say it was capped');
  assert.deepEqual(s('for_time', { capped: true, reps: 75, time_sec: 600 }), { capped: true, reps: 75 });
  assert.deepEqual(s('for_time', { capped: true }), { capped: true, reps: 0 });
  assert.deepEqual(s('amrap', { rounds: 7, reps: 12 }), { rounds: 7, reps: 12 });
  assert.deepEqual(s('amrap', { rounds: 7 }), { rounds: 7, reps: 0 });
  assert.deepEqual(s('amrap', { rounds: 0, reps: 9 }), { rounds: 0, reps: 9 });
  assert.equal(s('amrap', { rounds: 0, reps: 0 }), null);
  assert.equal(s('amrap', { rounds: -1, reps: 4 }), null);
  assert.deepEqual(s('emom', { rounds: '10' }), { rounds: 10, reps: 0 });
  assert.deepEqual(s('ladder', { reps: 84, rounds: 2 }), { reps: 84 });
  assert.equal(s('ladder', { reps: null }), null);
});

test('scores as text', () => {
  assert.equal(fmtScore('for_time', { time_sec: 272 }), '4:32');
  assert.equal(fmtScore('for_time', { capped: true, reps: 75 }), 'CAP + 75');
  assert.equal(fmtScore('for_time', { capped: true, reps: 0 }), 'CAP');
  assert.equal(fmtScore('amrap', { rounds: 7, reps: 12 }), '7 + 12');
  assert.equal(fmtScore('emom', { rounds: 10, reps: 0 }), '10');
  assert.equal(fmtScore('ladder', { reps: 84 }), '84');
  assert.equal(fmtScore('ladder', null), '');
});

test('which score is better: strictly, and any score beats none', () => {
  const better = (f, a, b) => { assert.equal(betterScore(f, a, b), true); assert.equal(betterScore(f, b, a), false); };
  better('for_time', { time_sec: 200 }, { time_sec: 201 });
  better('for_time', { time_sec: 900 }, { capped: true, reps: 500 });
  better('for_time', { capped: true, reps: 80 }, { capped: true, reps: 75 });
  better('amrap', { rounds: 8, reps: 0 }, { rounds: 7, reps: 29 });
  better('amrap', { rounds: 7, reps: 3 }, { rounds: 7, reps: 2 });
  better('ladder', { reps: 85 }, { reps: 84 });
  better('ladder', { reps: 1 }, null);
  assert.equal(betterScore('ladder', { reps: 84 }, { reps: 84 }), false);
  assert.equal(betterScore('ladder', null, null), false);
});

test('a workout row has a WOD score only when one was entered', () => {
  assert.equal(hasWodScore({ wod: JSON.stringify({ format: 'ladder', score: { reps: 3 } }) }), true);
  assert.equal(hasWodScore({ wod: { format: 'ladder', score: null } }), false);
  assert.equal(hasWodScore({ wod: null }), false);
  assert.equal(hasWodScore(null), false);
});

const row = (id, date, wod, extra = {}) => ({ id, date, wod: JSON.stringify(wod), ...extra });
const fran = (sec, scaling, name = 'Fran') => ({ format: 'for_time', name, scaling, score: { time_sec: sec } });

test('history: one entry per named WOD, attempts newest first, a best for Rx and for scaled', () => {
  const list = wodHistory([
    row(1, '2026-10-01', fran(400, 'scaled')),
    row(2, '2026-11-01', fran(350, 'rx', ' fran ')),
    row(3, '2026-12-01', fran(300, 'scaled', 'FRAN')),
    row(4, '2026-11-15', fran(360, 'rx')),
    row(5, '2026-12-10', { format: 'amrap', name: 'Cindy', scaling: 'rx', score: { rounds: 15, reps: 4 } }),
  ]);
  assert.deepEqual(list.map(w => w.name), ['Cindy', 'FRAN'], 'most recently done first, named as last written');
  const f = list[1];
  assert.equal(f.format, 'for_time');
  assert.deepEqual(f.attempts.map(a => a.workout_id), [3, 4, 2, 1]);
  assert.deepEqual(f.attempts[0], { workout_id: 3, date: '2026-12-01', scaling: 'scaled', score: { time_sec: 300 } });
  assert.deepEqual([f.best.rx.workout_id, f.best.scaled.workout_id], [2, 3]);
  assert.equal(list[0].best.scaled, null);
});

test('history: a tie keeps the first time it was reached, in any row order', () => {
  const rows = [row(1, '2026-10-01', fran(300, 'rx')), row(2, '2026-11-01', fran(300, 'rx'))];
  for (const r of [rows, [...rows].reverse()]) assert.equal(wodHistory(r)[0].best.rx.workout_id, 1);
});

test('history: same name in another format is another WOD; Rx not said is listed but holds no best', () => {
  const list = wodHistory([
    row(1, '2026-10-01', fran(300, null)),
    row(2, '2026-10-02', { format: 'amrap', name: 'Fran', scaling: 'rx', score: { rounds: 3, reps: 0 } }),
  ]);
  assert.equal(list.length, 2);
  assert.deepEqual(list[1].best, { rx: null, scaled: null });
  assert.equal(list[1].attempts.length, 1);
});

test('history leaves out: no name, no score, deleted, no WOD', () => {
  assert.deepEqual(wodHistory([
    row(1, '2026-10-01', { format: 'ladder', score: { reps: 4 } }),
    row(2, '2026-10-01', { format: 'ladder', name: 'X' }),
    row(3, '2026-10-01', fran(300, 'rx'), { deleted_at: '2026-10-02' }),
    { id: 4, date: '2026-10-01', wod: null },
  ]), []);
  assert.deepEqual(wodHistory(null), []);
});

test('no imports: the server loads it from the image', () => {
  assert.doesNotMatch(readFileSync(new URL('../src/lib/wod.js', import.meta.url), 'utf8'), /^import /m);
});
