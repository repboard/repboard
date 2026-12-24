/**
 * migrate.js — Standalone → server data migration.
 *
 * Called from NativeSetup after the user logs in to a server. If the local
 * SQLite has data from a prior standalone session, surface counts so the
 * user can pick: upload local → server, replace local with server, or
 * merge (upload then pull).
 *
 * Mirrors NutriTrace's pattern (Settings.svelte three-option dialog) but
 * adds two improvements: (1) the dialog shows per-table counts before the
 * user commits, and (2) the upload pass returns a per-table success/error
 * summary so the user actually knows whether the migration completed.
 *
 * Server endpoints used (already exist):
 *   PUT  /api/workout/:date         each workout as a new session (new_session + client_key)
 *   PUT  /api/body-stats/:date      upserts on (user_id, date)
 *   POST /api/exercises             creates a custom exercise
 *   PUT  /api/settings              upserts a single user setting (key, value)
 *
 * Each logged workout goes up as a session of its own, beside anything the
 * server already has that day; body stats merge into the server's day. Every
 * create carries a client_key from this phone's row, and only rows the
 * server doesn't have are sent, so running upload twice sends nothing twice.
 * What went up intact is then removed here (the next sync brings the
 * server's copy); what didn't stays.
 *
 * Excused days (issue #121) go up by date, each with when it was made
 * (X-Edited-At), so the server keeps whichever edit of that day is newer.
 *
 * Workouts, body stats, cardio and excused days go up marked `history_upload`: it is
 * history arriving, not something logged now, so the server sends none of
 * their webhooks (server/lib/log-webhooks.js isHistoryUpload).
 */

import { dbQuery, dbRun } from './db-native.js';
import { isNative, getServerUrl, getAuthToken } from './platform.js';
import md5 from './md5.js';

/**
 * Count local rows that would be uploaded. Returns
 * `{ workouts, bodyStats, customExercises, settings, total }`.
 *
 * Local reads only, no network: the same rows uploadLocalToServer sends
 * (see _toUpload), so the dialog never promises more than goes up.
 */
export async function countLocalData({ serverUrl = getServerUrl(), userId, confirmServer } = {}) {
  if (!isNative) return _empty();
  try {
    // Exactly what uploadLocalToServer sends: not what Disconnect kept from
    // this same account (it goes back in place, changes as updates).
    const la = await import('./local-account.js');
    const phones = await la.copyIsPhones();
    const match = phones && serverUrl ? await la.uploadMatch(serverUrl, userId ?? la.tokenUserId(), confirmServer ? { confirmServer } : {}) : null;
    const back = match ? await (await import('./sync.js')).countFromOrigin(match) : {};
    const up = await _toUpload({ before: phones, back });
    const w = up.workouts.length, b = up.bodyStats.length,
      e = up.customExercises.length, s = up.settings.length, c = up.cardio.length, x = up.excused.length;
    const total = w + b + e + s + c + x;
    return { workouts: w, bodyStats: b, customExercises: e, cardio: c, excusedDays: x, settings: s, total };
  } catch (err) {
    console.warn('[migrate] countLocalData failed:', err?.message || err);
    return _empty();
  }
}

/**
 * Push every local row to the server. Caller is responsible for putting the
 * app into server mode FIRST (setNativeMode('server') + setServerUrl +
 * setAuthToken) so apiFetch routes the writes correctly. Returns
 * `{ success: { workouts, bodyStats, ... }, errors: [...], total, totalSuccess }`.
 *
 * `onProgress(stage, current, total)` is called between each row so the UI
 * can render a progress bar. `stage` is one of: 'workouts', 'bodyStats',
 * 'customExercises', 'settings'.
 */
