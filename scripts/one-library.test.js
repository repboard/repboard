/**
 * One exercise library: Free Exercise DB. wger and both ExerciseDB sources
 * are gone, so the same lift is not offered three times.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const ROOT = new URL('../', import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const files = (dir) => readdirSync(join(ROOT, dir)).flatMap((f) => {
  if (f === 'node_modules' || f === 'dist') return [];
  const p = `${dir}/${f}`;
  return statSync(join(ROOT, p)).isDirectory() ? files(p) : /\.(js|svelte)$/.test(f) ? [p] : [];
});

test('Free Exercise DB is the only library there is code for', () => {
  for (const dir of ['server/exercise-sources', 'src/lib/exercise-sources']) {
    for (const f of ['wger.js', 'exercisedb.js', 'exercisedb-oss.js']) assert.equal(existsSync(join(ROOT, dir, f)), false, `${dir}/${f}`);
    assert.equal(existsSync(join(ROOT, dir, 'free-db.js')), true);
  }
});

test('the server and the app each list one source', () => {
  for (const f of ['server/exercise-sources/index.js', 'src/lib/api-native.js']) {
    const ids = [...read(f).matchAll(/\bid:\s*'(wger|free-db|exercisedb|exercisedb-oss)'/g)].map((m) => m[1]);
    assert.deepEqual(ids, ['free-db'], f);
  }
});

test('nothing calls the removed libraries', () => {
  for (const f of [...files('src'), ...files('server')]) {
    const t = read(f);
    assert.doesNotMatch(t, /sync-wger|syncWger|wgerEnabled|seedFromWger|fetchWgerRows|seedFromExerciseDb|fetchExerciseDb|wger\.de|rapidapi\.com|oss\.exercisedb\.dev/i, f);
  }
});

test('the wizard and Settings no longer ask for a RapidAPI key', () => {
  assert.doesNotMatch(read('src/routes/Wizard.svelte'), /rapidapi|exercisedb|wger/i);
  assert.doesNotMatch(read('src/components/settings/SettingsCatalog.svelte'), /rapidapi/i);
  assert.doesNotMatch(read('src/i18n/en.json'), /wger|rapidapi|exercisedb/i);
});
