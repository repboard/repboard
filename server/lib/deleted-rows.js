/**
 * deleted-rows.js: an edit meeting a workout or exercise that was deleted
 * elsewhere. The app deletes exercises outright; a third-party client's
 * POST /api/sync/push with deleted_at, or a restored backup that holds one,
 * leaves the row there with deleted_at set. An edit then brings it back or
 * finds it gone, as a body-stats day does (lib/newer-wins.js editBringsBack):
 * made before the delete (or in its own second) it is dropped, made after it
 * (or now) the row is back, and its fields are decided against the row as it
 * was deleted.
 */
import db from '../db.js';
import { editBringsBack, fieldTimes, toMs } from './newer-wins.js';
import { isoTime } from './field-sync.js';

/**
 * A row's field_times with every field counted from somewhere: a row with
 * none yet counts them from its updated_at, one with times but no `_base`
 * from when it was made (routes/sync.js pushTimes, the same).
 */
export function countedTimes(row) {
  const t = fieldTimes(row);
  const at = v => { const ms = toMs(v); return Number.isFinite(ms) ? isoTime(ms) : null; };
  if (!Object.keys(t).length) { if (at(row?.updated_at)) t._base = at(row.updated_at); }
  else if (!t._base && at(row?.created_at ?? row?.updated_at)) t._base = at(row.created_at ?? row.updated_at);
  return t;
}

/**
 * The times an edit that brings back `row` is decided against: its own, with
 * every field not changed since counting from the delete at the latest. A
 * restored backup moves updated_at to the restore, and a row that was
 * touched has a later one still; neither makes an edit made after the delete
 * older than the row's content.
 */
export function timesAtDelete(row) {
  const t = countedTimes(row);
  if (!row?.deleted_at) return t;
  const stamp = toMs(t.deleted_at);
  const del = Number.isFinite(stamp) ? stamp : toMs(row.deleted_at);
  const base = toMs(t._base);
  if (Number.isFinite(del) && (!Number.isFinite(base) || base > del)) t._base = isoTime(del);
  return t;
}

/**
 * Whether an edit of setting `key` meets its reset (Clear All Settings,
 * DELETE /api/settings, kept in sync_deletions by db.js so the account's
 * phones go back to the default too) and loses to it: made before the reset
 * or in its second, or pushed with no readable time. One made after it, or
 * now, sets it again. False when the setting isn't reset.
 */
export function resetWins(req, userId, key) {
  if (userId == null) return false;
  const r = db.prepare(`SELECT deleted_at FROM sync_deletions WHERE tbl = 'user_settings' AND user_id = ? AND row_key = ?`).get(userId, key);
  return !!r && !editBringsBack(req, { deleted_at: r.deleted_at });
}