export async function uploadLocalToServer({ onProgress, userId, confirmServer } = {}) {
  if (!isNative)        throw new Error('uploadLocalToServer only runs on Capacitor');
  if (!getServerUrl())  throw new Error('Server URL not configured');
  if (!getAuthToken())  throw new Error('Auth token missing — log in first');

  const summary = {
    success: { workouts: 0, bodyStats: 0, customExercises: 0, cardio: 0, excusedDays: 0, settings: 0 },
    errors: [],
    total: 0,
    totalSuccess: 0,
  };

  // What Disconnect kept from this same account goes back to its rows
  // first (changed ones as updates, through the sync); everything else that
  // is the phone's own gets an id below zero. Only those go up.
  {
    const la = await import('./local-account.js');
    await la.prepareCopyForUpload(getServerUrl(), userId ?? la.tokenUserId(), confirmServer ? { confirmServer } : {});
  }

  // ── Custom exercises first ────────────────────────────────────────────────
  // Workouts name exercises by id, and the server gives each its own: kept
  // here, this phone's id to the server's.
  const exMap = new Map();
  // What went up, by local id: the copies here go once it's done (below).
  const uploaded = { exercises: [], workouts: [], bodyStats: [], cardio: [] };
  const up = await _toUpload();
  const customEx = up.customExercises;
  for (let i = 0; i < customEx.length; i++) {
    onProgress?.('customExercises', i, customEx.length);
    const row = customEx[i];
    try {
      const created = await _post('/api/exercises', {
        name:              row.name,
        category:          row.category,
        primary_muscles:   _parseJson(row.primary_muscles),
        secondary_muscles: _parseJson(row.secondary_muscles),
        equipment:         _parseJson(row.equipment),
        instructions:      row.instructions,
        tips:              row.tips,
        img_url:           row.img_url,
        gif_url:           row.gif_url,
        video_url:         row.video_url,
        client_key:        _key('exercise', row),
      });
      if (created?.id) exMap.set(row.id, created.id);
      uploaded.exercises.push(row.id);
      summary.success.customExercises++;
    } catch (e) {
      summary.errors.push({ stage: 'customExercises', name: row.name, message: e.message });
    }
  }

  // Ids here are this phone's own; the server's differ. Every reference
  // that goes up is put in the server's terms, or left out: sent as it was,
  // it named whatever the server has under that number (a library
  // exercise, someone else's row).
  const exId = await _exerciseIdMapper(exMap);

  // ── Workouts: each session as its own ─────────────────────────────────────
  // A new session every time, so a day that already has a workout on the
  // server keeps it untouched and two sessions on one day stay two. Each
  // carries a key from this phone's row, so uploading again doesn't double
  // them. These used to go up as "the day's workout": two sessions merged
  // into one, and a workout already on the server took this one's fields.
  const workouts = up.workouts;
  for (let i = 0; i < workouts.length; i++) {
    onProgress?.('workouts', i, workouts.length);
    const w = workouts[i];
    try {
      const exercises = _mapExercises(_parseJson(w.exercises, []), exId);
      const saved = await _put(`/api/workout/${encodeURIComponent(w.date)}`, {
        new_session:  true,
        client_key:   _key('workout', w),
        name:         w.name,
        exercises,
        notes:        w.notes,
        duration_min: w.duration_min,
        completed:    !!w.completed,
        history_upload: true,
      });
      // The phone's copy goes only when the server's has every exercise
      // and set it had.
      if (_sameWork(exercises, saved?.workout?.exercises)) uploaded.workouts.push(w.id);
      summary.success.workouts++;
    } catch (e) {
      summary.errors.push({ stage: 'workouts', name: w.date, message: e.message });
    }
  }

  // ── Body stats (upserts by date) ──────────────────────────────────────────
  const bodyStats = up.bodyStats;
  for (let i = 0; i < bodyStats.length; i++) {
    onProgress?.('bodyStats', i, bodyStats.length);
    const b = bodyStats[i];
    try {
      // The route reads { stats }; the bare numbers this used to send were
      // read as nothing, so body stats never went up.
      const stats = _parseJson(b.stats, {}) || {};
      const saved = await _put(`/api/body-stats/${encodeURIComponent(b.date)}`, { stats, history_upload: true });
      const there = _parseJson(saved?.stats?.stats, {}) || {};
      if (Object.keys(stats).every(k => JSON.stringify(there[k]) === JSON.stringify(stats[k]))) uploaded.bodyStats.push(b.id);
      summary.success.bodyStats++;
    } catch (e) {
      summary.errors.push({ stage: 'bodyStats', name: b.date, message: e.message });
    }
  }

  // ── Cardio ────────────────────────────────────────────────────────────────
  const cardio = up.cardio;
  for (let i = 0; i < cardio.length; i++) {
    onProgress?.('cardio', i, cardio.length);
    const c = cardio[i];
    try {
      await _post('/api/cardio', {
        date: c.date, activity: c.activity, duration_min: c.duration_min, distance: c.distance,
        distance_unit: c.distance_unit, avg_hr: c.avg_hr, notes: c.notes, is_template: !!c.is_template,
        client_key: _key('cardio', c), history_upload: true,
      });
      uploaded.cardio.push(c.id);
      summary.success.cardio++;
    } catch (e) {
      summary.errors.push({ stage: 'cardio', name: `${c.date} ${c.activity}`, message: e.message });
    }
  }

  // ── Excused days (by date) ────────────────────────────────────────────────
  // Each as it was made: the server keeps a later edit of the same day made
  // elsewhere. A removal goes up only for a day the server has (server_id;
  // one meant for another server was dropped when the copy was prepared).
  const excused = up.excused;
  const excusedDone = [];
  for (let i = 0; i < excused.length; i++) {
    onProgress?.('excusedDays', i, excused.length);
    const x = excused[i];
    try {
      if (x.deleted_at) {
        await _request('DELETE', `/api/excused-days/${encodeURIComponent(x.date)}`, null, { 'X-Edited-At': x.deleted_at });
      } else {
        await _put(`/api/excused-days/${encodeURIComponent(x.date)}`, { reason: x.reason, note: x.note ?? null, history_upload: true },
          x.updated_at ? { 'X-Edited-At': x.updated_at } : {});
      }
      excusedDone.push(x.date);
      summary.success.excusedDays++;
    } catch (e) {
      summary.errors.push({ stage: 'excusedDays', name: x.date, message: e.message });
    }
  }

  // ── User settings (upsert per-key) ────────────────────────────────────────
  const settings = up.settings;
  for (let i = 0; i < settings.length; i++) {
    onProgress?.('settings', i, settings.length);
    const s = settings[i];
    try {
      // Settings kept per exercise name exercises by this phone's ids: in
      // the server's terms, or left out.
      let value = _parseJson(s.value);
      if (_BY_EXERCISE.includes(s.key)) value = _mapExerciseSetting(value, exId);
      await _put('/api/settings', { key: s.key, value });
      summary.success.settings++;
    } catch (e) {
      summary.errors.push({ stage: 'settings', name: s.key, message: e.message });
    }
  }

  // The copies here of everything that went up go: the server's come down
  // with the next sync, and keeping both left two of each on this phone for
  // good. What failed to go up stays, here only.
  for (const id of uploaded.workouts) await dbRun(`DELETE FROM workout_log WHERE id = ?`, [id]);
  for (const id of uploaded.bodyStats) await dbRun(`DELETE FROM body_stats_log WHERE id = ?`, [id]);
  for (const id of uploaded.cardio) await dbRun(`DELETE FROM cardio_log WHERE id = ?`, [id]);
  // An excused day is the server's now (the online save brought its answer
  // here too); a removal is done with.
  for (const date of excusedDone) {
    await dbRun(`DELETE FROM excused_days WHERE date = ? AND deleted_at IS NOT NULL`, [date]);
    await dbRun(`UPDATE excused_days SET sync_state = 'clean' WHERE date = ?`, [date]);
  }
  for (const id of uploaded.exercises) await dbRun(`DELETE FROM exercises WHERE id = ?`, [id]);
  // What stays here names what went up by the server's ids (those rows
  // come down with the next sync), and is this phone's own: ids below zero
  // (sync.js renumberLocalRows), so the server's rows never take its place.
  if (exMap.size) {
    for (const r of await dbQuery(`SELECT id, exercises FROM workout_log`)) {
      const list = _parseJson(r.exercises, []);
      if (!Array.isArray(list) || !list.some(e => e && exMap.has(Number(e.exercise_id)))) continue;
      const next = list.map(e => (e && exMap.has(Number(e.exercise_id)) ? { ...e, exercise_id: exMap.get(Number(e.exercise_id)) } : e));
      await dbRun(`UPDATE workout_log SET exercises = ? WHERE id = ?`, [JSON.stringify(next), r.id]);
    }
  }
  try { await (await import('./sync.js')).renumberLocalRows(); }
  catch (e) { console.warn('[migrate] keeping what didn\'t go up as the phone\'s own failed:', e?.message || e); }

  for (const k of Object.keys(summary.success)) {
    summary.totalSuccess += summary.success[k];
    summary.total        += summary.success[k];
  }
  summary.total += summary.errors.length;
  return summary;
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * What an Upload sends, and the dialog before it counts: every row that is
 * this phone's own ('pending': made here, or everything the account had
 * here after Disconnect), whatever its id. Not a row the server sent here
 * (online saves are mirrored here too), so uploading twice sends nothing
 * twice; not a row whose create is still queued (the sync sends that one);
 * not the exercise library, and not a deleted row.
 */
