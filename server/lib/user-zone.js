/**
 * An account's own time zone, as its app last said it (issue #121).
 *
 * The app sends its zone (`?tz=`) when it reads its settings, as it does on
 * every start, and the phone app with every sync pull. The last valid one is
 * kept in the account's `timezone` setting, the one the scheduler has always
 * read for its reminders and weekly summary (lib/scheduler.js), so nothing
 * new is stored. It is written only when it changes.
 *
 * Read where the server works out an account's "today" without the account
 * asking: the streaks, and the scheduler's reminders and weekly summary.
 * With none kept, it is the server's own zone.
 */
import db from '../db.js';
import { isValidTimeZone, processTimeZone, zonedParts } from './zoned-time.js';

const KEY = 'timezone';
const SQLITE_UTC = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/** A stamp's instant in ms: a SQLite `datetime('now')` one is UTC, anything
 *  else is ISO. NaN when it can't be read. */
function _stampTime(value) {
  if (value == null || value === '') return NaN;
  const s = String(value);
  return SQLITE_UTC.test(s) ? Date.parse(s.replace(' ', 'T') + 'Z') : new Date(s).getTime();
}

/** The calendar day (YYYY-MM-DD) of an instant in `timeZone`, or the server's own. */
function _dayOf(ms, timeZone) {
  const p = zonedParts(ms, timeZone || processTimeZone());
  const two = (n) => String(n).padStart(2, '0');
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
}

/** The zone kept for `userId`, or undefined (no account, none, or not a real one). */
export function userZone(userId) {
  if (userId == null) return undefined;
  const raw = db.prepare('SELECT value FROM user_settings WHERE user_id = ? AND key = ?').get(userId, KEY)?.value;
  if (raw == null) return undefined;
  const zone = _parse(raw);
  return isValidTimeZone(zone) ? zone : undefined;
}

function _parse(raw) {
  try { return JSON.parse(raw); } catch { return raw; /* stored bare */ }
}

/**
 * The zone to work out `userId`'s days in when their app isn't asking: the
 * one it said last, else undefined (the server's). Never stores anything.
 */
export function zoneFor(userId) {
  return userZone(userId);
}

// Two devices of one account in different zones (a laptop on another clock,
// say) would each overwrite the other's zone on every read. A zone that
// differs is taken only when the one kept was written longer ago than this,
// so the kept zone changes at most about twice a day, and a reminder isn't
// worked out in one zone and then the other all day. A first zone, one
// replacing a zone that isn't one, or the same one again, is never held up.
export const ZONE_SETTLE_MS = 12 * 3600 * 1000;

/**
 * Keep `zone` for `userId` when it's a real zone and differs from the one
 * kept, unless the one kept was written under ZONE_SETTLE_MS ago.
 */
export function rememberZone(userId, zone, now = Date.now()) {
  if (userId == null || !isValidTimeZone(zone)) return;
  const row = db.prepare('SELECT value, updated_at FROM user_settings WHERE user_id = ? AND key = ?').get(userId, KEY);
  if (row) {
    const kept = _parse(row.value);
    if (kept === zone) return;
    if (isValidTimeZone(kept)) {
      const age = now - _stampTime(row.updated_at);
      // A stamp that can't be read, or is in the future (a clock set back,
      // a restored backup), holds nothing up.
      if (age >= 0 && age < ZONE_SETTLE_MS) return;
    }
  }
  db.prepare(
    `INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value`
  ).run(userId, KEY, JSON.stringify(zone));
}

/** Today (YYYY-MM-DD) for `userId`: see zoneFor; the server's when it isn't known. */
export function userToday(userId, { now = Date.now() } = {}) {
  return _dayOf(now, zoneFor(userId));
}
