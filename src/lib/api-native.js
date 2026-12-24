/**
 * api-native.js — Local SQLite-backed implementation of LiftTrace's HTTP API.
 *
 * Used in Capacitor standalone mode (isNative + no server URL configured).
 * Exposes the same JSON shapes as the server so the existing fetch-based
 * frontend code works unchanged when routed here by `apiFetch.js`.
 *
 * Single-user model: all rows carry user_id = 1. There's no auth, no invites,
 * no multi-user features. Endpoints that
 * require a server (sync-wger, image proxy, full-backup ZIP, push test) throw
 * a friendly error so the UI can render an "offline / standalone" hint.
 */

import {
  dbExec,
  dbQuery,
  dbRun,
  enqueueSync,
  getSyncMeta,
  setSyncMeta,
} from './db-native.js';
import { isTimedSet, isRepSet, setKind, exerciseVolume, setVolume, resolveLoadType, setReps } from './workout.js';
import { musclesOf } from './muscle-load.js';
import { normalizeMuscle } from './muscle-groups.js';
import { getServerUrl } from './platform.js';
import { newTempId } from './offline-edits.js';
import { trainedDates, currentStreak, longestStreak, trainedDaysByWeek, weekdayCounts, hasWorkingSet, cleanExcuse, isCalendarDate } from './trained-day.js';
import { nameIndex, withNameIds } from './planned-workout.js';
import { foldText } from './search-text.js';
import { foldRepMax } from './rep-max.js';

const ME = 1; // single-user id in standalone mode

// Load-type whitelist matches server/routes/exercises.js. Unknown values
// become NULL (unset) at the library level rather than corrupting the
// column. See src/lib/workout.js resolveLoadType.
const _KNOWN_LOAD_TYPES = new Set(['bilateral', 'paired', 'unilateral']);
function _cleanLoadType(v) {
  if (v == null || v === '') return null;
  return _KNOWN_LOAD_TYPES.has(v) ? v : null;
}
// Each kind other than reps: its set field and its record fields, as in
// server/lib/volume.js accumulateRecord.
const _RECORD_AMOUNT = {
  time: ['duration_sec', 'maxDuration', 'maxDurationWeight', 'durationDate', 'maxHoldWeight'],
  distance: ['distance_m', 'maxDistance', 'maxDistanceWeight', 'distanceDate', 'maxDistanceLoad'],
  calories: ['calories', 'maxCalories', 'maxCaloriesWeight', 'caloriesDate', 'maxCaloriesLoad'],
};
function _cleanSetType(v) {
  return v === 'reps' || v === 'time' || v === 'distance' || v === 'calories' ? v : null;
}

// ── helpers ───────────────────────────────────────────────────────────────

const _now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

const _parseJson = (s, fallback) => {
  try { return s == null ? fallback : JSON.parse(s); } catch { return fallback; }
};

const _stringify = v => v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v));

// A row made here while connected to a server, but offline, gets an id below
// zero. The server's ids are all above it, so the two can never be taken for
// each other: a pull never lands on it, and the queued write goes up without
// naming a server row by accident. sync.js swaps in the server's id once the
// row is there. Standalone keeps its own counting (null: AUTOINCREMENT).
const _newId = () => (getServerUrl() ? newTempId() : null);