async function _toUpload({ before = false, back = {} } = {}) {
  const queued = new Set();
  const queuedExcused = new Set();
  for (const r of await dbQuery(`SELECT payload FROM sync_queue`)) {
    try {
      const p = JSON.parse(r.payload);
      if (p?.localId != null) queued.add(Number(p.localId));
      const x = String(p?.path || '').match(/^\/api\/excused-days\/(\d{4}-\d{2}-\d{2})/);
      if (x) queuedExcused.add(x[1]);
    } catch { /* not a create */ }
  }
  // After the copy is prepared (uploadLocalToServer), every row that is the
  // phone's own has an id below zero. Counted before that (the dialog), a
  // copy that is the phone's own still has its standalone ids, and rows
  // Disconnect kept from this same account (`back`) go back, not up.
  const MINE = `COALESCE(sync_state, 'pending') = 'pending'${before ? '' : ' AND id < 0'}`;
  const keep = (t) => rows => rows.filter(r => !queued.has(Number(r.id)) && !back[t]?.has(Number(r.id)));
  return {
    customExercises: keep('exercises')(await dbQuery(
      `SELECT * FROM exercises WHERE source = 'custom' AND COALESCE(is_global, 0) = 0 AND deleted_at IS NULL AND ${MINE} ORDER BY id`)),
    workouts: keep('workout_log')(await dbQuery(
      `SELECT * FROM workout_log WHERE deleted_at IS NULL AND ${MINE} ORDER BY date ASC, session_seq ASC, id ASC`)),
    bodyStats: keep('body_stats_log')(await dbQuery(`SELECT * FROM body_stats_log WHERE deleted_at IS NULL AND ${MINE} ORDER BY date ASC`)),
    // Cardio has no change marker: on the phone's own copy all of it is its own.
    cardio: keep('cardio_log')(await dbQuery(`SELECT * FROM cardio_log${before ? '' : ' WHERE id < 0'} ORDER BY date ASC, id ASC`)),
    settings: await dbQuery(`SELECT * FROM user_settings`),
    // Excused days this phone changed (made, edited or removed), not one a
    // queued write is already sending. Before the copy is prepared a
    // removal can't be told apart from one meant for another server, so
    // only live days are counted then.
    // Counted before that, days Disconnect kept from this same account go
    // back in place (sync.js _adoptExcused), not up.
    excused: (await dbQuery(`SELECT * FROM excused_days WHERE COALESCE(sync_state, 'pending') = 'pending'${before ? ' AND deleted_at IS NULL' : ''}${before && back.excusedBack ? ' AND server_id IS NULL' : ''} ORDER BY date ASC`))
      .filter(r => !queuedExcused.has(r.date)),
  };
}

