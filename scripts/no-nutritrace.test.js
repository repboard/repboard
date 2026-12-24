/** RepBoard has no NutriTrace connection, and its only donation link is its own. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const ROOT = new URL('../', import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const files = (dir) => readdirSync(join(ROOT, dir)).flatMap((f) => {
  if (f === 'node_modules' || f === 'dist') return [];
  const p = `${dir}/${f}`;
  return statSync(join(ROOT, p)).isDirectory() ? files(p) : /\.(js|svelte|json)$/.test(f) ? [p] : [];
});

test('the NutriTrace connection is gone from the app and the server', () => {
  for (const f of ['src/components/settings/SettingsFederation.svelte', 'server/routes/nt-federation.js']) assert.equal(existsSync(join(ROOT, f)), false, f);
  for (const f of [...files('src'), ...files('server')]) {
    assert.doesNotMatch(read(f), /nt-federation|SettingsFederation|settings_federation|ntFederation|ntConnectionVerified|pushWorkoutToNutriTrace/, f);
  }
});

test('no language file mentions NutriTrace', () => {
  for (const f of files('src/i18n')) assert.doesNotMatch(read(f), /nutritrace/i, f);
});

test('a NutriTrace token an old database still holds is never sent to the browser', () => {
  assert.match(read('server/lib/secret-setting-keys.js'), /WRITE_ONLY_SETTINGS = [^;]*'ntInstanceToken'/);
});

test('the only donation link is RepBoard\'s own', () => {
  for (const f of [...files('src'), 'README.md']) assert.doesNotMatch(read(f), /ko-fi|github\.com\/sponsors\/(?!jackpenny101\b)/i, f);
  assert.match(read('src/components/settings/SettingsSupport.svelte'), /github\.com\/sponsors\/jackpenny101/);
  assert.match(read('.github/FUNDING.yml'), /^github: jackpenny101$/m);
});

test('About still credits LiftTrace', () => {
  assert.match(read('src/components/settings/SettingsAbout.svelte'), /github\.com\/TraceApps\/lifttrace/);
});
