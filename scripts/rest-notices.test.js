/**
 * The rest's notifications follow the app's own settings (#182). With every
 * notification off in Settings, Notifications, "Rest complete" still came.
 * Device Notifications and a Rest Timer switch decide whether the rest shows
 * anything; the rest still runs and rings in the app. Device Notifications
 * covers the scheduled reminders too.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const store = read('../src/stores/restTimer.js');
const notif = read('../src/lib/notifications.js');

test('Device Notifications and Rest Timer decide whether the rest shows anything', () => {
  assert.match(store, /function _restNotices\(\) \{\s*return !!get\(notifLocalEnabled\) && !!get\(notifRestTimer\);/);
  assert.match(store, /async function _scheduleNativeFinish\(state\) \{\s*if \(!isNative \|\| !state \|\| !_restNotices\(\)\) return;/);
  // Turned off mid-rest: the scheduled one goes.
  assert.match(store, /for \(const setting of \[notifLocalEnabled, notifRestTimer\]\) \{\s*setting\.subscribe\(\(\) => \{ if \(!_restNotices\(\)\) _cancelNativeFinish\(\); \}\);/);
});

test('the Rest Timer switch is in Settings, Notifications, synced and searchable', () => {
  const settings = read('../src/stores/settings.js');
  assert.match(settings, /'notifWorkoutComplete', 'notifPRCelebrations', 'notifRestTimer',/);
  assert.match(settings, /export const notifRestTimer\s+= createSettingStore\('notifRestTimer',\s+true\);/);
  assert.match(read('../src/components/settings/SettingsNotifications.svelte'), /<Toggle bind:checked=\{\$notifRestTimer\} \/>/);
  const en = JSON.parse(read('../src/i18n/en.json'));
  assert.equal(en.settings_notifications.alerts.rest_timer, 'Rest Timer');
  assert.ok(en.settings_notifications.alerts.rest_timer_desc);
  assert.match(read('../src/routes/Settings.svelte'), /'rest timer','rest complete'/);
});

test('Device Notifications off: no scheduled reminder; reminders on a Reminders channel', () => {
  assert.match(notif, /const device = DB\.getSetting\('notifLocalEnabled', true\) !== false;/);
  for (const k of ['workout', 'streak', 'rest']) assert.match(notif, new RegExp(`${k}: +device && !!DB\\.getSetting`), k);
  assert.match(notif, /if \(weekly && device && DB\.getSetting\('notifWeeklySummary', false\)\)/);
  assert.match(notif, /const REMINDER_CHANNEL = 'lifttrace_reminders';/);
  assert.match(notif, /name: 'Reminders',/);
  assert.equal((notif.match(/channelId: REMINDER_CHANNEL/g) || []).length, 2, 'day reminders and the weekly summary');
});