/** The key a row goes up under (the server makes it once): from what the
 *  row is (when it was made, its date and name), not from its id here,
 *  which changes when the copy changes hands. */
function _key(kind, r) {
  return `upload:${kind}:${md5(JSON.stringify([r.created_at || '', r.date || '', r.name ?? r.activity ?? '', r.session_seq ?? 0]))}`;
}

// Settings kept per exercise, by id (sync.js keeps the same list).
const _BY_EXERCISE = ['restPerExercise', 'exerciseLoadTypes', 'exerciseSetTypes', 'exerciseDistanceUnits', 'favoriteExercises'];
function _mapExerciseSetting(value, exId) {
  if (Array.isArray(value)) return value.map(v => exId(Number(v))).filter(v => v != null);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const to = Number.isFinite(Number(k)) ? exId(Number(k)) : null;
      if (to != null) out[String(to)] = v;
    }
    return out;
  }
  return value;
}

/** This phone's exercise id to the server's: a custom one through what the
 *  upload just made, a library one by its catalog entry (source and
 *  external id), else by name. Unknown is null (the entry keeps its name). */
async function _exerciseIdMapper(exMap) {
  const local = new Map((await dbQuery(`SELECT id, name, source, external_id FROM exercises`)).map(r => [r.id, r]));
  let server = [];
  // Straight from the server: through fetch this read is answered from
  // this phone's own copy (apiFetch local-first), which has local ids.
  try { server = await (await import('./sync.js')).serverGet('/api/exercises'); } catch { server = []; }
  if (!Array.isArray(server)) server = Array.isArray(server?.exercises) ? server.exercises : [];
  const byExt = new Map(), byName = new Map();
  for (const e of server) {
    if (e.external_id != null) byExt.set(`${e.source}|${e.external_id}`, e.id);
    const n = String(e.name || '').trim().toLowerCase();
    if (n && !byName.has(n)) byName.set(n, e.id);
  }
  return (id) => {
    if (id == null) return null;
    if (exMap.has(id)) return exMap.get(id);
    const row = local.get(Number(id));
    if (!row) return null;
    if (row.external_id != null && byExt.has(`${row.source}|${row.external_id}`)) return byExt.get(`${row.source}|${row.external_id}`);
    return byName.get(String(row.name || '').trim().toLowerCase()) ?? null;
  };
}

