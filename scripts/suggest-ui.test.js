/** The % Work tab in Gym Tools and its weight-step setting (issue #6). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('Gym Tools has the tab in the sheet and in the desktop rail', () => {
  const tools = read('../src/components/diary/GymTools.svelte');
  assert.equal(tools.match(/<PercentWork\b/g).length, 2);
  assert.equal(tools.match(/tab = 'percent'/g).length, 2);
});

test('the panel only shows what suggestStrengthWeights says', () => {
  const panel = read('../src/components/diary/PercentWork.svelte');
  assert.match(panel, /from '\.\.\/\.\.\/lib\/suggest-weights\.js'/);
  assert.match(panel, /LtApi\.getRecords\(\)/);
  assert.match(panel, /LtApi\.getExercises\(\)/);
  assert.match(panel, /weightStep\(\$weightStepSetting, \$weightUnit\)/);
  assert.doesNotMatch(panel, /fetch\(|e1rm|\/ 30|\* percent/, 'no arithmetic of its own');
  for (const reason of ['not_understood', 'no_match', 'no_records', 'unclear']) assert.ok(panel.includes(`'${reason}'`), reason);
});

test('the step is a saved setting that allows 1 kg', () => {
  const store = read('../src/stores/settings.js');
  assert.match(store.slice(store.indexOf('SERVER_SETTINGS'), store.indexOf(']);')), /'weightStep'/);
  assert.match(store, /export const weightStepSetting\s*= createSettingStore\('weightStep', null\)/);
  const page = read('../src/components/settings/SettingsWorkout.svelte');
  assert.match(page, /\$weightStepSetting/);
  assert.match(page, /\[0\.5, 1, 2, 2\.5, 5\]/);
  assert.match(page, /\[1, 2, 2\.5, 5, 10\]/);
});

test('every language has the words', () => {
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]);
  const en = JSON.parse(read('../src/i18n/en.json'));
  const want = keys(en.gym_tools.percent_work);
  assert.ok(want.length >= 7);
  for (const l of ['de', 'es', 'it', 'nl', 'ru', 'zh-Hans']) {
    const t = JSON.parse(read(`../src/i18n/${l}.json`));
    assert.deepEqual(keys(t.gym_tools.percent_work).sort(), [...want].sort(), l);
    assert.ok(t.settings_workout.logging.weight_step && t.settings_workout.logging.weight_step_desc, l);
  }
});