// Who made an exercise here: the signed-in account when connected
// to a server, as the server will record it (null on a server without
// accounts), or this device's one user (1) standalone. It was always 1, so
// on a server Delete all custom exercises offline matched nothing.
function _owner() {
  if (!getServerUrl()) return ME;
  let id = null;
  try { id = Number(localStorage.getItem('wl:userId')); } catch { /* no storage */ }
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * Convert a row out of the exercises table back into the shape the client
 * expects: JSON columns as arrays, image URLs unchanged.
 */
function _exerciseFromRow(r) {
  if (!r) return null;
  return {
    ...r,
    primary_muscles:   _parseJson(r.primary_muscles, []),
    secondary_muscles: _parseJson(r.secondary_muscles, []),
    equipment:         _parseJson(r.equipment, []),
    is_global:         !!r.is_global,
  };
}

function _workoutFromRow(r) {
  if (!r) return null;
  return {
    ...r,
    exercises: _parseJson(r.exercises, []),
    deleted_at: undefined,
    sync_state: undefined,
  };
}

function _bodyStatsFromRow(r) {
  if (!r) return null;
  return {
    ...r,
    stats: _parseJson(r.stats, {}),
    deleted_at: undefined,
    sync_state: undefined,
  };
}

class _Unsupported extends Error {
  constructor(msg) { super(msg); this.status = 501; }
}

// ── handlers grouped by resource ─────────────────────────────────────────

const Auth = {
  async me() {
    const rows = await dbQuery(`SELECT id, username, full_name, nickname, email, birthday, gender, avatar_url, role FROM users WHERE id = ?`, [ME]);
    return rows[0] || { id: ME, username: 'me', role: 'admin' };
  },
  status() {
    return { setupComplete: true, userManagementActive: false, mode: 'standalone' };
  },
  users() {
    return Auth.me().then(u => [u]);
  },
  noopOk() { return { ok: true }; },
  loginOffline() {
    return { ok: true, user: { id: ME, username: 'me', role: 'admin' } };
  },
  async updateProfile(body) {
    const fields = ['full_name', 'nickname', 'email', 'birthday', 'gender', 'avatar_url'];
    const sets = [];
    const vals = [];
    for (const f of fields) {
      if (body[f] !== undefined) { sets.push(`${f} = ?`); vals.push(body[f]); }
    }
    if (sets.length) {
      sets.push(`updated_at = ?`); vals.push(_now());
      vals.push(ME);
      await dbRun(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, vals);
    }
    return Auth.me();
  },
};

const AppConfig = {
  async get() {
    const rows = await dbQuery(`SELECT key, value FROM app_config`, []);
    const out = { mode: 'standalone' };
    for (const r of rows) out[r.key] = r.value;
    return out;
  },
  envLocks() { return {}; },
  async set(body) {
    for (const [k, v] of Object.entries(body || {})) {
      await dbRun(
        `INSERT INTO app_config (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        [k, _stringify(v), _now()]
      );
    }
    return AppConfig.get();
  },
};

const Settings = {
  async get() {
    const rows = await dbQuery(`SELECT key, value FROM user_settings WHERE user_id = ?`, [ME]);
    const out = {};
    for (const r of rows) out[r.key] = _parseJson(r.value, r.value);
    return out;
  },
  async put(body) {
    if (!body) return { ok: true };
    const writeOne = async (k, raw) => {
      const v = _stringify(raw);
      await dbRun(
        `INSERT INTO user_settings (user_id, key, value, updated_at, sync_state)
         VALUES (?, ?, ?, ?, 'pending')
         ON CONFLICT(user_id, key)
         DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, sync_state = 'pending'`,
        [ME, k, v, _now()]
      );
    };
    // scheduleSave (the only client-side caller in the running app) sends
    // a single-setting shape: { key, value }. Mirror what the server's
    // PUT /api/settings does — store one row for that key. Iterating
    // Object.entries() on this shape would write garbage rows like
    // (key='key', value='appearance') + (key='value', value='system'),
    // which is exactly the corruption seen on Android before this guard.
    if (typeof body.key === 'string' && 'value' in body) {
      await writeOne(body.key, body.value);
      return { ok: true };
    }
    // Bulk shape: { settingA: valA, settingB: valB } — used by the
    // wizard's finish() flow + any future bulkSet caller.
    for (const [k, raw] of Object.entries(body)) await writeOne(k, raw);
    return { ok: true };
  },
  async clearData() {
    await dbRun(`DELETE FROM workout_log WHERE user_id = ?`, [ME]);
    await dbRun(`DELETE FROM body_stats_log WHERE user_id = ?`, [ME]);
    await dbRun(`DELETE FROM excused_days`, []);
    await dbRun(`DELETE FROM ai_chat_history WHERE user_id = ?`, [ME]);
    return { ok: true };
  },
};

const Exercises = {
  async list(params = {}) {
    const where = [`deleted_at IS NULL`];
    const args = [];
    if (params.category) { where.push(`LOWER(category) = LOWER(?)`); args.push(params.category); }
    if (params.search)   { where.push(`LOWER(name) LIKE LOWER(?)`); args.push(`%${params.search}%`); }
    // A source or catalog switched off in Settings stays out of the library
    // and the picker, as it does on a server (server/routes/exercises.js).
    // The switch was saved here but never read, so it did nothing (#133).
    const off = await dbQuery(
      `SELECT key FROM user_settings WHERE user_id = ? AND key LIKE 'catalog_disabled_%' AND value = 'true'`,
      [ME]
    );
    if (off.length) {
      const builtIn = new Set(SOURCES_META.map(s => s.id));
      const sources = off.map(r => r.key.slice('catalog_disabled_'.length))
        .map(name => (builtIn.has(name) ? name : `import:${name}`));
      where.push(`(source IS NULL OR source NOT IN (${sources.map(() => '?').join(',')}))`);
      args.push(...sources);
    }
    const rows = await dbQuery(
      `SELECT * FROM exercises WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE LIMIT 5000`,
      args
    );
    return rows.map(_exerciseFromRow);
  },
  async get(id) {
    // Intentionally does NOT filter deleted_at (mirrors server behavior,
    // #49). A tap on a Records row for an exercise the user has cleared
    // from their library should still resolve to that exercise's detail
    // page rather than a bare 404.
    const rows = await dbQuery(`SELECT * FROM exercises WHERE id = ?`, [id]);
    return _exerciseFromRow(rows[0]);
  },
  async create(body) {
    const newId = _newId();
    const r = await dbRun(
      `INSERT INTO exercises
        (id, name, category, primary_muscles, secondary_muscles, equipment, instructions, tips,
         img_url, gif_url, video_url, load_type, set_type, source, is_global, created_by, created_at, updated_at, sync_state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      [
        newId,
        body.name,
        body.category || null,
        _stringify(body.primary_muscles || []),
        _stringify(body.secondary_muscles || []),
        _stringify(body.equipment || []),
        body.instructions || null,
        body.tips || null,
        body.img_url || null,
        body.gif_url || null,
        body.video_url || null,
        _cleanLoadType(body.load_type),
        _cleanSetType(body.set_type),
        body.source || 'custom',
        body.is_global ? 1 : 0,
        _owner(),
        _now(),
        _now(),
      ]
    );
    return Exercises.get(newId ?? r.lastId);
  },
  async update(id, body) {
    const sets = [];
    const args = [];
    const cols = ['name', 'category', 'instructions', 'tips', 'img_url', 'gif_url', 'video_url'];
    for (const c of cols) {
      if (body[c] !== undefined) { sets.push(`${c} = ?`); args.push(body[c]); }
    }
    if (body.primary_muscles !== undefined)   { sets.push(`primary_muscles = ?`);   args.push(_stringify(body.primary_muscles)); }
    if (body.secondary_muscles !== undefined) { sets.push(`secondary_muscles = ?`); args.push(_stringify(body.secondary_muscles)); }
    if (body.equipment !== undefined)         { sets.push(`equipment = ?`);         args.push(_stringify(body.equipment)); }
    // load_type: undefined means "leave alone"; explicit null clears back
    // to unset; anything else gets whitelisted through _cleanLoadType.
    if (body.load_type !== undefined) {
      sets.push(`load_type = ?`);
      args.push(body.load_type === null ? null : _cleanLoadType(body.load_type));
    }
    if (body.set_type !== undefined) {
      sets.push(`set_type = ?`);
      args.push(body.set_type === null ? null : _cleanSetType(body.set_type));
    }
    sets.push(`updated_at = ?`); args.push(_now());
    sets.push(`sync_state = 'pending'`);
    args.push(id);
    await dbRun(`UPDATE exercises SET ${sets.join(', ')} WHERE id = ?`, args);
    return Exercises.get(id);
  },
  async del(id) {
    await dbRun(`UPDATE exercises SET deleted_at = ?, sync_state = 'pending' WHERE id = ?`, [_now(), id]);
    return { ok: true };
  },
  async deleteAllCustom() {
    const r = await dbRun(`UPDATE exercises SET deleted_at = ?, sync_state = 'pending' WHERE created_by IS ? AND is_global = 0 AND deleted_at IS NULL`, [_now(), _owner()]);
    // `removed`, as the server answers: Settings reports the count.
    return { ok: true, removed: r?.changes || 0 };
  },
  async sourcesList() {
    // Same 4 sources the server exposes, with per-source counts from the
    // local SQLite mirror. Enabled state is a user-scoped toggle stored
    // under user_settings (key `catalog_disabled_<id>`).
    const counts = await dbQuery(
      `SELECT source, COUNT(*) as c FROM exercises
       WHERE deleted_at IS NULL AND source IN ('wger','free-db','exercisedb','exercisedb-oss')
       GROUP BY source`
    );
    const countMap = Object.fromEntries(counts.map(r => [r.source, r.c]));
    const disabledRows = await dbQuery(
      `SELECT key, value FROM user_settings WHERE user_id = ? AND key LIKE 'catalog_disabled_%'`,
      [ME]
    );
    const isDisabled = (id) => {
      const row = disabledRows.find(r => r.key === `catalog_disabled_${id}`);
      return row && row.value && row.value !== 'false';
    };
    return SOURCES_META.map(s => ({
      id: s.id,
      name: s.name,
      description: s.description,
      requiresKey: s.requiresKey,
      count: countMap[s.id] || 0,
      enabled: countMap[s.id] > 0 ? !isDisabled(s.id) : true,
    })).sort((a, b) => a.name.localeCompare(b.name));
  },
  async sourcesImport(sourceId, apiKey) {
    if (!sourceId) throw new Error('source required');
    const meta = SOURCES_META.find(s => s.id === sourceId);
    if (!meta) throw new Error(`Unknown source: ${sourceId}`);
    if (meta.requiresKey && !apiKey) throw new Error(`${meta.name} requires an API key`);

    // Live external_ids only — feeds the oss cursor-loop detector and
    // the no-op skip below. Soft-deleted rows are excluded here so they
    // fall into the resurrect-in-place branch further down (#49).
    const existing = await dbQuery(
      `SELECT external_id FROM exercises
       WHERE source = ? AND external_id IS NOT NULL AND deleted_at IS NULL`,
      [sourceId]
    );
    const existingIds = new Set(existing.map(r => String(r.external_id)));

    let rows, brokenIds;
    if (sourceId === 'wger') {
      const { fetchWgerRows } = await import('./exercise-sources/wger.js');
      rows = await fetchWgerRows({ fetchFn: nativeFetch });
    } else if (sourceId === 'free-db') {
      const { fetchFreeDbRows } = await import('./exercise-sources/free-db.js');
      rows = await fetchFreeDbRows({ fetchFn: nativeFetch });
    } else if (sourceId === 'exercisedb-oss') {
      const { fetchExerciseDbOssRows } = await import('./exercise-sources/exercisedb-oss.js');
      ({ rows, brokenIds } = await fetchExerciseDbOssRows({ fetchFn: nativeFetch, existingIds }));
    } else {
      throw new _Unsupported(`${meta.name} imports aren't available offline yet.`);
    }

    // Insert loop. Three branches per row:
    //   - live row already present with this (source, external_id | name) → skip
    //   - soft-deleted row present → resurrect in place (preserves id, so
    //     past workout_log JSON blobs keep resolving — #49)
    //   - otherwise → INSERT a fresh row
    let count = 0, resurrected = 0;
    for (const r of rows) {
      const existsRow = r.external_id
        ? await dbQuery(`SELECT id, deleted_at FROM exercises WHERE source = ? AND external_id = ? LIMIT 1`, [sourceId, r.external_id])
        : await dbQuery(`SELECT id, deleted_at FROM exercises WHERE source = ? AND name = ? LIMIT 1`, [sourceId, r.name]);
      if (existsRow.length > 0) {
        if (existsRow[0].deleted_at) {
          await dbRun(
            `UPDATE exercises SET deleted_at = NULL, updated_at = ? WHERE id = ?`,
            [_now(), existsRow[0].id]
          );
          resurrected++;
        }
        continue;
      }
      await dbRun(
        `INSERT INTO exercises
         (name, category, primary_muscles, secondary_muscles, equipment,
          instructions, img_url, gif_url, video_url, external_id, source,
          is_global, created_at, updated_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'synced')`,
        [
          r.name, r.category,
          _stringify(r.primary_muscles || []),
          _stringify(r.secondary_muscles || []),
          _stringify(r.equipment || []),
          r.instructions || null,
          r.img_url || null, r.gif_url || null, r.video_url || null,
          r.external_id != null ? String(r.external_id) : null,
          sourceId,
          _now(), _now(),
        ]
      );
      count++;
    }
    count += resurrected;
    if (brokenIds?.size) await _clearBrokenCopies(sourceId, brokenIds);
    return { ok: true, count };
  },
  async sourcesToggle(sourceId, enabled) {
    if (!sourceId) throw new Error('source required');
    const key = `catalog_disabled_${sourceId}`;
    if (enabled) {
      await dbRun(`DELETE FROM user_settings WHERE user_id = ? AND key = ?`, [ME, key]);
    } else {
      await dbRun(
        `INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, ?, ?)`,
        [ME, key, 'true']
      );
    }
    return { ok: true };
  },
  async sourcesClear(sourceId) {
    if (!sourceId) throw new Error('source required');
    // Soft-delete so past workout_log references keep resolving; the
    // next matching re-import resurrects the row in place instead of
    // minting a new id (#49). Reads elsewhere filter by deleted_at.
    const r = await dbRun(
      `UPDATE exercises
         SET deleted_at = ?, updated_at = ?
       WHERE source = ? AND created_by IS NULL AND deleted_at IS NULL`,
      [_now(), _now(), sourceId]
    );
    // `removed`, as the server answers: Settings reports the count.
    return { ok: true, removed: r.changes || 0 };
  },
  unsupported() { throw new _Unsupported('That catalog action requires a server connection.'); },
};

// Mirrors server/exercise-sources/index.js SOURCES (id + descriptive
// metadata only). Kept here rather than imported from a shared file so
// standalone can render the Catalog UI without pulling a server module.
const SOURCES_META = [
  {
    id: 'wger',
    name: 'wger',
    description: 'Free open-source exercise database (~600 exercises, sparse images, no GIFs)',
    requiresKey: false,
  },
  {
    id: 'free-db',
    name: 'Free Exercise DB',
    description: 'Public-domain catalog (~870 exercises) with start/end position images for every entry',
    requiresKey: false,
  },
  {
    id: 'exercisedb',
    name: 'ExerciseDB (RapidAPI)',
    description: '~1,300 exercises with animated GIFs. Requires a RapidAPI key (paid). Note: not available in standalone yet — connect to a server to import.',
    requiresKey: true,
  },
  {
    id: 'exercisedb-oss',
    name: 'ExerciseDB (open-source)',
    description: '~1,300 exercises with animated GIFs. AGPL-3.0. Free, no key; uses oss.exercisedb.dev (community-hosted, no SLA).',
    requiresKey: false,
  },
];

// Isomorphic fetch adapter for the shared exercise-source modules.
// Browser fetch inside the WebView hits CORS on wger/free-db/oss, so on
// native we route via CapacitorHttp which bypasses CORS entirely. Response
// is normalised to look like a Fetch Response so the shared modules see
// the same shape as node.
// Copies an earlier import added whose GIF is gone while another copy of the
// name remains (#155): cleared unless in use or edited, as the server does
// (server/exercise-sources/exercisedb-oss.js clearBrokenCopies).
async function _clearBrokenCopies(sourceId, brokenIds) {
  const { referencedExerciseIds } = await import('./exercise-sources/exercisedb-oss.js');
  const blobs = (await dbQuery(`SELECT exercises FROM workout_log`)).map(r => r.exercises);
  const used = referencedExerciseIds({
    exerciseBlobs: blobs,
    settingValues: (await dbQuery('SELECT value FROM user_settings')).map(r => r.value),
  });
  for (const ext of brokenIds) {
    const found = await dbQuery(
      `SELECT id, deleted_at, tips, video_url, load_type, img_url FROM exercises
        WHERE source = ? AND is_global = 1 AND external_id = ?`,
      [sourceId, String(ext)]
    );
    for (const row of found) {
      const keep = used.has(row.id) || row.tips || row.video_url || row.load_type || row.img_url;
      if (keep && row.deleted_at) {
        await dbRun(`UPDATE exercises SET deleted_at = NULL, updated_at = ? WHERE id = ?`, [_now(), row.id]);
      } else if (!keep && !row.deleted_at) {
        await dbRun(`UPDATE exercises SET deleted_at = ?, updated_at = ? WHERE id = ?`, [_now(), _now(), row.id]);
      }
    }
  }
}

async function nativeFetch(url, init = {}) {
  // Through lib/native-http.js: plain http:// only to a confirmed local server.
  const { NativeHttp } = await import('./native-http.js');
  const method = (init.method || 'GET').toUpperCase();
  const opts = { url, method, headers: init.headers || {} };
  if (init.body != null) opts.data = init.body;
  const fn = method === 'GET' ? NativeHttp.get
          : method === 'POST' ? NativeHttp.post
          : method === 'PUT' ? NativeHttp.put
          : method === 'DELETE' ? NativeHttp.delete
          : NativeHttp.request;
  let res;
  try {
    res = await fn.call(NativeHttp, opts);
  } catch (e) {
    // Android's HTTP stack fails a 404 or 410 with FileNotFoundException
    // instead of answering it; a GIF check needs to know it's gone (#155).
    if (method === 'HEAD' && /FileNotFoundException/.test(`${e?.code} ${e?.message}`)) res = { status: 404, headers: {}, data: '' };
    else throw e;
  }
  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    headers: {
      get: (name) => res.headers?.[name] ?? res.headers?.[name?.toLowerCase?.()],
    },
    json: async () => typeof res.data === 'string' ? JSON.parse(res.data) : res.data,
    text: async () => typeof res.data === 'string' ? res.data : JSON.stringify(res.data),
  };
}

const Workout = {
  // Default-session lookup (issue #76): a date can now have more than one
  // row. Picks the lowest session_seq (0 = the original/only session),
  // falling back to the lowest id if session 0 was ever deleted — matches
  // the server's GET /:date exactly, so a caller that never asks about
  // sessions keeps hitting the one row that exists for anyone who's never
  // created a second session.
  async _defaultRow(date) {
    const rows = await dbQuery(
      `SELECT * FROM workout_log WHERE user_id = ? AND date = ? AND deleted_at IS NULL
        ORDER BY session_seq ASC, id ASC LIMIT 1`,
      [ME, date]
    );
    return rows[0] || null;
  },
  // Resolve which row a request targets: explicit id wins (must still
  // belong to this user + date), otherwise the default session.
  async _resolve(date, explicitId) {
    if (explicitId != null) {
      const rows = await dbQuery(
        `SELECT * FROM workout_log WHERE id = ? AND user_id = ? AND date = ?`,
        [explicitId, ME, date]
      );
      return rows[0] || null;
    }
    return Workout._defaultRow(date);
  },
  async _enrich(row) {
    return _workoutFromRow(row);
  },
  // explicitId mirrors the server's GET /:date?id= — used by
  // stores/workout.js's merge-safety refetch, which must re-fetch the
  // SAME session it's about to save over, not silently fall back to the
  // default when the client is editing a non-default one (issue #76).
  async byDate(date, explicitId = null) {
    const row = explicitId != null ? await Workout._resolve(date, explicitId) : await Workout._defaultRow(date);
    // A deleted session isn't one to show (_enrich drops deleted_at, so the
    // Diary couldn't tell).
    if (row?.deleted_at) return null;
    return Workout._enrich(row);
  },
  // GET /api/workout/:date/sessions (issue #76) — every session logged
  // that date, each enriched like byDate. Excludes soft-deleted rows —
  // a deleted session isn't something a session-switcher should offer.
  async sessions(date) {
    const rows = await dbQuery(
      `SELECT * FROM workout_log WHERE user_id = ? AND date = ? AND deleted_at IS NULL
        ORDER BY session_seq ASC, id ASC`,
      [ME, date]
    );
    const out = [];
    for (const r of rows) out.push(await Workout._enrich(r));
    return out;
  },
  async upsert(date, body) {
    const exercises = body.exercises || [];

    // Resolve the target row (issue #76): new_session:true always creates
    // a fresh row, bypassing the existing-row lookup entirely, so "start
    // a new session" can never accidentally land on one that already
    // exists. Otherwise an explicit id targets that specific session;
    // absent both, the default-session lookup reproduces pre-#76
    // single-row behavior exactly.
    const existing = body.new_session ? null : await Workout._resolve(date, body.id ?? null);

    // A save that says what it changed (the Diary's, stores/workout.js)
    // merges set by set with what is stored, as the server does, so a set
    // the watch saved through this phone a moment ago (#156) isn't put back
    // by a Diary showing an older copy. One that doesn't say replaces, as before.
    let exercisesToStore = exercises;
    if (existing && body.changed_uuids && Array.isArray(body.exercises)) {
      const { mergeExercises, ensureExerciseUuids, changedUuidsOf } = await import('./workout-merge.js');
      const dr = body.deleted_uuids || {};
      const delEx = Array.isArray(dr) ? dr : (dr.exercises || []);
      const delSets = (dr.sets && typeof dr.sets === 'object' && !Array.isArray(dr.sets)) ? dr.sets : {};
      const tombs = await dbQuery(
        `SELECT kind, ex_uuid, uuid FROM workout_tombstones WHERE user_id = ? AND date = ? AND workout_id = ?`,
        [ME, date, existing.id]
      );
      const priorEx = tombs.filter(t => t.kind === 'exercise').map(t => t.uuid);
      const priorSets = {};
      for (const t of tombs) if (t.kind === 'set') (priorSets[t.ex_uuid] = priorSets[t.ex_uuid] || []).push(t.uuid);
      exercisesToStore = mergeExercises(
        _parseJson(existing.exercises, []), ensureExerciseUuids(exercises),
        delEx, priorEx, delSets, priorSets, changedUuidsOf(body.changed_uuids)
      ).merged;
    }

    let targetId;
    if (existing) {
      targetId = existing.id;
      await dbRun(
        `UPDATE workout_log
            SET name = ?, exercises = ?,
                notes = ?, duration_min = ?, completed = ?, updated_at = ?, sync_state = 'pending'
          WHERE id = ?`,
        [
          body.name ?? existing.name ?? null,
          _stringify(exercisesToStore),
          body.notes ?? existing.notes ?? null,
          body.duration_min ?? existing.duration_min ?? null,
          body.completed ? 1 : 0,
          _now(), targetId,
        ]
      );
    } else {
      // A brand-new row: either the very first session for this date
      // (default path, session_seq=0 — identical to pre-#76 behavior) or
      // an explicit additional session (new_session:true, next
      // session_seq for this date).
      let nextSeq = 0;
      if (body.new_session) {
        const r = (await dbQuery(
          `SELECT COALESCE(MAX(session_seq), -1) + 1 AS n FROM workout_log WHERE user_id = ? AND date = ?`,
          [ME, date]
        ))[0];
        nextSeq = r?.n ?? 0;
      }
      const newId = _newId();
      const ins = await dbRun(
        `INSERT INTO workout_log
          (id, user_id, date, name, exercises, notes, duration_min, completed,
           session_seq, created_at, updated_at, sync_state)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
        [
          newId, ME, date,
          body.name ?? null,
          _stringify(exercises),
          body.notes ?? null,
          body.duration_min ?? null,
          body.completed ? 1 : 0,
          nextSeq,
          _now(), _now(),
        ]
      );
      targetId = newId ?? ins.lastId;
    }

    // Option C (2026-08-11): persist any explicit per-entry deletions
    // as pending tombstones in the local mirror, scoped to the resolved
    // session's workout_id (issue #76) so a deletion in one session
    // doesn't affect another same-date session's tombstone lookups. Sync
    // push includes these so the server-side merge treats them as
    // deleted rather than preserving-by-default. Without this, a delete
    // performed while offline would silently fail to propagate on
    // reconnect.
    const dr = body.deleted_uuids;
    if (dr) {
      const del = dr.exercises || (Array.isArray(dr) ? dr : []);
      const setsByEx = (dr.sets && typeof dr.sets === 'object' && !Array.isArray(dr.sets)) ? dr.sets : {};
      const ts = _now();
      for (const uuid of del) {
        if (typeof uuid === 'string' && uuid) {
          await dbRun(
            `INSERT OR IGNORE INTO workout_tombstones (user_id, date, workout_id, kind, ex_uuid, uuid, deleted_at, sync_state)
             VALUES (?, ?, ?, 'exercise', '', ?, ?, 'pending')`,
            [ME, date, targetId, uuid, ts]
          );
        }
      }
      for (const [exUuid, uuids] of Object.entries(setsByEx)) {
        for (const uuid of (uuids || [])) {
          if (typeof uuid === 'string' && uuid) {
            await dbRun(
              `INSERT OR IGNORE INTO workout_tombstones (user_id, date, workout_id, kind, ex_uuid, uuid, deleted_at, sync_state)
               VALUES (?, ?, ?, 'set', ?, ?, ?, 'pending')`,
              [ME, date, targetId, exUuid, uuid, ts]
            );
          }
        }
      }
    }

    return Workout._enrich(await (async () => {
      const rows = await dbQuery(`SELECT * FROM workout_log WHERE id = ?`, [targetId]);
      return rows[0] || null;
    })());
  },
  // DELETE /api/workout/:date — explicit day-level deletion. Optional
  // explicitId targets a specific session (issue #76); absent, deletes
  // the same default session byDate would return. Previously unsupported
  // in standalone mode at all (fell through to the generic 501) — added
  // now since a session-aware UI needs to be able to remove one session
  // without a server.
  async del(date, explicitId) {
    const existing = await Workout._resolve(date, explicitId ?? null);
    if (!existing) return { ok: true, deleted: false };
    await dbRun(`DELETE FROM workout_log WHERE id = ?`, [existing.id]);
    return { ok: true, deleted: true };
  },
  async recent(limit = 30) {
    const rows = await dbQuery(
      `SELECT * FROM workout_log WHERE user_id = ? AND deleted_at IS NULL
         AND json_array_length(COALESCE(exercises, '[]')) > 0
       ORDER BY date DESC LIMIT ?`,
      [ME, Number(limit) || 30]
    );
    return rows.map(_workoutFromRow);
  },
  async historyFor(exerciseId) {
    const rows = await dbQuery(
      `SELECT date, exercises FROM workout_log
        WHERE user_id = ? AND deleted_at IS NULL ORDER BY date DESC`,
      [ME]
    );
    const workouts = await _linkNames(rows.map(r => ({ date: r.date, exercises: _parseJson(r.exercises, []) })));
    const out = [];
    for (const r of workouts) {
      const hit = r.exercises.find(e => Number(e?.exercise_id) === Number(exerciseId));
      if (hit) out.push({ date: r.date, ...hit });
      if (out.length >= 50) break;
    }
    return out;
  },
};

const BodyStats = {
  async get(date) {
    const rows = await dbQuery(`SELECT * FROM body_stats_log WHERE user_id = ? AND date = ? AND deleted_at IS NULL`, [ME, date]);
    return _bodyStatsFromRow(rows[0]) || null;
  },
  async put(date, body) {
    const stats = body?.stats ?? body ?? {};
    const existing = await BodyStats.get(date);
    if (existing) {
      await dbRun(
        `UPDATE body_stats_log SET stats = ?, updated_at = ?, sync_state = 'pending' WHERE user_id = ? AND date = ?`,
        [_stringify({ ...existing.stats, ...stats }), _now(), ME, date]
      );
    } else {
      await dbRun(
        `INSERT INTO body_stats_log (id, user_id, date, stats, updated_at, sync_state)
         VALUES (?, ?, ?, ?, ?, 'pending')`,
        [_newId(), ME, date, _stringify(stats), _now()]
      );
    }
    return BodyStats.get(date);
  },
  async range(from, to) {
    const rows = await dbQuery(
      `SELECT date, stats FROM body_stats_log
        WHERE user_id = ? AND deleted_at IS NULL AND date >= ? AND date <= ?
        ORDER BY date ASC`,
      [ME, from || '1970-01-01', to || '2999-12-31']
    );
    return rows.map(_bodyStatsFromRow);
  },
};

// Excused days (issue #121), by date, as server/routes/excused-days.js
// answers. Standalone, and connected while offline (apiFetch.js queues the
// same request for the server and answers with this). A change here is
// 'pending' until the server has it. A day the server has (server_id) that is
// removed here is kept with deleted_at until the server hears of it; one only
// this device ever had just goes.
// When a change is made, on the server's clock as far as this device knows
// it (sync.js serverNow keeps the offset): the server keeps the newer edit.
const _editTime = () => {
  let off = 0;
  try { off = Number(localStorage.getItem('lt:clockOffset')) || 0; } catch { /* no storage */ }
  return new Date(Date.now() + off).toISOString();
};

const Excused = {
  _out(r) {
    return r ? { id: r.server_id ?? null, date: r.date, reason: r.reason, note: r.note ?? null, updated_at: r.updated_at } : null;
  },
  async list() {
    const rows = await dbQuery(`SELECT * FROM excused_days WHERE deleted_at IS NULL ORDER BY date ASC`, []);
    return rows.map(Excused._out);
  },
  async put(date, body) {
    if (!isCalendarDate(date)) throw new Error('date must be a calendar date, YYYY-MM-DD');
    const clean = cleanExcuse(body || {});
    const was = (await dbQuery(`SELECT * FROM excused_days WHERE date = ?`, [date]))[0];
    const note = was && !was.deleted_at && !Object.prototype.hasOwnProperty.call(body || {}, 'note') ? was.note : clean.note;
    await dbRun(
      `INSERT INTO excused_days (date, server_id, reason, note, updated_at, deleted_at, sync_state)
       VALUES (?, ?, ?, ?, ?, NULL, 'pending')
       ON CONFLICT(date) DO UPDATE SET reason = excluded.reason, note = excluded.note,
         updated_at = excluded.updated_at, deleted_at = NULL, sync_state = 'pending'`,
      [date, was?.server_id ?? null, clean.reason, note, _editTime()]
    );
    return { excused: Excused._out((await dbQuery(`SELECT * FROM excused_days WHERE date = ?`, [date]))[0]) };
  },
  async del(date) {
    if (!isCalendarDate(date)) throw new Error('date must be a calendar date, YYYY-MM-DD');
    const was = (await dbQuery(`SELECT * FROM excused_days WHERE date = ?`, [date]))[0];
    if (!was || was.deleted_at) return { ok: true, removed: false };
    if (was.server_id != null) {
      const at = _editTime();
      await dbRun(`UPDATE excused_days SET deleted_at = ?, updated_at = ?, sync_state = 'pending' WHERE date = ?`, [at, at, date]);
    } else {
      await dbRun(`DELETE FROM excused_days WHERE date = ?`, [date]);
    }
    return { ok: true, removed: true };
  },
};

// Standalone-mode Cardio session logging. Mirrors server/routes/cardio.js
// so the Diary CardioCard + Statistics Cardio metric work offline.
const Cardio = {
  async list(start, end) {
    const rows = (start && end)
      ? await dbQuery(`SELECT * FROM cardio_log WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id DESC`, [ME, start, end])
      : await dbQuery(`SELECT * FROM cardio_log WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 500`, [ME]);
    return rows;
  },
  async byDate(date) {
    return dbQuery(`SELECT * FROM cardio_log WHERE user_id = ? AND date = ? ORDER BY id ASC`, [ME, date]);
  },
  async templates() {
    return dbQuery(`SELECT * FROM cardio_log WHERE user_id = ? AND is_template = 1 ORDER BY updated_at DESC, id DESC`, [ME]);
  },
  async create(body) {
    if (!body?.date) throw new Error('date required');
    const activity = String(body.activity || '').trim();
    if (!activity) throw new Error('activity required');
    const dm = Math.floor(Number(body.duration_min));
    if (!Number.isFinite(dm) || dm <= 0) throw new Error('duration_min must be a positive integer');
    const dist = body.distance == null || body.distance === '' ? null : Number(body.distance);
    const hr = body.avg_hr == null || body.avg_hr === '' ? null : Math.floor(Number(body.avg_hr));
    const unit = (body.distance_unit === 'mi' || body.distance_unit === 'km') ? body.distance_unit : 'km';
    const notes = body.notes ? String(body.notes).trim() : null;
    const isTpl = body.is_template ? 1 : 0;
    const newId = _newId();
    const r = await dbRun(
      `INSERT INTO cardio_log (id, user_id, date, activity, duration_min, distance, distance_unit, avg_hr, notes, is_template, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [newId, ME, body.date, activity, dm, Number.isFinite(dist) ? dist : null, unit, Number.isFinite(hr) ? hr : null, notes, isTpl, _now(), _now()]
    );
    const rows = await dbQuery(`SELECT * FROM cardio_log WHERE id = ?`, [newId ?? r.lastId]);
    return rows[0];
  },
  async update(id, body) {
    const existing = (await dbQuery(`SELECT * FROM cardio_log WHERE id = ? AND user_id = ?`, [id, ME]))[0];
    if (!existing) throw new Error('not found');
    const activity = body.activity != null ? String(body.activity).trim() : existing.activity;
    if (!activity) throw new Error('activity required');
    const dm = body.duration_min != null ? Math.floor(Number(body.duration_min)) : existing.duration_min;
    if (!Number.isFinite(dm) || dm <= 0) throw new Error('duration_min must be a positive integer');
    const dist = body.distance === '' ? null : (body.distance != null ? Number(body.distance) : existing.distance);
    const hr = body.avg_hr === '' ? null : (body.avg_hr != null ? Math.floor(Number(body.avg_hr)) : existing.avg_hr);
    const unit = (body.distance_unit === 'mi' || body.distance_unit === 'km') ? body.distance_unit : existing.distance_unit;
    const notes = body.notes === '' ? null : (body.notes != null ? String(body.notes).trim() : existing.notes);
    const isTpl = body.is_template === undefined ? (existing.is_template || 0) : (body.is_template ? 1 : 0);
    await dbRun(
      `UPDATE cardio_log SET date = ?, activity = ?, duration_min = ?, distance = ?, distance_unit = ?, avg_hr = ?, notes = ?, is_template = ?, updated_at = ?
       WHERE id = ?`,
      [body.date != null ? body.date : existing.date, activity, dm, dist, unit, hr, notes, isTpl, _now(), id]
    );
    const rows = await dbQuery(`SELECT * FROM cardio_log WHERE id = ?`, [id]);
    return rows[0];
  },
  async del(id) {
    await dbRun(`DELETE FROM cardio_log WHERE id = ? AND user_id = ?`, [id, ME]);
    return { ok: true };
  },
  async weekly(start, end) {
    if (!start || !end) throw new Error('start and end required');
    const rows = await dbQuery(
      `SELECT date, duration_min FROM cardio_log WHERE user_id = ? AND date BETWEEN ? AND ?`,
      [ME, start, end]
    );
    const byWeek = {};
    for (const row of rows) {
      // Calendar days, weeks in UTC, like the server (Stats._weekStart).
      const weekStart = Stats._weekStart(String(row.date).slice(0, 10));
      byWeek[weekStart] = (byWeek[weekStart] || 0) + row.duration_min;
    }
    return Object.entries(byWeek).map(([week, minutes]) => ({ week, minutes })).sort((a, b) => a.week.localeCompare(b.week));
  },
};

// Exercises saved by name only read as the
// library exercise of that name, by the rule the server uses
// (planned-workout.js nameIndex). The library is read only when one is there.
const _nameOnly = (ex) => ex && typeof ex === 'object' && (ex.exercise_id == null || ex.exercise_id === '') && ex.exercise_name;
async function _linkNames(workouts) {
  if (!workouts.some(w => Array.isArray(w.exercises) && w.exercises.some(_nameOnly))) return workouts;
  const index = nameIndex(await dbQuery(`SELECT id, name, is_global FROM exercises WHERE deleted_at IS NULL`, []), foldText);
  for (const w of workouts) w.exercises = withNameIds(w.exercises, index, foldText);
  return workouts;
}

const Stats = {
  async _allWorkouts() {
    const rows = await dbQuery(
      `SELECT * FROM workout_log WHERE user_id = ? AND deleted_at IS NULL`,
      [ME]
    );
    return _linkNames(rows.map(_workoutFromRow));
  },
  // Any ticked set: a workout worth reading for volume, records and the
  // rest. Whether its DAY was trained is the shared rule's (_trained).
  _hasCompletedSet(w) {
    return (w.exercises || []).some(ex => (ex.sets || []).some(s => s?.completed));
  },
  // Trained days by the rule the server and every screen use
  // (src/lib/trained-day.js). `cardio`: the app's Track Cardio switch, sent
  // with the request as it is to the server.
  async _trained(cardio) {
    const on = cardio === '1' || cardio === 1 || cardio === true;
    const cardioRows = on ? await dbQuery(`SELECT date FROM cardio_log WHERE user_id = ?`, [ME]) : [];
    return trainedDates({ workouts: await Stats._allWorkouts(), cardio: cardioRows, cardioOn: on });
  },
  _inRange(w, from, to) { return (!from || w.date >= from) && (!to || w.date <= to); },
  // Workout dates are calendar days, so week maths run in UTC on the bare
  // date. Parsing them as local time put every workout on the previous day
  // for anyone west of UTC.
  _weekStart(date) {   // Monday, like the server
    const d = new Date(`${date}T00:00:00Z`);
    const day = d.getUTCDay();
    d.setUTCDate(d.getUTCDate() - (day === 0 ? 6 : day - 1));
    return d.toISOString().slice(0, 10);
  },
  async _library() {
    // Includes cleared library rows (#49) so old sets still resolve.
    const rows = await dbQuery(`SELECT id, primary_muscles, secondary_muscles, category, load_type FROM exercises`, []);
    const map = new Map();
    for (const r of rows) {
      map.set(Number(r.id), {
        primary: _parseJson(r.primary_muscles, []),
        secondary: _parseJson(r.secondary_muscles, []),
        category: r.category || '',
        load_type: r.load_type || null,
      });
    }
    return map;
  },
  async earliestWorkoutDate() {
    const rows = await dbQuery(`SELECT MIN(date) AS d FROM workout_log WHERE user_id = ? AND deleted_at IS NULL`, [ME]);
    return { date: rows[0]?.d || null };
  },
  async streaks(cardio) {
    // Mirror of GET /api/stats/streaks: trained days, counted back from
    // today, or from yesterday while today isn't trained yet.
    const dates = await Stats._trained(cardio);
    const today = new Date().toLocaleDateString('sv-SE');
    const sessions = (await Stats._allWorkouts()).filter(w => hasWorkingSet(w.exercises)).length;
    return { currentStreak: currentStreak(dates, today), longestStreak: longestStreak(dates), totalWorkouts: dates.size, totalSessions: sessions };
  },
  async volume(from, to) {
    // Mirror of GET /api/stats/volume: [{ week, volume }] by Monday week,
    // with each exercise's load type (unilateral counts both sides).
    const lib = await Stats._library();
    const rows = (await Stats._allWorkouts()).filter(Stats._hasCompletedSet).filter(w => Stats._inRange(w, from, to));
    const byWeek = {};
    for (const w of rows) {
      const week = Stats._weekStart(w.date);
      if (!byWeek[week]) byWeek[week] = 0;
      for (const ex of w.exercises || []) {
        byWeek[week] += exerciseVolume(ex, { libraryLoadType: lib.get(Number(ex.exercise_id))?.load_type });
      }
    }
    return Object.entries(byWeek).map(([week, volume]) => ({ week, volume }));
  },
  async frequency(from, to, cardio) {
    // Mirror of GET /api/stats/frequency: trained days per Monday week.
    return trainedDaysByWeek(await Stats._trained(cardio), from, to);
  },
  async records() {
    // Match server shape: [{ exerciseId, name, maxWeight, maxReps, date, e1rm }].
    // Statistics.svelte renders r.exerciseId, r.name, r.maxWeight, r.maxReps,
    // r.date, r.e1rm directly. Previously native returned legacy keys
    // (exercise_id / exercise_name / weight / reps) that all read as
    // undefined on the records list.
    const all = (await Stats._allWorkouts()).filter(Stats._hasCompletedSet);
    const records = {};
    for (const w of all) {
      for (const ex of w.exercises || []) {
        const id = ex.exercise_id || ex.exercise_name;
        if (!records[id]) {
          records[id] = {
            name: ex.exercise_name, maxWeight: 0, date: '', e1rm: 0, repMax: {},
            maxDuration: 0, maxDurationWeight: 0, maxHoldWeight: 0, durationDate: '',
            maxDistance: 0, maxDistanceWeight: 0, maxDistanceLoad: 0, distanceDate: '',
            maxCalories: 0, maxCaloriesWeight: 0, maxCaloriesLoad: 0, caloriesDate: '',
          };
        }
        for (const s of ex.sets || []) {
          if (!s.completed || s.warmup) continue;
          // Mirror of accumulateRecord in server/lib/volume.js: a timed,
          // distance or calorie set moves its own fields (the longest hold,
          // the longest distance, the most calories, issues #89 and #119)
          // and never the rep fields.
          const amount = _RECORD_AMOUNT[setKind(ex, s)];
          if (amount) {
            const [field, max, maxW, when, load] = amount;
            const v = Number(s[field]) || 0;
            if (v <= 0) continue;
            const hw = Number(s.weight) || 0;
            const r = records[id];
            if (hw > r[load]) r[load] = hw;
            if (v > r[max] || (v === r[max] && hw > r[maxW])) {
              r[max] = v; r[maxW] = hw; r[when] = w.date;
            }
            continue;
          }
          const wt = Number(s.weight) || 0;
          const reps = Number(setReps(s)) || 0;
          if (wt <= 0) continue;
          foldRepMax(records[id].repMax, wt, reps, w.date);
          const e1rm = reps === 1 ? wt : Math.round(wt * (1 + reps / 30));
          if (wt > records[id].maxWeight) {
            records[id].maxWeight = wt;
            records[id].maxReps = reps;
            records[id].date = w.date;
          }
          if (e1rm > records[id].e1rm) records[id].e1rm = e1rm;
        }
      }
    }
    return Object.entries(records).map(([id, r]) => ({ exerciseId: id, ...r }));
  },
  async progressFor(exerciseId, from, to) {
    // Match server shape: [{ date, maxWeight, totalVolume, sets, avgRpe }].
    // Statistics.svelte's progress chart + history list keys off these.
    const rows = (await Stats._allWorkouts())
      .filter(Stats._hasCompletedSet)
      .filter(w => (!from || w.date >= from) && (!to || w.date <= to))
      .sort((a, b) => a.date.localeCompare(b.date));
    const out = [];
    for (const w of rows) {
      const ex = (w.exercises || []).find(e => Number(e.exercise_id) === Number(exerciseId));
      if (!ex) continue;
      // Mirror of GET /api/stats/progress (issue #89): timed sets chart by
      // longest hold whatever the load; rep sets still need real weight.
      const working = (ex.sets || []).filter(s => s.completed && !s.warmup);
      // Distance and calorie sets (issue #119) chart the same way.
      const timedSets = working.filter(s => isTimedSet(ex, s) && (Number(s.duration_sec) || 0) > 0);
      const distanceSets = working.filter(s => setKind(ex, s) === 'distance' && (Number(s.distance_m) || 0) > 0);
      const calorieSets = working.filter(s => setKind(ex, s) === 'calories' && (Number(s.calories) || 0) > 0);
      const repSets = working.filter(s => isRepSet(ex, s) && (Number(s.weight) || 0) > 0);
      const completed = [...repSets, ...timedSets, ...distanceSets, ...calorieSets];
      if (!completed.length) continue;
      const maxWeight = repSets.length ? Math.max(...repSets.map(s => Number(s.weight) || 0)) : 0;
      const maxDuration = timedSets.length ? Math.max(...timedSets.map(s => Number(s.duration_sec) || 0)) : 0;
      const maxDistance = distanceSets.length ? Math.max(...distanceSets.map(s => Number(s.distance_m) || 0)) : 0;
      const maxCalories = calorieSets.length ? Math.max(...calorieSets.map(s => Number(s.calories) || 0)) : 0;
      const totalVolume = repSets.reduce((sum, s) => sum + (Number(s.weight) || 0) * (Number(s.reps) || 0), 0);
      const rpeValues = completed
        .map(s => parseFloat(s.rpe))
        .filter(n => Number.isFinite(n) && n > 0);
      const avgRpe = rpeValues.length
        ? Math.round((rpeValues.reduce((a, b) => a + b, 0) / rpeValues.length) * 10) / 10
        : null;
      out.push({ date: w.date, maxWeight, maxDuration, maxDistance, maxCalories, totalVolume, sets: completed.length, avgRpe });
    }
    return out;
  },
  async muscleGroupVolume(from, to) {
    // Mirror of GET /api/stats/muscle-group-volume: [{ muscle, sets, volume }]
    // by volume, with each exercise's load type.
    const lib = await Stats._library();
    const all = (await Stats._allWorkouts()).filter(Stats._hasCompletedSet).filter(w => Stats._inRange(w, from, to));
    const out = {};
    for (const w of all) {
      for (const ex of w.exercises || []) {
        const info = lib.get(Number(ex.exercise_id)) || { primary: [], category: 'other', load_type: null };
        const groups = info.primary.length ? info.primary : [info.category || 'other'];
        const normalized = [...new Set(groups.map(normalizeMuscle))];
        const lt = resolveLoadType(ex, info.load_type);
        for (const s of ex.sets || []) {
          if (!s.completed || s.warmup || (Number(s.weight) || 0) <= 0) continue;
          if (!isRepSet(ex, s)) continue;   // a hold, a row or a ride has no volume
          const v = setVolume(s, lt);
          if (v <= 0) continue;
          for (const g of normalized) {
            if (!out[g]) out[g] = { muscle: g, sets: 0, volume: 0 };
            out[g].sets++;
            out[g].volume += v;
          }
        }
      }
    }
    return Object.values(out).sort((a, b) => b.volume - a.volume);
  },
  async muscleEffectiveSets(from, to) {
    // Mirror of GET /api/stats/muscle-effective-sets, the body map: completed
    // working sets per drawable muscle, primary 1.0, secondary 0.4. Missing
    // here, it failed Statistics on Android (issue #101).
    const lib = await Stats._library();
    const all = (await Stats._allWorkouts()).filter(Stats._hasCompletedSet).filter(w => Stats._inRange(w, from, to));
    const load = {};
    for (const w of all) {
      for (const ex of w.exercises || []) {
        const info = lib.get(Number(ex.exercise_id)) || { primary: [], secondary: [], category: '' };
        const setCount = (ex.sets || []).filter(s => s.completed && !s.warmup).length;
        if (!setCount) continue;
        const per = musclesOf({ primary: info.primary, secondary: info.secondary, category: String(info.category || '').toLowerCase() });
        for (const slug in per) load[slug] = (load[slug] || 0) + per[slug] * setCount;
      }
    }
    return load;
  },
  async weekdayDistribution(from, to, cardio) {
    return weekdayCounts(await Stats._trained(cardio), from, to);
  },
};

const AiChat = {
  async getHistory() {
    const rows = await dbQuery(
      // The newest 1000, oldest first.
      `SELECT id, role, content, created_at FROM (SELECT id, role, content, created_at FROM ai_chat_history WHERE user_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1000) ORDER BY id ASC`,
      [ME]
    );
    return rows;
  },
  async append(role, content) {
    const r = await dbRun(
      `INSERT INTO ai_chat_history (user_id, role, content, created_at) VALUES (?, ?, ?, ?)`,
      [ME, role, content, _now()]
    );
    return { id: r.lastId };
  },
  async clear() {
    await dbRun(`DELETE FROM ai_chat_history WHERE user_id = ?`, [ME]);
    return { ok: true };
  },
  // /api/ai/chat — handled at the client by aiChat.js (direct provider call).
  // In standalone mode the server's proxy isn't used; the existing aiChat.js
  // already routes directly to Claude/OpenAI/Gemini, so this stub never fires.
  proxy() { throw new _Unsupported('AI chat is dispatched directly to the provider in standalone mode.'); },
};

const Notify = {
  // Push services (Apprise/Gotify/ntfy) are direct-callable from the client
  // via CapacitorHttp; the server proxy isn't needed in standalone mode.
  // notifications.js already routes around /api/notify on native.
  send() { return { ok: true, dispatched: 'client' }; },
};

const FullBackup = {
  // Local-backup module replaces /api/full-backup in standalone mode.
  // Kept as a stub so the Settings UI surfaces a clear "use Local Backup" hint.
  unsupported() { throw new _Unsupported('Use Settings → Local Backup in standalone mode.'); },
};

// ── path → handler dispatch ──────────────────────────────────────────────

/**
 * Route an /api/... request to the right handler. Returns a plain object
 * (will be JSON-encoded by the fetch interceptor) or throws on error.
 *
 * Throwing _Unsupported indicates "this endpoint requires a server"; the
 * interceptor turns that into HTTP 501.
 */
async function handle(method, path, body, query) {
  const m = method.toUpperCase();
  // Strip leading slash + split. Query string is already parsed by caller.
  const segs = path.replace(/^\/+/, '').split('/');
  // segs[0] is always "api"
  if (segs[0] !== 'api') throw new _Unsupported(`Not an API path: ${path}`);

  const r = segs[1];
  const id = segs[2];
  const sub = segs[3];

  // ── /api/auth/* ────────────────────────────────────────────────────────
  if (r === 'auth') {
    if (id === 'me'              && m === 'GET')    return Auth.me();
    if (id === 'me'              && m === 'DELETE') { await Settings.clearData(); return { ok: true }; }
    if (id === 'status'          && m === 'GET')    return Auth.status();
    if (id === 'login'           && m === 'POST')   return Auth.loginOffline();
    if (id === 'logout'          && m === 'POST')   return Auth.noopOk();
    if (id === 'register'        && m === 'POST')   return Auth.loginOffline();
    if (id === 'profile'         && m === 'PUT')    return Auth.updateProfile(body || {});
    if (id === 'password'        && m === 'PUT')    return Auth.noopOk();
    if (id === 'users'           && m === 'GET' && !sub) return Auth.users();
    if (id === 'users'           && sub)            return Auth.me();
    if (id === 'forgot-password' && m === 'POST')   return Auth.noopOk();
    if (id === 'reset-password'  && m === 'POST')   return Auth.noopOk();
    if (id === 'recover'         && m === 'POST')   return Auth.noopOk();
    if (id === 'invite'          && m === 'POST')   throw new _Unsupported('Invitations require a server.');
    if (id === 'accept-invite'   && m === 'POST')   throw new _Unsupported('Invitations require a server.');
    if (id === 'validate-token'  && m === 'POST')   throw new _Unsupported('Invitations require a server.');
    if (id === 'management')                         return Auth.noopOk();
  }

  // ── /api/app-config ────────────────────────────────────────────────────
  if (r === 'app-config') {
    if (!id              && m === 'GET')  return AppConfig.get();
    if (!id              && m === 'PUT')  return AppConfig.set(body || {});
    if (id === 'env-locks' && m === 'GET') return AppConfig.envLocks();
    if (id === 'test-email')               throw new _Unsupported('Email tests require a server.');
  }

  // ── /api/settings ──────────────────────────────────────────────────────
  if (r === 'settings') {
    if (!id              && m === 'GET') return Settings.get();
    if (!id              && m === 'PUT') return Settings.put(body || {});
    if (id === 'clear-data' && m === 'DELETE') return Settings.clearData();
    if (id === 'push-test') return { ok: true, dispatched: 'client' };
  }

  // ── /api/exercises ─────────────────────────────────────────────────────
  if (r === 'exercises') {
    if (!id                                  && m === 'GET')    return Exercises.list(query || {});
    if (!id                                  && m === 'POST')   return Exercises.create(body || {});
    if (id === 'custom' && sub === 'all'     && m === 'DELETE') return Exercises.deleteAllCustom();
    if (id === 'media-urls')                                    return [];
    // Usage stats — compute from local workout_log so sort+recency work
    // in standalone mode too.
    if (id === 'usage' && m === 'GET') {
      const rows = await dbQuery(
        `SELECT date, exercises FROM workout_log
          WHERE user_id = ? AND completed = 1 AND deleted_at IS NULL
          ORDER BY date DESC`, [ME]
      );
      const out = {};
      for (const row of rows) {
        let exs;
        try { exs = JSON.parse(row.exercises || '[]'); } catch { continue; }
        const seen = new Set();
        for (const ex of exs) {
          if (!ex.exercise_id) continue;
          const hasCompleted = (ex.sets || []).some(s => s.completed && !s.warmup);
          if (!hasCompleted) continue;
          const k = `${ex.exercise_id}`;
          if (seen.has(k)) continue;
          seen.add(k);
          if (!out[k]) out[k] = { count: 0, last_date: row.date };
          out[k].count++;
          if (row.date > out[k].last_date) out[k].last_date = row.date;
        }
      }
      return out;
    }
    if (id === 'sources' && sub === 'list')                     return Exercises.sourcesList();
    if (id === 'sources' && sub === 'import' && m === 'POST')   return Exercises.sourcesImport(body?.source, body?.apiKey);
    if (id === 'sources' && sub === 'toggle' && m === 'POST')   return Exercises.sourcesToggle(body?.source, body?.enabled);
    if (id === 'sources' && sub === 'clear'  && m === 'POST')   return Exercises.sourcesClear(body?.source);
    if (id === 'sources')                                        Exercises.unsupported();
    if (id === 'sync-wger' && m === 'POST')                     return Exercises.sourcesImport('wger');
    if (/^-?\d+$/.test(id) && m === 'GET')    return Exercises.get(Number(id));
    if (/^-?\d+$/.test(id) && m === 'PUT')    return Exercises.update(Number(id), body || {});
    if (/^-?\d+$/.test(id) && m === 'DELETE') return Exercises.del(Number(id));
  }

  // ── /api/exercise-import ──────────────────────────────────────────────
  // Standalone parity for the custom-catalog JSON import (mirrors
  // server/routes/exercise-import.js#import-json). The catalogs/* endpoints
  // need to keep working too so users can manage what they've imported.
  if (r === 'exercise-import') {
    // POST /api/exercise-import/import-json
    if (id === 'import-json' && m === 'POST') {
      const catalogName = String(body?.catalogName || '').trim();
      if (!catalogName) throw new Error('catalogName is required');
      if (catalogName.length > 60) throw new Error('catalogName must be 60 characters or fewer');
      const list = Array.isArray(body?.exercises) ? body.exercises : null;
      if (!list) throw new Error('exercises must be an array');
      if (list.length === 0) throw new Error('exercises array is empty');
      if (list.length > 10000) throw new Error('exercises array exceeds 10,000 row cap');

      const source = `import:${catalogName}`;
      const _norm = s => String(s || '').trim().replace(/\s+/g, ' ');
      const _arr  = v => Array.isArray(v) ? v.filter(x => typeof x === 'string').map(_norm).filter(Boolean) : [];
      const _str  = v => (v == null || v === '') ? null : String(v);

      const seen = new Set();
      let count = 0, duplicates = 0, skipped = 0;
      for (const raw of list) {
        const name = _norm(raw?.name);
        if (!name) { skipped++; continue; }
        const equipment = _arr(raw?.equipment);
        const key = name.toLowerCase() + '||' + equipment.join(',').toLowerCase();
        if (seen.has(key)) { duplicates++; continue; }
        seen.add(key);
        try {
          await dbRun(
            `INSERT OR IGNORE INTO exercises (name, category, equipment, instructions,
               primary_muscles, secondary_muscles, img_url, gif_url, video_url,
               source, is_global, created_by, created_at, updated_at, sync_state)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'pending')`,
            [
              name,
              _str(raw?.category) || 'other',
              JSON.stringify(equipment),
              _str(raw?.instructions),
              JSON.stringify(_arr(raw?.primary_muscles)),
              JSON.stringify(_arr(raw?.secondary_muscles)),
              _str(raw?.img_url),
              _str(raw?.gif_url),
              _str(raw?.video_url),
              source,
              _owner(),
              _now(),
              _now(),
            ]
          );
          count++;
        } catch { skipped++; }
      }
      return { ok: true, catalogName, count, duplicates, skipped };
    }
    // GET /api/exercise-import/catalogs → list imported catalogs
    if (id === 'catalogs' && !sub && m === 'GET') {
      const rows = await dbQuery(
        `SELECT source, COUNT(*) AS count FROM exercises
         WHERE source LIKE 'import:%' AND deleted_at IS NULL
         GROUP BY source`,
        []
      );
      const out = [];
      for (const r of rows) {
        const name = r.source.replace(/^import:/, '');
        const disabled = (await dbQuery(
          `SELECT value FROM user_settings WHERE user_id = ? AND key = ?`,
          [ME, `catalog_disabled_${name}`]
        ))[0];
        out.push({
          id: r.source, name, count: r.count,
          enabled: !disabled?.value || disabled.value === 'false',
        });
      }
      return out;
    }
    // POST /api/exercise-import/catalogs/toggle
    if (id === 'catalogs' && sub === 'toggle' && m === 'POST') {
      const name = String(body?.name || '').trim();
      const enabled = !!body?.enabled;
      const key = `catalog_disabled_${name}`;
      if (enabled) {
        await dbRun(`DELETE FROM user_settings WHERE user_id = ? AND key = ?`, [ME, key]);
      } else {
        await dbRun(
          `INSERT OR REPLACE INTO user_settings (user_id, key, value, updated_at, sync_state)
           VALUES (?, ?, ?, ?, 'pending')`,
          [ME, key, 'true', _now()]
        );
      }
      return { ok: true };
    }
    // POST /api/exercise-import/catalogs/delete
    if (id === 'catalogs' && sub === 'delete' && m === 'POST') {
      const name = String(body?.name || '').trim();
      const source = `import:${name}`;
      const r = await dbRun(
        `UPDATE exercises SET deleted_at = ?, sync_state = 'pending' WHERE source = ? AND deleted_at IS NULL`,
        [_now(), source]
      );
      await dbRun(`DELETE FROM user_settings WHERE user_id = ? AND key = ?`, [ME, `catalog_disabled_${name}`]);
      return { ok: true, removed: r?.changes || 0 };
    }
    Exercises.unsupported();
  }

  // ── /api/workout/:date | /api/workout/recent | /api/workout/history/:exerciseId ─
  // Server wraps GET /:date and PUT /:date responses in { workout: ... };
  // matching that here so loadWorkout in src/stores/workout.js — which does
  // todayLog.set(data.workout || null) — works whether reading from cache
  // (native) or from the server (PWA).
  if (r === 'workout') {
    if (id === 'recent'  && m === 'GET') return Workout.recent(query?.limit);
    if (id === 'history' && /^-?\d+$/.test(sub) && m === 'GET') return Workout.historyFor(Number(sub));
    if (id === 'history' && sub) return [];
    // /api/workout/:date/sessions (issue #76) — every session that date.
    if (id && sub === 'sessions' && m === 'GET') return { sessions: await Workout.sessions(id) };
    if (id              && m === 'GET')    return { workout: await Workout.byDate(id, query?.id != null ? Number(query.id) : null) };
    if (id              && m === 'PUT')    return { workout: await Workout.upsert(id, body || {}) };
    if (id              && m === 'DELETE') return Workout.del(id, query?.id != null ? Number(query.id) : null);
  }

  // ── /api/body-stats/:date | /api/body-stats/range ─────────────────────
  // Server wraps GET /:date and PUT /:date in { stats: ... }; range returns
  // a bare array. BodyStats.svelte reads data.stats off the wrapper.
  if (r === 'body-stats') {
    if (id === 'range' && m === 'GET') return BodyStats.range(query?.from, query?.to);
    if (id              && m === 'GET') return { stats: await BodyStats.get(id) };
    if (id              && m === 'PUT') return { stats: await BodyStats.put(id, body || {}) };
  }

  // ── /api/excused-days[/:date] ─────────────────────────────────────────
  if (r === 'excused-days') {
    if (!id && m === 'GET')    return Excused.list();
    if (id && m === 'PUT')     return Excused.put(id, body || {});
    if (id && m === 'DELETE')  return Excused.del(id);
  }

  // ── /api/cardio/* ─────────────────────────────────────────────────────
  if (r === 'cardio') {
    if (!id                                  && m === 'GET')    return Cardio.list(query?.start, query?.end);
    if (!id                                  && m === 'POST')   return Cardio.create(body || {});
    if (id === 'stats' && sub === 'weekly'   && m === 'GET')    return Cardio.weekly(query?.start, query?.end);
    if (id === 'templates'                   && m === 'GET')    return Cardio.templates();
    // Bare /:date fetches sessions for a single day.
    if (id && /^\d{4}-\d{2}-\d{2}$/.test(id) && m === 'GET')    return Cardio.byDate(id);
    if (id && /^-?\d+$/.test(id)               && m === 'PUT')    return Cardio.update(Number(id), body || {});
    if (id && /^-?\d+$/.test(id)               && m === 'DELETE') return Cardio.del(Number(id));
  }

  // ── /api/stats/* ──────────────────────────────────────────────────────
  if (r === 'stats') {
    // Same range parameters as the server (start/end); from/to kept for any
    // older caller (issue #101: the Statistics page sends start/end, so the
    // range used to be ignored here).
    const from = query?.start ?? query?.from, to = query?.end ?? query?.to;
    if (id === 'earliest-workout-date')  return Stats.earliestWorkoutDate();
    if (id === 'streaks')                return Stats.streaks(query?.cardio);
    if (id === 'volume')                 return Stats.volume(from, to);
    if (id === 'frequency')              return Stats.frequency(from, to, query?.cardio);
    if (id === 'records')                return Stats.records();
    // WODs are kept by the server only: the web app is the one RepBoard ships.
    if (id === 'wods')                   return [];
    if (id === 'muscle-group-volume')    return Stats.muscleGroupVolume(from, to);
    if (id === 'muscle-effective-sets')  return Stats.muscleEffectiveSets(from, to);
    if (id === 'weekday-distribution')   return Stats.weekdayDistribution(from, to, query?.cardio);
    if (id === 'progress' && /^-?\d+$/.test(sub)) return Stats.progressFor(Number(sub), from, to);
  }

  // ── /api/ai/* ─────────────────────────────────────────────────────────
  if (r === 'ai') {
    if (id === 'history' && m === 'GET')    return AiChat.getHistory();
    if (id === 'history' && m === 'DELETE') return AiChat.clear();
    if (id === 'chat')                      return AiChat.proxy();
  }

  // ── /api/notify ───────────────────────────────────────────────────────
  if (r === 'notify') return Notify.send();

  // ── /api/full-backup ──────────────────────────────────────────────────
  if (r === 'full-backup') FullBackup.unsupported();

  // ── /api/upload + /api/upload/exercise-media ──────────────────────────
  // Standalone equivalent of the server's multer routes: write the blob
  // to Capacitor Filesystem under Directory.Data/lifttrace-uploads/,
  // return the same JSON shape so call sites (Profile avatar, MediaInput)
  // don't need to branch on platform.
  if (r === 'upload') {
    if (m !== 'POST') throw new _Unsupported(`Unsupported upload method: ${m}`);
    if (!body || typeof body.get !== 'function') {
      throw new _Unsupported('Upload requires a FormData payload with a file field.');
    }
    const file = body.get('file');
    if (!file) throw new _Unsupported('No file in upload payload.');
    const { writeLocalUpload } = await import('./local-uploads.js');
    const isExercise = id === 'exercise-media';
    const written = await writeLocalUpload(file, {
      category:     isExercise ? 'exercise' : 'avatar',
      originalName: file.name || '',
    });
    // /api/upload server response: { url, mimeType }
    // /api/upload/exercise-media: { url, kind, mimeType, size }
    return isExercise
      ? { url: written.url, kind: written.kind, mimeType: written.mimeType, size: written.size }
      : { url: written.url, mimeType: written.mimeType };
  }

  // ── /api/proxy ────────────────────────────────────────────────────────
  if (r === 'proxy')        throw new _Unsupported('Image proxying requires a server.');

  // ── /api/workout-import ──────────────────────────────────────────────
  // Standalone parity for the Strong/Hevy/FitNotes/JEFit CSV importers.
  // The adapters in src/lib/workout-import/ are pure JS copies of their
  // server siblings, so the only thing that changes vs the server route
  // is where the parsed workouts get written (local SQLite vs server DB).
  if (r === 'workout-import') {
    if (m !== 'POST') throw new _Unsupported(`Unsupported workout-import method: ${m}`);
    if (!body || typeof body.get !== 'function') {
      throw new _Unsupported('Workout import requires a FormData payload with a file field.');
    }
    const file = body.get('file');
    if (!file) throw new _Unsupported('No file in workout-import payload.');
    const source = String(body.get('source') || '');
    const SUPPORTED = ['strong', 'hevy', 'fitnotes', 'jefit'];
    if (!SUPPORTED.includes(source)) throw new _Unsupported(`Unsupported source: ${source}`);

    const text = await file.text();
    const userUnit = await (async () => {
      const row = (await dbQuery(`SELECT value FROM user_settings WHERE user_id = ? AND key = 'weightUnit'`, [ME]))[0];
      if (!row) return 'lbs';
      try { return JSON.parse(row.value); } catch { return row.value || 'lbs'; }
    })();

    const { parseStrong }   = await import('./workout-import/strong.js');
    const { parseHevy }     = await import('./workout-import/hevy.js');
    const { parseFitnotes } = await import('./workout-import/fitnotes.js');
    const { parseJefit }    = await import('./workout-import/jefit.js');
    const { matchExercise } = await import('./workout-import/common.js');
    const parse = { strong: parseStrong, hevy: parseHevy, fitnotes: parseFitnotes, jefit: parseJefit }[source];

    let workouts;
    try { workouts = parse(text, userUnit); }
    catch (e) { throw new Error(`Parse failed: ${e.message}`); }
    if (!workouts.length) throw new Error('No workouts found in file');

    const library = await dbQuery(
      `SELECT id, name FROM exercises WHERE (is_global = 1 OR created_by IS ?) AND deleted_at IS NULL`,
      [_owner()]
    );

    // ── /preview ──────────────────────────────────────────────────────
    if (id === 'preview') {
      let totalSets = 0;
      const unmatched = new Map();
      const matched   = new Set();
      for (const w of workouts) {
        for (const ex of w.exercises) {
          totalSets += (ex.sets || []).length;
          const found = matchExercise(ex.sourceName, library);
          if (found) matched.add(ex.sourceName);
          else unmatched.set(ex.sourceName, (unmatched.get(ex.sourceName) || 0) + 1);
        }
      }
      // Preview and commit use the same date + name key as the server.
      const dates = [...new Set(workouts.map(w => w.date))];
      const namesByDate = new Map();
      // Batch placeholders to keep large CSVs below SQLite's parameter limit.
      for (let i = 0; i < dates.length; i += 400) {
        const batch = dates.slice(i, i + 400);
        const rows = await dbQuery(
          `SELECT date, name FROM workout_log
           WHERE user_id = ? AND deleted_at IS NULL AND date IN (${batch.map(() => '?').join(',')})`,
          [ME, ...batch]
        );
        for (const row of rows) {
          if (!namesByDate.has(row.date)) namesByDate.set(row.date, new Set());
          namesByDate.get(row.date).add(row.name);
        }
      }
      const duplicateCount = workouts.filter(w => namesByDate.get(w.date)?.has(w.name || 'Imported')).length;
      return {
        workouts: workouts.length,
        sets: totalSets,
        uniqueExercises: matched.size + unmatched.size,
        matchedExercises: matched.size,
        unmatchedExercises: [...unmatched.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 40)
          .map(([name, count]) => ({ name, count })),
        duplicateDates: duplicateCount,
        dateRange: { from: workouts[0].date, to: workouts[workouts.length - 1].date },
      };
    }

    // ── /commit ───────────────────────────────────────────────────────
    if (id === 'commit') {
      const dupeMode = String(body.get('onDuplicate') || '') === 'replace' ? 'replace' : 'skip';
      let imported = 0, skipped = 0, replaced = 0;
      for (const w of workouts) {
        const name = w.name || 'Imported';
        const existing = (await dbQuery(
          `SELECT id, session_seq FROM workout_log
           WHERE user_id = ? AND date = ? AND name = ? AND deleted_at IS NULL
           ORDER BY session_seq, id LIMIT 1`,
          [ME, w.date, name]
        ))[0];
        if (existing && dupeMode === 'skip') { skipped++; continue; }
        const sessionSeq = existing ? existing.session_seq : (await dbQuery(
          `SELECT COALESCE(MAX(session_seq), -1) + 1 AS n FROM workout_log WHERE user_id = ? AND date = ?`,
          [ME, w.date]
        ))[0].n;
        const exerciseRows = w.exercises.map(ex => {
          const match = matchExercise(ex.sourceName, library);
          return {
            exercise_id:   match ? match.id : null,
            exercise_name: match ? match.name : ex.sourceName,
            sets:          ex.sets,
            superset_id:   ex.superset_id ?? null,
            superset_size: ex.superset_size || 1,
            ...(ex.set_type ? { set_type: ex.set_type } : {}),
          };
        });
        const now = _now();
        const insert = {
          statement: `INSERT INTO workout_log
            (user_id, date, name, notes, duration_min, exercises, completed, session_seq, created_at, updated_at, sync_state)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'pending')`,
          values: [ME, w.date, name, w.notes || null, w.duration_min || null,
            JSON.stringify(exerciseRows), sessionSeq, now, now],
        };
        if (existing) {
          // Keep the old id as a sync tombstone only when the replacement succeeds.
          await dbExec([{
            statement: `UPDATE workout_log SET deleted_at = ?, sync_state = 'pending' WHERE id = ?`,
            values: [now, existing.id],
          }, insert]);
          replaced++;
        } else {
          await dbRun(insert.statement, insert.values);
        }
        imported++;
      }
      return { imported, skipped, replaced };
    }

    throw new _Unsupported(`Unknown workout-import endpoint: ${id}`);
  }

  throw new _Unsupported(`No standalone handler for ${m} ${path}`);
}

export const LtApiNative = { handle, _Unsupported };