/** Every exercise and set of `mine` is in `theirs` (matched by uuid where
 *  there is one, else by position). */
function _sameWork(mine, theirs) {
  if (!Array.isArray(mine)) return true;
  if (!Array.isArray(theirs) || theirs.length < mine.length) return false;
  const byUuid = new Map(theirs.filter(e => e?.uuid).map(e => [e.uuid, e]));
  return mine.every((e, i) => {
    const t = (e?.uuid && byUuid.get(e.uuid)) || theirs[i];
    return t && (t.sets || []).length >= (e?.sets || []).length;
  });
}

function _mapExercises(list, exId) {
  if (!Array.isArray(list)) return list;
  return list.map(e => (e && typeof e === 'object' && 'exercise_id' in e ? { ...e, exercise_id: exId(e.exercise_id) } : e));
}
function _empty() {
  return { workouts: 0, bodyStats: 0, customExercises: 0, excusedDays: 0, settings: 0, total: 0 };
}

function _parseJson(s, fallback = null) {
  if (s == null) return fallback;
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch { return fallback; }
}

async function _post(path, body) {
  return _request('POST', path, body);
}
async function _put(path, body, headers = {}) {
  return _request('PUT', path, body, headers);
}
async function _request(method, path, body, headers = {}) {
  // Goes through the patched fetch in apiFetch.js — once nativeMode is
  // 'server' and a token is set, this rewrites to the server origin and
  // attaches Authorization: Bearer. We don't call apiFetch directly because
  // it's installed as a global window.fetch override.
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(method === 'DELETE' && body == null ? {} : { body: JSON.stringify(body || {}) }),
  });
  if (!res.ok) {
    let msg = `${method} ${path} → ${res.status}`;
    try { const j = await res.json(); if (j?.error) msg = j.error; } catch {}
    throw new Error(msg);
  }
  try { return await res.json(); } catch { return null; }
}
