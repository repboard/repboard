/** The WOD card on the Diary and the WODs tab under Statistics are wired up. */
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import { cleanWod } from '../src/lib/wod.js';
import { BENCHMARKS } from '../src/lib/wod-benchmarks.js';

const url = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(url(p), 'utf8');

test('every benchmark is a valid WOD with its own name', () => {
  for (const b of BENCHMARKS) {
    assert.deepEqual(cleanWod(b), { format: b.format, name: b.name, description: b.description, cap_sec: b.cap_sec ?? null, scaling: null, score: null });
    if (b.format === 'amrap') assert.ok(b.cap_sec > 0, `${b.name} says how long`);
  }
  assert.equal(new Set(BENCHMARKS.map(b => b.name)).size, BENCHMARKS.length);
});

test('the Diary card saves through the workout, by the shared rules', { skip: !existsSync(url('../src/components/diary/WodCard.svelte')) && 'not built yet' }, () => {
  const card = read('../src/components/diary/WodCard.svelte');
  assert.match(card, /from '\.\.\/\.\.\/lib\/wod\.js'/);
  assert.match(card, /BENCHMARKS/);
  assert.match(card, /\{#if !showForm && !displayWod\}\s*<button class="wod-add"/, 'adding never replaces the WOD already there');
  assert.match(card, /\$currentSessionId !== _lastSession\) showForm = false/, 'an open form never saves onto another workout');
  assert.doesNotMatch(card, /fetch\(|LtApi/, 'the Diary saves it, not the card');
  const diary = read('../src/routes/Diary.svelte');
  assert.match(diary, /<WodCard wod=\{\$todayLog\?\.wod \?\? null\} onSave=\{saveWod\} \/>/);
  assert.match(diary, /async function saveWod\(wod\)/);
});

test('Statistics has a WODs tab', { skip: !existsSync(url('../src/components/statistics/WodHistory.svelte')) && 'not built yet' }, () => {
  const page = read('../src/routes/Statistics.svelte');
  assert.match(page, /<WodHistory /);
  assert.match(page, /id: 'wods'/);
  assert.match(read('../src/components/statistics/WodHistory.svelte'), /fmtScore/);
});
