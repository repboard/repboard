/** A Hyrox's parts and their optional times (src/lib/wod-parts.js). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partTimes, timesTotal, typedClock, wodParts } from '../src/lib/wod-parts.js';
import { cleanWod } from '../src/lib/wod.js';
import { BENCHMARKS } from '../src/lib/wod-benchmarks.js';
import { plannedCopy } from '../src/lib/load-list.js';

const named = (name) => BENCHMARKS.find((b) => b.name === name);
const parts = (name) => wodParts(named(name)).parts;
const typed = (description) => wodParts({ format: 'for_time', description }).parts;

test('a Hyrox sim is a run before each of its eight stations', () => {
  const p = parts('Hyrox Sim');
  assert.equal(p.length, 16);
  assert.deepEqual(p.slice(0, 4), ['Run 1 km', 'SkiErg 1000 m', 'Run 1 km', 'Sled push 50 m, 152/102 kg with the sled']);
  assert.equal(p[15], '100 wall balls 6/4 kg');
});

test('a race adds the Roxzone as one part of its own, and a half halves it all', () => {
  assert.deepEqual(parts('Hyrox Race'), [...parts('Hyrox Sim'), 'Roxzone']);
  assert.deepEqual(parts('Hyrox Half Race'), [...parts('Hyrox Half Sim'), 'Roxzone']);
  assert.deepEqual(parts('Hyrox Half Sim').slice(0, 2), ['Run 500 m', 'SkiErg 500 m']);
  assert.deepEqual(wodParts(named('Hyrox Sim')).notes, ['Run 1 km before each station, Open weights']);
});

test('only a Hyrox has parts: every other WOD is one score', () => {
  for (const b of BENCHMARKS) assert.equal(wodParts(b).parts.length > 0, b.group === 'hyrox', b.name);
  assert.deepEqual(typed('5 rounds\n12 deadlifts\n9 hang power cleans'), []);
  assert.deepEqual(typed(null), []);
  assert.deepEqual(wodParts(null).parts, []);
});

test('one typed by hand reads the same way', () => {
  assert.deepEqual(typed('Saturday\nRun 800 m before each station\n1) Row 750 m\n\nWall balls x 50'), ['Run 800 m', 'Row 750 m', 'Run 800 m', 'Wall balls x 50']);
});

test('kept with the WOD when any part is timed, and only then', () => {
  const base = { format: 'for_time', description: 'x' };
  assert.ok(!('splits' in cleanWod({ ...base, splits: [{ name: 'a', time_sec: null }] })));
  assert.ok(!('splits' in cleanWod({ ...base, format: 'amrap', splits: [{ name: 'a', time_sec: 9 }] })));
  const wod = cleanWod({ ...base, splits: [{ name: '10 burpees', time_sec: '45' }, { name: '500 m row', time_sec: -3, x: 1 }, null].slice(0, 2) });
  assert.deepEqual(wod.splits, [{ name: '10 burpees', time_sec: 45 }, { name: '500 m row', time_sec: null }]);
  assert.equal(wod.score, null, 'a part time alone is no score');
  assert.ok(!('splits' in plannedCopy(wod)), 'doing it again starts fresh');
});

test('times stay with their part when the text is corrected', () => {
  const text = (...stations) => ['Run 1 km before each station', ...stations].join('\n');
  const splits = [['Run 1 km', 300], ['Row 1000 m', 240], ['Run 1 km', 310], ['Sled push 152 kg', 180]].map(([name, time_sec]) => ({ name, time_sec }));
  const rows = (description) => partTimes({ format: 'for_time', description, splits });
  const times = (...stations) => rows(text(...stations)).map((r) => r.time_sec);
  assert.deepEqual(times('Row 1000 m', 'Sled push 125 kg'), [300, 240, 310, 180]);
  assert.deepEqual(times('Row 1000 m'), [300, 240]);
  assert.deepEqual(times('SkiErg 1000 m', 'Row 1000 m', 'Sled push 152 kg'), [300, null, 310, 240, null, 180]);
  assert.deepEqual(timesTotal(rows(text('Row 1000 m', 'Sled push 152 kg'))), { count: 4, sec: 1030 });
});

test('a time typed on a number pad', () => {
  for (const [text, sec] of [['432', 272], ['4:32', 272], ['4.32', 272], ['45', 45], ['90', 90], ['10205', 3725], ['1:02:05', 3725], ['1000', 600]]) {
    assert.equal(typedClock(text), sec, text);
  }
  for (const bad of ['', '0', '475', 'fast', '4:3', '1234567', null]) assert.equal(typedClock(bad), null, String(bad));
});
