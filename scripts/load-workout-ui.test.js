/** The Load Workout picker (src/components/diary/LoadWorkout.svelte). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the picker lists by the shared rules and hands the choice to the Diary', () => {
  const c = read('../src/components/diary/LoadWorkout.svelte');
  assert.match(c, /from '\.\.\/\.\.\/lib\/load-list\.js'/);
  assert.match(c, /LtApi\.getWodHistory\(\)/);
  assert.match(c, /LtApi\.getRecentWorkouts\(/);
  assert.match(c, /dispatch\('wod', plannedCopy\(/);
  assert.match(c, /dispatch\('workout', /);
  assert.match(c, /includesFolded/, 'search ignores case and accents');
  assert.doesNotMatch(c, /saveWorkout|fetch\(/, 'the Diary saves, not the picker');
});

test('every language has the words', () => {
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]);
  const want = keys(JSON.parse(read('../src/i18n/en.json')).load_workout).sort();
  assert.ok(want.length >= 12);
  for (const l of ['de', 'es', 'it', 'nl', 'ru', 'zh-Hans']) assert.deepEqual(keys(JSON.parse(read(`../src/i18n/${l}.json`)).load_workout).sort(), want, l);
});
