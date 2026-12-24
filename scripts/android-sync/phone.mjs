// One phone, running the app's own sync code against a real LiftTrace
// server (android-sync.test.js starts it), through one scenario. Prints the
// scenario's findings as JSON on the last line.
//
//   LT_SERVER=http://127.0.0.1:<port> LT_TOKEN=<phone account> LT_TOKENS=<json>
//   node --import ./scripts/android-sync/register.mjs scripts/android-sync/phone.mjs <scenario>

const realFetch = globalThis.fetch;
globalThis.__realFetch = realFetch;
const server = process.env.LT_SERVER;
const tokens = JSON.parse(process.env.LT_TOKENS || '{}');

// The web side: plain requests as another device would make them.
async function web(who, method, path, body) {
  const r = await realFetch(server + path, {
    method, headers: { 'Content-Type': 'application/json', ...(tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t.slice(0, 120)}`);
  return t ? JSON.parse(t) : null;
}

// A browser-ish global scope for the app's modules.
globalThis.__offline = false;
// The WebView's own fetch reaches the server from the app's origin, under
// CORS (webview-fetch.mjs); CapacitorHttp (sync) goes around it, as on the phone.
const { webviewFetch } = await import('./webview-fetch.mjs');
const webview = webviewFetch(realFetch, () => globalThis.__webviewOrigin || 'https://app.lifttrace.local');
globalThis.fetch = (u, i) => (globalThis.__offline ? Promise.reject(new TypeError('Failed to fetch')) : (globalThis.__fetchHook?.(u, i) || webview(u, i)));
globalThis.window = globalThis;
globalThis.location = { origin: 'http://localhost', href: 'http://localhost/' };
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
globalThis.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
// The person said Connect Anyway to their server (src/lib/plain-http.js, from
// TraceApps/nutritrace#194): the test servers here are plain HTTP on this
// machine, whichever of its names a test uses.
const _plainHttpOk = (...urls) => {
  const out = [];
  for (const u of [...urls, ...(globalThis.__plainHttpOk || [])]) {
    try { const o = new URL(u).origin; out.push(o, o.replace('127.0.0.1', 'localhost'), o.replace('localhost', '127.0.0.1')); } catch { /* none */ }
  }
  return JSON.stringify(out);
};
const store = new Map();
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: k => (k === 'lt:plainHttpOk' ? _plainHttpOk(process.env.LT_SERVER) : store.get(k) ?? null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), key: () => null, length: 0 }, configurable: true });
Object.defineProperty(globalThis, 'navigator', { value: { language: 'en-US', languages: ['en-US'], userAgent: 'node', get onLine() { return !globalThis.__offline; } }, configurable: true });

const { getDb, dbQuery: q } = await import('../../src/lib/db-native.js');
await getDb();
(await import('../../src/lib/apiFetch.js')).installApiFetch();
const { LtApi: api } = await import('../../src/lib/api.js');
const sync = await import('../../src/lib/sync.js');
const offline = v => { globalThis.__offline = v; };
const later = ms => new Promise(r => setTimeout(r, ms));
const refused = [];
// Wait for a condition rather than a fixed time: a loaded machine is slow,
// not wrong.
async function until(check, what, ms = 60000) {
  const t0 = Date.now();
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for ' + what);
    await later(25);
  }
}
// The app's reachability probe gives up after 3 s; on a loaded machine
// that reads as offline. Try again until the sync actually runs.
const syncRaw = () => until(async () => {
  const res = await sync.fullSync(true, true);
  return res.reason === 'offline' ? null : res;
}, 'the server to answer the sync');
async function syncNow() {
  const r = await syncRaw();
  if (r.pull?.ok === false) throw new Error('sync failed ' + JSON.stringify(r));
  refused.push(...(r.refused || []));
  return r;
}
const names = rows => rows.map(r => r.name);
// The exercises a workout on the phone names, by their rows here (null: none).
const exerciseNames = async (workout) => {
  const w = (await q(`SELECT exercises FROM workout_log WHERE name = ?`, [workout]))[0];
  const out = [];
  for (const x of JSON.parse(w?.exercises || '[]')) out.push((await q(`SELECT name FROM exercises WHERE id = ?`, [x.exercise_id]))[0]?.name ?? null);
  return out;
};
// How many times a workout on the phone names an exercise that isn't there.
const danglingExercises = async () => (await q(`SELECT COUNT(*) AS n FROM workout_log w, json_each(w.exercises) e
  WHERE NOT EXISTS (SELECT 1 FROM exercises x WHERE x.id = json_extract(e.value, '$.exercise_id'))`))[0].n;
// The server's sessions of a date that use the exercise.
const sessionsUsing = async (date, id) => ((await web('phone', 'GET', `/api/workout/${date}/sessions`)).sessions || [])
  .filter(w => id != null && w.exercises.some(x => x.exercise_id === id)).map(w => w.name);
// An ntfy title as ntfy reads it: plain, or RFC 2047 (=?UTF-8?B?...?=).
function _decodeTitle(v) {
  if (v == null) return undefined;
  const m = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]*)\?=$/i.exec(v);
  return m ? Buffer.from(m[1], 'base64').toString('utf8') : Buffer.from(v, 'latin1').toString('utf8');
}
const me = () => localStorage.setItem('wl:userId', process.env.LT_PHONE_USER);

const scenarios = {
  // The trained-day rule's cases (scripts/fixtures/trained-day-cases.mjs,
  // issue #121) through the phone's own statistics, standalone: no server,
  // so api-native answers, on the same day the server test runs them.
  async trainedDayRule() {
    const { CASES, TODAY } = await import('../fixtures/trained-day-cases.mjs');
    const R = Date, OFF = Date.parse(`${TODAY}T12:00:00`) - R.now();
    globalThis.Date = class extends R { constructor(...a) { if (a.length === 0) super(R.now() + OFF); else super(...a); } static now() { return R.now() + OFF; } };
    process.env.LT_SERVER = '';
    for (const w of CASES.workouts) {
      await api.saveWorkout(w.date, { ...(w.second ? { new_session: true } : {}), name: w.why || 'W', exercises: w.exercises });
    }
    for (const c of CASES.cardio) await api.createCardio({ date: c.date, activity: 'Run', duration_min: 30 });
    const out = {};
    for (const on of [false, true]) {
      const s = await api.getStreaks(on);
      out[on ? 'cardioOn' : 'cardioOff'] = {
        streaks: { current: s.currentStreak, longest: s.longestStreak, days: s.totalWorkouts },
        sessions: s.totalSessions,
        byWeek: await api.getFrequency(CASES.from, TODAY, on),
        weekdays: await api.getWeekdayDistribution(CASES.from, TODAY, on),
      };
    }
    globalThis.Date = R;
    return out;
  },
  // A LiftTrace phone backup, whose workouts name their program: the workouts
  // and exercises come in whole, the programs don't.
  async liftTraceBackup() {
    process.env.LT_SERVER = '';
    const { importBackup } = await import('../../src/lib/local-backup.js');
    const sets = [{ uuid: 's1', reps: 5, weight: 100, completed: true }];
    await api.saveWorkout('2026-01-01', { name: 'Here Before', exercises: [] });
    await importBackup(JSON.stringify({ app: 'lifttrace', version: 2, tables: {
      programs: [{ id: 5, name: 'Block', goal: 'general', visibility: 'private', duration_weeks: 4 }],
      workout_templates: [{ id: 9, program_id: 5, name: 'Leg Day', exercises: '[]' }],
      program_assignments: [{ id: 1, program_id: 5, assigned_to: 1, active: 1 }],
      exercises: [{ id: 70, name: 'Belt Squat', source: 'custom', is_global: 0, created_by: 1 }],
      workout_log: [{ id: 3, user_id: 1, date: '2026-04-01', name: 'Leg Day', template_id: 9, program_id: 5, program_week: 2, completed: 1, sync_state: 'pending',
        exercises: JSON.stringify([{ uuid: 'e1', exercise_id: 70, exercise_name: 'Belt Squat', sets }]) }],
    } }));
    const w = (await api.getWorkout('2026-04-01')).workout;
    return {
      workouts: names(await q(`SELECT name FROM workout_log`)),
      workout: { name: w.name, completed: !!w.completed, exercise: w.exercises[0].exercise_id, sets: w.exercises[0].sets.map(s => [s.reps, s.weight, s.completed]) },
      exercise: (await api.getExercise(70))?.name,
      tables: names(await q(`SELECT name FROM sqlite_master WHERE name IN ('programs', 'workout_templates', 'program_assignments')`)),
    };
  },
  // The phone's zone goes up with its pull (issue #121).
  async zoneOnPull() {
    me();
    await syncNow();
    return { zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
  },
  // Excused days (issue #121), connected: an online save lands in the phone's
  // copy; offline, excusing, editing and removing show at once and go up
  // when the connection is back; changes and removals from the web arrive;
  // another account signing in sees none of it.
  async excusedConnected() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = { id: Number(process.env.LT_OTHER_USER) };
    const rows = async () => (await q(`SELECT date, reason, note, sync_state, deleted_at FROM excused_days ORDER BY date`))
      .map(r => `${r.date}:${r.reason}:${r.note ?? ''}:${r.sync_state}${r.deleted_at ? ':removed' : ''}`);
    const list = async () => (await api.listExcusedDays()).map(r => `${r.date}:${r.reason}:${r.note ?? ''}`);
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await web('phone', 'PUT', '/api/excused-days/2026-06-03', { reason: 'other', note: 'web' });
    await syncNow();
    const pulled = await rows();
    await api.saveExcusedDay('2026-06-01', { reason: 'injury', note: 'Knee' });
    await until(async () => (await q(`SELECT 1 FROM excused_days WHERE date = '2026-06-01'`)).length, 'the online save in the copy');
    const online = await rows();
    offline(true);
    await api.saveExcusedDay('2026-06-02', { reason: 'illness', note: null });
    await api.saveExcusedDay('2026-06-01', { reason: 'injury', note: 'Knee, worse' });
    await api.removeExcusedDay('2026-06-03');
    const offlineList = await list();
    const offlineRows = await rows();
    const queued = (await q(`SELECT payload FROM sync_queue ORDER BY id`)).map(r => JSON.parse(r.payload)).map(p => `${p.method} ${p.path}${p.editedAt ? ' at' : ''}`);
    const unsynced = await (await import('../../src/lib/db-native.js')).dbCountUnsynced();
    await web('phone', 'PUT', '/api/excused-days/2026-06-04', { reason: 'appointment' });
    offline(false);
    await syncNow(); await syncNow();
    const server = (await web('phone', 'GET', '/api/excused-days')).map(r => `${r.date}:${r.reason}:${r.note ?? ''}`);
    const phone = await rows();
    await web('phone', 'DELETE', '/api/excused-days/2026-06-04');
    await syncNow();
    const afterWebRemove = (await q(`SELECT date FROM excused_days ORDER BY date`)).map(r => r.date);
    // The coach signs in on this phone: none of the athlete's days.
    platform.setAuthToken(tokens.other);
    localStorage.setItem('wl:userId', String(coach.id));
    await la.prepareLocalAccount(coach, { confirm: async () => true });
    await syncNow();
    return {
      pulled, online, offlineList, offlineRows, queued, unsynced, server, phone, afterWebRemove,
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
      coachPhone: await rows(), coachList: await list(),
    };
  },

  // Excused days made standalone (no server), then an Upload: they go up as
  // they are, one each, and the phone's copy is the server's afterwards.
  async excusedStandalone() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const srv = process.env.LT_SERVER;
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    await api.saveExcusedDay('2026-07-01', { reason: 'illness', note: 'Flu' });
    await api.saveExcusedDay('2026-07-02', { reason: 'injury' });
    await api.saveExcusedDay('2026-07-02', { reason: 'appointment', note: 'Physio' });
    await api.saveExcusedDay('2026-07-03', { reason: 'other' });
    await api.removeExcusedDay('2026-07-03');
    const refused = await api.saveExcusedDay('2026-07-04', { reason: 'nap' }).then(() => 'saved', e => e.message);
    const local = (await api.listExcusedDays()).map(r => `${r.date}:${r.reason}:${r.note ?? ''}`);
    const gone = (await q(`SELECT COUNT(*) AS n FROM excused_days WHERE date = '2026-07-03'`))[0].n;
    await web('phone', 'PUT', '/api/excused-days/2026-07-05', { reason: 'other', note: 'server only' });
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.phone);
    me();
    const { countLocalData, uploadLocalToServer } = await import('../../src/lib/migrate.js');
    const counts = await countLocalData();
    const sum = await uploadLocalToServer();
    await la.claimForServer(srv, athlete.id, { clear: false });
    await syncNow(); await syncNow();
    return {
      refused, local, gone,
      counted: counts.excusedDays, uploaded: sum.success.excusedDays, errors: sum.errors.length,
      server: (await web('phone', 'GET', '/api/excused-days')).map(r => `${r.date}:${r.reason}:${r.note ?? ''}`),
      phone: (await q(`SELECT date, sync_state FROM excused_days ORDER BY date`)).map(r => `${r.date}:${r.sync_state}`),
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
    };
  },

  // Disconnect keeps the account's excused days as the phone's own; changed,
  // removed and added there, then connected back to the same account: the
  // changes and the removal go to the server's days, the new one goes up,
  // and a later edit made on the web stays.
  async excusedDisconnect() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const srv = process.env.LT_SERVER;
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    for (const [d, reason] of [['2026-08-10', 'injury'], ['2026-08-11', 'illness'], ['2026-08-12', 'other']]) {
      await web('phone', 'PUT', `/api/excused-days/${d}`, { reason });
    }
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    await la.settleQueuedChanges('disconnect', { ask: async () => true });
    await la.setLocalOwner();
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    const afterDisconnect = (await q(`SELECT date, sync_state FROM excused_days ORDER BY date`)).map(r => `${r.date}:${r.sync_state}`);
    await api.removeExcusedDay('2026-08-10');
    await api.saveExcusedDay('2026-08-11', { reason: 'illness', note: 'Still sick' });
    await api.saveExcusedDay('2026-08-13', { reason: 'appointment' });
    const standalone = (await api.listExcusedDays()).map(r => r.date);
    await later(1100);
    await web('phone', 'PUT', '/api/excused-days/2026-08-12', { reason: 'other', note: 'web, later' });
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.phone);
    me();
    const { countLocalData, uploadLocalToServer } = await import('../../src/lib/migrate.js');
    const counts = await countLocalData();
    const sum = await uploadLocalToServer();
    await la.claimForServer(srv, athlete.id, { clear: false });
    await syncNow(); await syncNow();
    return {
      afterDisconnect, standalone,
      counted: counts.excusedDays, uploaded: sum.success.excusedDays, errors: sum.errors.length,
      server: (await web('phone', 'GET', '/api/excused-days')).map(r => `${r.date}:${r.reason}:${r.note ?? ''}`),
      phone: (await q(`SELECT date, reason, note, sync_state FROM excused_days ORDER BY date`)).map(r => `${r.date}:${r.reason}:${r.note ?? ''}:${r.sync_state}`),
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
    };
  },

  // Trace through the server (set by environment variables) is never put
  // in the queue to be asked again on a later sync, and a server slow to
  // answer is said as that, not as offline (TraceApps/notetrace#23).
  async traceNotQueued() {
    const { requestDeadlineMs } = await import('../../src/lib/apiFetch.js');
    const { callAIProxy } = await import('../../src/lib/aiChat.js');
    const queued = async () => (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n;
    const before = await queued();
    const ask = () => callAIProxy({ messages: [{ role: 'user', content: 'Plan my week' }], systemPrompt: 'You are Trace.' }).then(() => 'answered', e => e.message);
    // The request's deadline runs out (a long reply on a slow server).
    globalThis.__fetchHook = (u) => (String(u).includes('/api/ai/') ? Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')) : null);
    const slow = await ask();
    // The connection is gone.
    globalThis.__fetchHook = (u) => (String(u).includes('/api/ai/') ? Promise.reject(new TypeError('Failed to fetch')) : null);
    const gone = await ask();
    const queuedMore = (await queued()) - before;
    // Trace's saved history still waits for a connection, as before.
    const history = await fetch(`${server}/api/ai/history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'user', content: 'Plan my week' }) });
    globalThis.__fetchHook = null;
    return {
      slow, gone, queuedMore, historyQueued: (await queued()) - before - queuedMore, historyStatus: history.status,
      deadlines: { trace: requestDeadlineMs('/api/ai/chat', true), history: requestDeadlineMs('/api/ai/history', false), save: requestDeadlineMs('/api/workouts', true), read: requestDeadlineMs('/api/workouts', false) },
    };
  },
  // Trace's workout saves say which details they changed in a header
  // (X-Changed-Fields). From the WebView (another origin than the server)
  // that header has to pass the server's CORS preflight, or the save fails
  // as if there were no connection and waits in the queue for a sync.
  async traceSave() {
    me();
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await web('phone', 'PUT', `/api/workout/${today}`, { name: 'Legs', exercises: [{ exercise_name: 'Squat', sets: [{ weight: 100, reps: 5, completed: true }] }] });
    await syncNow();
    // Finished on the watch since: the phone's copy still says not finished.
    const w0 = (await web('phone', 'GET', `/api/workout/${today}`)).workout;
    await web('phone', 'PUT', `/api/workout/${today}`, { ...w0, completed: 1 });
    const queued = async () => (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n;
    const { runTool } = await import('../../src/lib/aiTools.js');
    const out = {};
    // The app's origin now, and the one older Android builds have.
    for (const origin of ['https://app.lifttrace.local', 'https://localhost']) {
      globalThis.__webviewOrigin = origin;
      const before = await queued();
      const res = await runTool('log_set', { workout_id: w0.id, exercise_name: 'Squat', weight: origin.includes('app') ? 105 : 110, reps: 3 });
      const w = (await web('phone', 'GET', `/api/workout/${today}`)).workout;
      out[origin] = {
        set: res.set_id, queued: (await queued()) - before,
        serverSets: w.exercises[0].sets.map(s => s.weight), completed: w.completed,
      };
    }
    globalThis.__webviewOrigin = null;
    return out;
  },
  // The phone sends its own pushes (a finished workout, a PR) straight to the
  // push service, with the settings chosen in Settings; the server sends the
  // same notification for the web app (/api/notify) and the watch.
  async phonePush() {
    me();
    const { createServer: http } = await import('node:http');
    const got = [];
    const box = http((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => { got.push({ method: req.method, url: req.url, headers: req.headers, body }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
    });
    await new Promise(r => box.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${box.address().port}`;
    // Stands in for the push service; a real one is HTTPS (only your own
    // confirmed server may be plain HTTP from the phone).
    globalThis.__plainHttpOk = [base];
    const service = process.env.LT_PUSH;
    const st = await import('../../src/stores/settings.js');
    // As Settings, Notifications saves them, on the phone and the server.
    st.notifPushService.set(service);
    if (service === 'gotify') { st.gotifyUrl.set(base + '/gotify/'); st.gotifyToken.set('gtok'); }
    if (service === 'ntfy') { st.ntfyUrl.set(base); st.ntfyTopic.set('lifts'); st.ntfyToken.set('tk_ntfy'); }
    if (service === 'apprise') { st.appriseUrl.set(base + '/apprise'); st.appriseTag.set('gym'); }
    await st.flushSettingSaves();
    const { celebrateWorkoutComplete, notify } = await import('../../src/lib/notifications.js');
    const queued = async () => (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n;
    const before = await queued();
    // What reached the push service, waiting a moment longer for a second one.
    const arrived = async (what) => {
      await until(() => got.length >= 1 || null, what, 5000).catch(() => {});
      await later(300);
      return got.splice(0);
    };
    const TITLE = '💪 Workout Complete!', BODY = 'Great session. "Push Day" is done!';
    // Signed in to a server with accounts (stores/auth.js remembers it).
    localStorage.setItem('lt:userMgmt', '1');
    celebrateWorkoutComplete('Push Day');
    const signedIn = await arrived("the signed-in phone's push");
    // The server's, for the web app.
    await web('phone', 'POST', '/api/notify', { title: TITLE, body: BODY, priority: 5 });
    const web_ = await arrived("the web app's push");
    // The server can't be reached just then.
    globalThis.__fetchHook = (u) => (String(u).includes('/api/notify') ? Promise.reject(new TypeError('Failed to fetch')) : null);
    await notify(TITLE, BODY, 5);
    globalThis.__fetchHook = null;
    const unreachable = await arrived("the phone's push with the server out of reach");
    // A server without accounts keeps no settings: the phone sends it.
    localStorage.setItem('lt:userMgmt', '0');
    await notify(TITLE, BODY, 5);
    const noAccounts = await arrived("the phone's push on a server without accounts");
    box.close();
    const shape = r => r && {
      method: r.method, url: r.url, type: (r.headers['content-type'] || '').split(';')[0],
      auth: r.headers.authorization || null, title: _decodeTitle(r.headers.title) ?? null, priority: r.headers.priority ?? null, body: r.body,
    };
    return {
      signedIn: signedIn.map(shape), web: web_.map(shape), unreachable: unreachable.map(shape), noAccounts: noAccounts.map(shape),
      queued: (await queued()) - before, shown: (globalThis.__shown || []).map(n => n.title),
    };
  },
  // The watch finishes a workout (its save says so, and the server sends the
  // Workout Complete push), while the phone still shows its copy from before
  // and the person taps Finish there too: the phone's save is answered as
  // not the one that finished it, and the phone doesn't say it again. Then a
  // workout the phone finishes itself: said once, by the phone.
  async watchThenPhoneFinish() {
    me();
    const { createServer: http } = await import('node:http');
    const got = [];
    const box = http((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => { got.push({ title: _decodeTitle(req.headers.title) ?? null, body }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{}'); });
    });
    await new Promise(r => box.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${box.address().port}`;
    globalThis.__plainHttpOk = [base];
    const st = await import('../../src/stores/settings.js');
    st.notifPushService.set('ntfy'); st.ntfyUrl.set(base); st.ntfyTopic.set('lifts');
    await st.flushSettingSaves();
    localStorage.setItem('lt:userMgmt', '1');
    const { get } = await import('svelte/store');
    const wk = await import('../../src/stores/workout.js');
    const { celebrateWorkoutComplete } = await import('../../src/lib/notifications.js');
    const arrived = async () => { await until(() => got.length >= 1 || null, 'a push', 5000).catch(() => {}); await later(1500); return got.splice(0).map(p => String(p.title).replace(/^LiftTrace \S /u, '')); };
    const sets = (done) => [{ uuid: 's1', weight: 60, reps: 5, completed: done }, { uuid: 's2', weight: 60, reps: 5, completed: done }];
    // What the Diary's Finish does (Diary.svelte finishWorkout), on the copy it shows.
    const finishOnPhone = async (date) => {
      await wk.loadWorkout(date);
      const shown = get(wk.todayLog);
      const saved = await wk.saveWorkout(date, { ...shown, completed: 1 });
      const madeIt = wk.saveMadeTheFinish?.(saved);
      if (madeIt !== false) celebrateWorkoutComplete(shown.name);
      return { shownDone: !!shown.completed, madeIt: madeIt ?? null };
    };
    const day1 = '2026-10-20', day2 = '2026-10-21';
    await web('phone', 'PUT', `/api/workout/${day1}`, { name: 'Pull', exercises: [{ uuid: 'e1', exercise_id: 1, exercise_name: 'Row', sets: sets(false) }] });
    await syncNow();
    // The watch finishes it (WearStore.kt: finished_on, and the fields it changed).
    const r = await realFetch(`${process.env.LT_SERVER}/api/workout/${day1}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens.phone}`, 'X-Changed-Fields': 'completed' },
      body: JSON.stringify({ name: 'Pull', completed: 1, finished_on: 'watch', exercises: [{ uuid: 'e1', exercise_id: 1, exercise_name: 'Row', sets: sets(true) }] }),
    });
    const watchAnswer = await r.json();
    const watch = await arrived();
    const stale = await finishOnPhone(day1);
    const staleTitles = await arrived();
    // A workout only the phone finishes.
    await web('phone', 'PUT', `/api/workout/${day2}`, { name: 'Push', exercises: [{ uuid: 'e2', exercise_id: 1, exercise_name: 'Press', sets: sets(true) }] });
    await syncNow();
    const own = await finishOnPhone(day2);
    const ownTitles = await arrived();
    box.close();
    return { watchFinished: watchAnswer.finished ?? null, watch, stale, staleTitles, own, ownTitles };
  },
  // Settings deleted on the server (DELETE /api/settings) while the phone,
  // offline, changed one setting before it and another after it: once it
  // syncs, the setting changed before the reset is reset (on the server and
  // on screen), the one changed after it stays as set and reaches the
  // server, and one the phone never touched goes back to its default.
  async settingsReset() {
    me();
    // Window events, so the setting stores follow what a sync writes, as
    // they do on screen (wl:setting).
    const events = new EventTarget();
    globalThis.addEventListener = events.addEventListener.bind(events);
    globalThis.removeEventListener = events.removeEventListener.bind(events);
    globalThis.dispatchEvent = events.dispatchEvent.bind(events);
    const { get } = await import('svelte/store');
    const st = await import('../../src/stores/settings.js');
    for (const [key, value] of [['restDuration', 120], ['restAutoStart', false], ['weightUnit', 'kg']]) await web('phone', 'PUT', '/api/settings', { key, value });
    await syncNow();
    const shown = () => ({ restDuration: get(st.restDuration), restAutoStart: get(st.restAutoStart), weightUnit: get(st.weightUnit) });
    const before = shown();
    offline(true);
    st.restDuration.set(150);           // before the reset
    await st.flushSettingSaves();
    await later(1500);
    await web('phone', 'DELETE', '/api/settings');
    await later(1500);
    st.restAutoStart.set(false);         // after it (the value it had, chosen again)
    st.restAutoStart.set(true); st.restAutoStart.set(false);
    await st.flushSettingSaves();
    // Past the few seconds a change on screen is kept from a pull.
    await later(10500);
    offline(false);
    await syncNow(); await syncNow();
    const server = await web('phone', 'GET', '/api/settings');
    return { before, after: shown(), server: { restDuration: server.restDuration ?? null, restAutoStart: server.restAutoStart ?? null, weightUnit: server.weightUnit ?? null } };
  },
  // A setting deleted on the server (DELETE /api/settings) while the phone,
  // offline, had changed it: the phone pulls while that change is still
  // waiting to go up (the server answering 503 for it), so the pull leaves
  // the key alone. Once it goes up (and loses to the reset), the reset still
  // reaches the phone, which holds no workouts or exercises of its
  // own (so a full pull of it says no deletions).
  async settingsResetWhileQueued() {
    me();
    const events = new EventTarget();
    globalThis.addEventListener = events.addEventListener.bind(events);
    globalThis.removeEventListener = events.removeEventListener.bind(events);
    globalThis.dispatchEvent = events.dispatchEvent.bind(events);
    const { get } = await import('svelte/store');
    const st = await import('../../src/stores/settings.js');
    await web('phone', 'PUT', '/api/settings', { key: 'restDuration', value: 120 });
    await syncNow();
    const before = get(st.restDuration);
    offline(true);
    st.restDuration.set(150);
    await st.flushSettingSaves();
    await later(1500);
    await web('phone', 'DELETE', '/api/settings');
    await later(10500);
    offline(false);
    // The change can't go up yet: the pulls run with it still queued.
    globalThis.__httpHook = async (method, o) => (method === 'PUT' && /\/api\/settings(\?|$)/.test(o.url) ? { status: 503, data: { error: 'busy' } } : null);
    await syncNow(); await syncNow();
    const whileQueued = { shown: get(st.restDuration) };
    globalThis.__httpHook = null;
    for (let i = 0; i < 4; i++) await syncNow();
    const server = await web('phone', 'GET', '/api/settings');
    const queued = (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n;
    return { before, whileQueued, after: get(st.restDuration), server: server.restDuration ?? null, queued };
  },
  // settingsResetWhileQueued, with the phone back more than an hour after
  // the reset: the floor it keeps for the skipped reset is over an hour old
  // (moved back here, as the clocks can't be), so it's let go for a full
  // pull once the change has gone up. That full pull, of a phone holding no
  // workouts or exercises, must still say what was deleted.
  async settingsResetLongAgo() {
    me();
    const events = new EventTarget();
    globalThis.addEventListener = events.addEventListener.bind(events);
    globalThis.removeEventListener = events.removeEventListener.bind(events);
    globalThis.dispatchEvent = events.dispatchEvent.bind(events);
    const { get } = await import('svelte/store');
    const st = await import('../../src/stores/settings.js');
    const db = await import('../../src/lib/db-native.js');
    await web('phone', 'PUT', '/api/settings', { key: 'restDuration', value: 120 });
    await syncNow();
    offline(true);
    st.restDuration.set(150);
    await st.flushSettingSaves();
    await later(1500);
    await web('phone', 'DELETE', '/api/settings');
    await later(10500);
    offline(false);
    globalThis.__httpHook = async (method, o) => (method === 'PUT' && /\/api\/settings(\?|$)/.test(o.url) ? { status: 503, data: { error: 'busy' } } : null);
    await syncNow();
    const floor = await db.getSyncMeta('since_floor');
    await db.setSyncMeta('since_floor', new Date(Date.parse(String(floor).replace(' ', 'T') + 'Z') - 2 * 3600 * 1000).toISOString());
    globalThis.__httpHook = null;
    for (let i = 0; i < 4; i++) await syncNow();
    return { after: get(st.restDuration), server: (await web('phone', 'GET', '/api/settings')).restDuration ?? null };
  },

  // A body stats day removed on the server while the phone's change of it
  // waits to go up: the pull leaves the day, and asks for it again from the
  // delete's own time, not from 1970 (which meant a full pull).
  async bodyDeleteWhileQueued() {
    me();
    const db = await import('../../src/lib/db-native.js');
    const day = '2026-10-07';
    await web('phone', 'PUT', `/api/body-stats/${day}`, { stats: { weight: 80 } });
    await syncNow();
    offline(true);
    await fetch(`/api/body-stats/${day}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stats: { weight: 79 } }) });
    offline(false);
    await later(1500);
    // Removed outright (Clear All Data on the web), so the pull says it as
    // { id, deleted_at }, with no updated_at.
    await web('phone', 'DELETE', '/api/settings/clear-data');
    globalThis.__httpHook = async (method, o) => (method === 'PUT' && o.url.includes('/api/body-stats/') ? { status: 503, data: { error: 'busy' } } : null);
    await syncNow();
    const floor = await db.getSyncMeta('since_floor');
    globalThis.__httpHook = null;
    return { floor };
  },
  // A copy whose #76 schema rebuild failed is pulled again from the start
  // (sync.js): it holds settings, so that pull must say what was deleted.
  async v76RepullDeletes() {
    me();
    const events = new EventTarget();
    globalThis.addEventListener = events.addEventListener.bind(events);
    globalThis.removeEventListener = events.removeEventListener.bind(events);
    globalThis.dispatchEvent = events.dispatchEvent.bind(events);
    const { get } = await import('svelte/store');
    const st = await import('../../src/stores/settings.js');
    const db = await import('../../src/lib/db-native.js');
    await web('phone', 'PUT', '/api/settings', { key: 'restDuration', value: 120 });
    await syncNow();
    const before = get(st.restDuration);
    await web('phone', 'DELETE', '/api/settings');
    await db.setSyncMeta('schema_migration_v76_failed', '1');
    await syncNow();
    return { before, after: get(st.restDuration) };
  },
  // Rows made offline (two exercises, and a workout using both) while another
  // account takes the server ids the phone would use.
  async offlineIds() {
    // What stores/auth.js keeps for the signed-in account (not account 1).
    me();
    await syncNow();
    offline(true);
    const ex = await api.createExercise({ name: 'Phone Curl' });
    const press = await api.createExercise({ name: 'Phone Press' });
    const madeBy = ex.created_by;
    const w0 = (await api.saveWorkout('2026-10-05', { name: 'Phone Session', exercises: [
      { exercise_id: ex.id, name: 'Phone Curl', sets: [{ reps: 5, weight: 50 }] },
      { exercise_id: press.id, name: 'Phone Press', sets: [{ reps: 5, weight: 40 }] },
    ] })).workout;
    for (let i = 0; i < 4; i++) {
      await web('other', 'POST', '/api/exercises', { name: 'Other Ex ' + i });
      await web('other', 'PUT', `/api/workout/2026-10-0${i + 1}`, { name: 'Other Session ' + i, exercises: [] });
    }
    const deviceIds = [ex.id, press.id, w0.id];
    offline(false);
    await syncNow();
    const w = (await web('phone', 'GET', '/api/workout/2026-10-05')).workout;
    const exs = await web('phone', 'GET', '/api/exercises');
    const serverEx = exs.find(e => e.name === 'Phone Curl');
    const pulled = (await q(`SELECT created_by FROM exercises WHERE name = 'Phone Curl'`))[0];
    return {
      deviceIds, madeBy, pulledMadeBy: pulled?.created_by ?? null, serverMadeBy: serverEx?.created_by ?? null,
      serverExercises: exs.filter(e => e.name.startsWith('Phone')).map(e => e.name).sort(),
      workout: w && { name: w.name, exercises: w.exercises.map(x => exs.find(e => e.id === x.exercise_id)?.name ?? null) },
      phoneExercises: names(await q(`SELECT name FROM exercises WHERE name LIKE 'Phone%' ORDER BY name`)),
      phoneDeviceRows: (await q(`SELECT (SELECT COUNT(*) FROM exercises WHERE id < 0) + (SELECT COUNT(*) FROM workout_log WHERE id < 0) AS n`))[0].n,
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
      staleIdOpens: (await api.getExercise(ex.id))?.name ?? null,
      refused,
    };
  },

  // An exercise made offline must not take the id of one the web makes meanwhile.
  async collide() {
    await web('phone', 'POST', '/api/exercises', { name: 'Web Lift' });
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Phone Lift' });
    await web('phone', 'POST', '/api/exercises', { name: 'Web Lift 2' });
    offline(false);
    await syncNow();
    return { phone: names(await api.getExercises()).filter(n => /^(Web|Phone) /.test(n)).sort() };
  },

  // A sync with nothing new says so, and a page reading right after it
  // (local-first reads start a sync of their own) doesn't start another;
  // a change on the web is a change.
  async idleQuiet() {
    me();
    await web('phone', 'POST', '/api/exercises', { name: 'Quiet Lift' });
    // The cursor is to the second: rows from the second of the last pull
    // come again, so the quiet sync is a moment after.
    await syncNow(); await later(1200); await syncNow(); await later(1200);
    const events = [];
    globalThis.dispatchEvent = e => { if (e?.type === 'lt:sync-complete') events.push(e.detail); return true; };
    const pulls = [];
    globalThis.__fetchHook = u => { if (String(u).includes('/api/sync/pull')) pulls.push(1); return null; };
    await syncNow();
    const quiet = events.at(-1)?.changed;
    const before = pulls.length;
    await api.getExercises(); await later(500);
    const kicked = pulls.length - before;
    await web('phone', 'POST', '/api/exercises', { name: 'Another Lift' });
    await syncNow();
    globalThis.__fetchHook = null;
    return { quiet, kicked, changed: events.at(-1)?.changed };
  },

  // Every pull says which kinds of rows it changed on the phone
  // (lib/sync-refresh.js), so an open page reads again only what it shows: a
  // change on the web is its own kind, a delete is a change, and a pull that
  // brought nothing has none.
  async syncKinds() {
    me();
    const today = new Date().toISOString().slice(0, 10);
    const ex = await web('phone', 'POST', '/api/exercises', { name: 'Kinds Ex' });
    await web('phone', 'PUT', `/api/workout/${today}`, { name: 'Kinds Day', exercises: [{ exercise_name: 'Kinds Ex', sets: [{ weight: 50, reps: 5, completed: true }] }] });
    await syncNow(); await later(1200); await syncNow(); await later(1200);
    const events = [];
    globalThis.dispatchEvent = e => { if (e?.type === 'lt:sync-complete') events.push(e.detail); return true; };
    // What the pages are told by the sync that brings a change from the web.
    const told = async () => {
      events.length = 0;
      await syncNow();
      const last = events.at(-1);
      const kinds = last ? [...last.kinds].sort() : null;
      await later(1200);
      return kinds;
    };
    const out = {};
    out.idle = await told();
    await web('phone', 'PUT', `/api/exercises/${ex.id}`, { name: 'Kinds Ex renamed' });
    out.exercise = await told();
    await web('phone', 'PUT', `/api/workout/${today}`, { name: 'Kinds Day', exercises: [{ exercise_name: 'Kinds Ex', sets: [{ weight: 55, reps: 5, completed: true }] }] });
    out.workout = await told();
    await web('phone', 'PUT', `/api/body-stats/${today}`, { stats: { weight: 80 } });
    out.bodyStats = await told();
    await web('phone', 'DELETE', `/api/exercises/${ex.id}`);
    out.exerciseDeleted = await told();
    out.idleAgain = await told();
    out.idleAgain2 = await told();
    out.idleAgain3 = await told();
    globalThis.dispatchEvent = () => true;
    return out;
  },

  // An offline edit, then a later edit on the web.
  async editThenWeb() {
    const D = '2026-10-05';
    const ex = await web('phone', 'POST', '/api/exercises', { name: 'Web Ex' });
    const w = (await web('phone', 'PUT', `/api/workout/${D}`, { name: 'Web Session', exercises: [] })).workout;
    await syncNow();
    offline(true);
    await api.updateExercise(ex.id, { name: 'Ex renamed offline' });
    await api.saveWorkout(D, { id: w.id, name: 'Renamed offline', exercises: [] });
    offline(false);
    await syncNow();
    await web('phone', 'PUT', `/api/exercises/${ex.id}`, { name: 'Ex renamed on the web' });
    await web('phone', 'PUT', `/api/workout/${D}`, { id: w.id, name: 'Renamed on the web', exercises: [] });
    await syncNow();
    return { exercise: (await api.getExercise(ex.id))?.name, workout: names(await q(`SELECT name FROM workout_log WHERE id = ?`, [w.id])) };
  },

  // Deletes on the web leave the phone.
  async deletes() {
    await web('phone', 'POST', '/api/exercises', { name: 'Keep Ex' });
    const ex = await web('phone', 'POST', '/api/exercises', { name: 'Gone Ex' });
    await web('phone', 'PUT', '/api/workout/2026-10-01', { name: 'Keep Session', exercises: [] });
    const w = (await web('phone', 'PUT', '/api/workout/2026-10-02', { name: 'Gone Session', exercises: [] })).workout;
    await web('phone', 'POST', '/api/ai/history', { role: 'user', content: 'hello' });
    await web('phone', 'PUT', '/api/settings', { key: 'weightUnit', value: 'lb' });
    await web('other', 'POST', '/api/exercises', { name: 'Other Private' });
    await syncNow();
    const read = async () => ({
      exercises: names(await q(`SELECT name FROM exercises WHERE created_by IS NOT NULL ORDER BY name`)),
      workouts: names(await q(`SELECT name FROM workout_log WHERE deleted_at IS NULL ORDER BY name`)),
      chat: (await q(`SELECT COUNT(*) AS n FROM ai_chat_history`))[0].n,
      weightUnit: (await q(`SELECT value FROM user_settings WHERE key = 'weightUnit'`))[0]?.value ?? null,
    });
    const before = await read();
    await web('phone', 'DELETE', `/api/exercises/${ex.id}`);
    await web('phone', 'DELETE', `/api/workout/2026-10-02?id=${w.id}`);
    await web('phone', 'DELETE', '/api/ai/history');
    await web('phone', 'DELETE', '/api/settings');
    await syncNow();
    return { before, after: await read() };
  },

  // Queued writes the server refuses.
  async refused() {
    const mine = await web('phone', 'POST', '/api/exercises', { name: 'My Curl' });
    await syncNow();
    offline(true);
    await api.createExercise({ name: '' });
    await api.updateExercise(mine.id, { name: 'Renamed offline' });
    await web('phone', 'DELETE', `/api/exercises/${mine.id}`);
    offline(false);
    const r = await syncNow();
    await syncNow();
    // Every refusal the app reports (syncState, what its toast reads), from
    // whichever sync sent it: a sync the app starts on its own after a write
    // is queued may send them before this scenario's does.
    const { get } = await import('svelte/store');
    const reported = [...new Set((get(sync.syncState).refused || []).map(x => x.what))].sort();
    return {
      ok: r.ok && !reported.length,
      refused: reported,
      exercises: names(await q(`SELECT name FROM exercises WHERE created_by IS NOT NULL ORDER BY name`)),
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
    };
  },

  // A second sync while the first is still sending.
  async overlap() {
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Phone Row' });
    offline(false);
    const timeline = [];
    let writing = 0;
    globalThis.__slowWrites = async () => { writing++; timeline.push('write'); await later(800); writing--; };
    const { CapacitorHttp } = await import('@capacitor/core');
    const get = CapacitorHttp.get;
    CapacitorHttp.get = o => { if (o.url.includes('/api/sync/pull')) timeline.push(`pull (writes in flight: ${writing})`); return get(o); };
    const first = syncRaw();
    await until(() => writing > 0, 'the first sync to be sending');
    await syncRaw();
    const rows = (await q(`SELECT name, id > 0 AS server FROM exercises WHERE name = 'Phone Row'`)).map(r => `${r.name} ${r.server ? 'server' : 'own'}`);
    await first;
    globalThis.__slowWrites = null;
    return { timeline, afterSecond: rows, listed: names(await api.getExercises()).filter(n => n === 'Phone Row') };
  },

  // A server without user accounts: Delete all custom exercises on the web,
  // and queued offline on the phone with more writes behind it.
  async singleUser() {
    await web('other', 'POST', '/api/exercises', { name: 'Web Custom A' });
    const webDelete = await web('other', 'DELETE', '/api/exercises/custom/all');
    await web('other', 'POST', '/api/exercises', { name: 'Phone Custom B' });
    const { currentUser } = await import('../../src/stores/auth.js');
    currentUser.set({ id: 1, username: 'local' });
    await syncNow();
    offline(true);
    await api.deleteAllCustomExercises();
    await api.saveWorkout('2026-10-06', { name: 'Queued after delete-all', exercises: [] });
    await api.createExercise({ name: 'Phone Custom C' });
    offline(false);
    await syncNow();
    let user; currentUser.subscribe(v => { user = v; })();
    const custom = await web('other', 'GET', '/api/exercises');
    return {
      web: webDelete, refused, stillSignedIn: !!user,
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
      serverCustom: custom.filter(e => !e.is_global).map(e => e.name),
      serverWorkout: [(await web('other', 'GET', '/api/workout/2026-10-06')).workout?.name].filter(Boolean),
      phoneCustom: names(await q(`SELECT name FROM exercises WHERE is_global = 0 AND deleted_at IS NULL ORDER BY name`)),
    };
  },

  // An earlier version queued a new workout under its own (positive) id,
  // which the server then also gives it; an edit queued behind it names it.
  async legacySameId() {
    me();
    await web('phone', 'PUT', '/api/workout/2026-10-01', { name: 'Server Day A', exercises: [] });
    await syncNow();
    const dayA = (await web('phone', 'GET', '/api/workout/2026-10-01')).workout.id;
    const next = dayA + 1;   // the server's next workout id
    const q1 = await sync.enqueueWrite('PUT', '/api/workout/2026-10-05', { name: 'Offline', exercises: [{ uuid: 'a1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }] }] });
    await sync.noteQueuedLocalId(q1, next);
    await sync.enqueueWrite('PUT', '/api/workout/2026-10-05', { id: next, name: 'Offline edited', exercises: [{ uuid: 'a1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }, { uuid: 's2', reps: 6 }] }] });
    // And one whose device id is a row pulled since (Day A's).
    const q2 = await sync.enqueueWrite('PUT', '/api/workout/2026-10-06', { name: 'Other offline', exercises: [] });
    await sync.noteQueuedLocalId(q2, dayA);
    await sync.enqueueWrite('PUT', '/api/workout/2026-10-06', { id: dayA, name: 'Other offline edited', exercises: [] });
    await syncNow();
    const w5 = (await web('phone', 'GET', '/api/workout/2026-10-05')).workout;
    return {
      server05: { name: w5?.name, sets: w5?.exercises?.[0]?.sets?.length },
      server06: (await web('phone', 'GET', '/api/workout/2026-10-06')).workout?.name,
      phoneDayA: (await q(`SELECT name FROM workout_log WHERE date = '2026-10-01'`)).map(r => r.name),
      refused,
    };
  },

  // Rows only this phone has: made standalone before connecting, and one
  // whose upload failed. Upload leaves one of each, not two.
  async localOnly() {
    me();
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    const a = await api.createExercise({ name: 'Standalone Curl' });
    const b = await api.createExercise({ name: 'Fails To Upload' });
    await api.saveWorkout('2026-10-01', { name: 'Standalone Workout', exercises: [a, b].map(e => ({ exercise_id: e.id, name: e.name, sets: [{ reps: 5, weight: 20 }] })) });
    process.env.LT_SERVER = srv;
    globalThis.__fetchHook = (u, i) => (String(u).endsWith('/api/exercises') && i?.method === 'POST' && String(i.body).includes('Fails To Upload'))
      ? Promise.resolve(new Response(JSON.stringify({ error: 'boom' }), { status: 500 })) : null;
    const { uploadLocalToServer } = await import('../../src/lib/migrate.js');
    await uploadLocalToServer();
    globalThis.__fetchHook = null;
    await syncNow(); await syncNow();
    return {
      exercises: names(await q(`SELECT name FROM exercises WHERE name IN ('Standalone Curl', 'Fails To Upload') ORDER BY name`)),
      workoutExercises: await exerciseNames('Standalone Workout'),
    };
  },

  // Back online before the sync: a logged workout using an exercise made
  // offline.
  async beforeFlush() {
    me();
    await syncNow();
    offline(true);
    const ex = await api.createExercise({ name: 'Phone Curl' });
    offline(false);
    await api.saveWorkout('2026-10-05', { name: 'S', exercises: [{ uuid: 'e1', exercise_id: ex.id, name: 'Phone Curl', sets: [] }] });
    await syncNow(); await syncNow();
    const exs = await web('phone', 'GET', '/api/exercises');
    return {
      workoutExercise: (await web('phone', 'GET', '/api/workout/2026-10-05')).workout?.exercises?.[0]?.exercise_id === exs.find(e => e.name === 'Phone Curl')?.id,
      refused,
    };
  },

  // A workout logged on the phone before it had seen the day's workouts (its
  // first sync still running, another device logging the same day meanwhile)
  // goes up as a workout of its own, not into the day's first one, which took
  // its name. On a day with none, it is the day's only workout, even when its
  // answer is lost and it goes again.
  async firstSyncDay() {
    me();
    await syncNow();
    const D = '2026-10-06', E = '2026-10-07';
    await web('phone', 'PUT', `/api/workout/${D}`, { name: 'Morning Mobility', notes: 'stretch', exercises: [{ uuid: 'm1', exercise_name: 'Hip Opener', sets: [{ uuid: 'ms1', reps: 10, weight: 0 }] }] });
    offline(true);
    const made = await api.saveWorkout(D, { name: 'Phone Push', exercises: [{ uuid: 'p1', exercise_name: 'Bench', sets: [{ uuid: 'ps1', reps: 8, weight: 60 }] }] });
    await api.saveWorkout(E, { name: 'Phone Legs', exercises: [{ uuid: 'l1', exercise_name: 'Squat', sets: [{ uuid: 'ls1', reps: 5, weight: 100 }] }] });
    offline(false);
    let drop = 1;
    globalThis.__httpHook = async (method, o) => {
      if (drop > 0 && method === 'PUT' && o.url.endsWith(`/api/workout/${E}`)) {
        drop--;
        await realFetch(o.url, { method, headers: o.headers, body: JSON.stringify(o.data) });
        throw new TypeError('Failed to fetch');
      }
      return null;
    };
    await syncRaw();
    globalThis.__httpHook = null;
    await syncNow(); await syncNow();
    const day = async (d) => (await web('phone', 'GET', `/api/workout/${d}/sessions`)).sessions
      .map(w => ({ name: w.name, notes: w.notes, ex: w.exercises.map(e => e.exercise_name) }));
    return {
      madeHere: made?.workout?.id < 0,
      server: await day(D),
      emptyDay: await day(E),
      phone: names(await q(`SELECT name FROM workout_log WHERE date = ? AND deleted_at IS NULL ORDER BY session_seq, id`, [D])),
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
      refused,
    };
  },

  // A create reaches the server but its answer is lost: sent again, one row.
  async lostAnswer() {
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Phone Curl' });
    await api.createCardio({ date: '2026-10-05', activity: 'Phone Row', duration_min: 20 });
    offline(false);
    let drop = 2;
    globalThis.__httpHook = async (method, o) => {
      if (drop > 0 && method === 'POST' && /\/api\/(exercises|cardio)$/.test(o.url)) {
        drop--;
        await realFetch(o.url, { method, headers: o.headers, body: JSON.stringify(o.data) });
        throw new TypeError('Failed to fetch');
      }
      return null;
    };
    await syncRaw();
    globalThis.__httpHook = null;
    await syncNow();
    return {
      serverExercises: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Phone Curl').length,
      serverCardio: (await web('phone', 'GET', '/api/cardio')).filter(c => c.activity === 'Phone Row').length,
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
    };
  },

  // Settings kept per exercise, and cardio edited offline, follow the
  // offline-made row to its server id.
  async followIds() {
    me();
    await web('phone', 'POST', '/api/cardio', { date: '2026-10-01', activity: 'Web Run', duration_min: 30 });
    await syncNow();
    const st = await import('../../src/stores/settings.js');
    offline(true);
    const ex = await api.createExercise({ name: 'Phone Press' });
    st.restPerExercise.set({ [ex.id]: 150 });
    st.favoriteExercises.set([ex.id]);
    const c = await api.createCardio({ date: '2026-10-05', activity: 'Phone Row', duration_min: 20 });
    await api.updateCardio(c.id, { date: '2026-10-05', activity: 'Phone Row', duration_min: 25 });
    await until(async () => (await q(`SELECT COUNT(*) AS n FROM sync_queue WHERE table_name = '/api/settings'`))[0].n >= 2, 'the settings saves to queue');
    offline(false);
    await syncNow();
    const serverEx = (await web('phone', 'GET', '/api/exercises')).find(e => e.name === 'Phone Press')?.id;
    // The move to the server id is saved again through the debounced save.
    const settings = await until(async () => {
      await syncNow();
      const s2 = await web('phone', 'GET', '/api/settings');
      return s2.restPerExercise && s2.restPerExercise[serverEx] != null && Array.isArray(s2.favoriteExercises) && s2.favoriteExercises.includes(serverEx) ? s2 : null;
    }, 'the moved settings to reach the server');
    return {
      rest: settings.restPerExercise, fav: settings.favoriteExercises, serverEx,
      cardio: (await web('phone', 'GET', '/api/cardio')).map(r => `${r.activity} ${r.duration_min}`).sort(),
    };
  },

  // Rows a pull skips for a queued write are asked for again.
  async skippedRows() {
    const x = await web('phone', 'POST', '/api/exercises', { name: 'Lift X', category: 'legs' });
    await syncNow();
    offline(true);
    await api.updateExercise(x.id, { name: 'Lift X renamed' });
    offline(false);
    globalThis.__httpHook = async (method, o) => (method === 'PUT' && o.url.includes('/api/exercises/')) ? { status: 503, data: { error: 'busy' } } : null;
    await web('phone', 'PUT', `/api/exercises/${x.id}`, { name: 'Lift X', category: 'back' });
    await web('phone', 'POST', '/api/exercises', { name: 'Lift Z' });
    await later(2100);   // the next pull's watermark lands past both
    await syncNow();
    const read = async () => (await q(`SELECT name, category FROM exercises WHERE name LIKE 'Lift %' ORDER BY name`)).map(r => `${r.name} ${r.category ?? '-'}`);
    const whileWaiting = await read();
    globalThis.__httpHook = null;
    await later(1100);
    await syncNow(); await syncNow();
    return { whileWaiting, after: await read() };
  },

  // A sync that shares a waiting round gets the same answer; deleting what
  // the web already deleted is quiet.
  async rounds() {
    const p = await web('phone', 'POST', '/api/exercises', { name: 'Doomed' });
    const r = await web('phone', 'POST', '/api/exercises', { name: 'Renamed Gone' });
    await syncNow();
    offline(true);
    await api.deleteExercise(p.id);
    await api.updateExercise(r.id, { name: 'Renamed offline' });
    offline(false);
    await web('phone', 'DELETE', `/api/exercises/${p.id}`);
    await web('phone', 'DELETE', `/api/exercises/${r.id}`);
    globalThis.__httpHook = async (method) => { if (method !== 'GET') await later(300); return null; };
    const first = syncRaw();
    await until(async () => (await sync.getSyncStatus()).flushing, 'the first sync to be sending');
    const second = sync.runSync();
    // The server just answered, so this one doesn't probe again: it joins
    // the round the second is waiting in.
    const third = sync.fullSync(true);
    const [a, , c] = await Promise.all([first, second, third]);
    globalThis.__httpHook = null;
    return { first: { ok: a.ok, refused: a.refused.map(x => x.what) }, third: { hasOk: 'ok' in c, hasRefused: Array.isArray(c.refused) } };
  },

  // Replace with server deletes this phone's data.
  async download() {
    process.env.LT_SERVER = '';
    await api.createExercise({ name: 'Standalone Lift' });
    await api.saveWorkout('2026-10-01', { name: 'Standalone Workout', exercises: [] });
    const count = async () => (await q(`SELECT (SELECT COUNT(*) FROM exercises WHERE is_global = 0) + (SELECT COUNT(*) FROM workout_log) AS n`))[0].n;
    const before = await count();
    const dbn = await import('../../src/lib/db-native.js');
    await dbn.destroyLocalDb();
    await dbn.getDb();
    return { before, after: await count() };
  },

  // Body stats only this phone has: on a date the server also has (merged),
  // and under an id the server uses for another date (kept).
  async bodyStats() {
    me();
    await web('phone', 'PUT', '/api/body-stats/2026-09-01', { stats: { weight: 80 } });
    await web('phone', 'PUT', '/api/body-stats/2026-10-01', { stats: { weight: 79 } });
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    await api.saveBodyStats('2026-10-01', { stats: { weight: 77, waist: 81 } });
    await api.saveBodyStats('2026-10-02', { stats: { arms: 35 } });
    process.env.LT_SERVER = srv;
    await syncNow(); await syncNow();
    const stats = async (d) => { const r = (await q(`SELECT stats FROM body_stats_log WHERE date = ?`, [d]))[0]; return r ? JSON.parse(r.stats) : null; };
    return {
      phone01: await stats('2026-10-01'), phone02: await stats('2026-10-02'), phone0901: await stats('2026-09-01'),
      server01: (await web('phone', 'GET', '/api/body-stats/2026-10-01')).stats?.stats ?? null,
    };
  },

  // Saved online from the Body Stats sheet (a PUT that reaches the server),
  // then read at once the way the Diary's side rail reads it (local first):
  // the day as saved, not as the last pull left it.
  async bodyStatsSavedOnline() {
    me();
    const day = '2026-10-05';
    await web('phone', 'PUT', `/api/body-stats/${day}`, { stats: { weight: 80, waist: 90 } });
    await syncNow();
    const read = async () => {
      const r = await fetch(`/api/body-stats/${day}`, { credentials: 'include' });
      const d = await r.json();
      return d?.stats?.stats ?? null;
    };
    const before = await read();
    const r = await fetch(`/api/body-stats/${day}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stats: { weight: 80, waist: 85 } }) });
    const saved = r.ok;
    const after = await read();
    const queued = (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n;
    return { before, saved, after, queued };
  },

  // A day's body stats edited on the phone offline while a third-party client
  // deleted the day on the server (POST /api/sync/push with deleted_at): an
  // edit made before the delete is answered as gone (410) and the phone drops
  // the day; one made after it brings the day back, with only what it measured.
  async bodyStatsDeletedElsewhere() {
    me();
    const stats = async (d) => { const r = (await q(`SELECT stats FROM body_stats_log WHERE date = ? AND deleted_at IS NULL`, [d]))[0]; return r ? JSON.parse(r.stats) : null; };
    const deleteOnServer = async (d) => {
      const at = new Date().toISOString();
      await web('phone', 'POST', '/api/sync/push', { body_stats_log: [{ client_id: 1, date: d, deleted_at: at, updated_at: at }] });
    };
    const serverRow = async (d) => {
      const pull = await web('phone', 'GET', '/api/sync/pull?since=1970-01-01T00:00:00.000Z');
      const row = pull.body_stats_log.find(b => b.date === d);
      return row ? { deleted: !!row.deleted_at, stats: typeof row.stats === 'string' ? JSON.parse(row.stats) : row.stats } : null;
    };
    const older = '2026-10-01', newer = '2026-10-02';
    for (const d of [older, newer]) await web('phone', 'PUT', `/api/body-stats/${d}`, { stats: { weight: 80, waist: 90 } });
    await syncNow();
    const held = { older: await stats(older), newer: await stats(newer) };
    // The phone edits the first day offline; the day is deleted after that.
    await later(1100);
    offline(true);
    await api.saveBodyStats(older, { stats: { weight: 79 } });
    offline(false);
    await later(1100);
    await deleteOnServer(older);
    // The second day is deleted first, the phone edits it after, offline.
    await deleteOnServer(newer);
    await later(1100);
    offline(true);
    await api.saveBodyStats(newer, { stats: { weight: 78 } });
    offline(false);
    await syncNow(); await syncNow();
    return {
      held,
      older: { phone: await stats(older), server: await serverRow(older), get: (await web('phone', 'GET', `/api/body-stats/${older}`)).stats },
      newer: { phone: await stats(newer), server: await serverRow(newer), get: (await web('phone', 'GET', `/api/body-stats/${newer}`)).stats?.stats ?? null },
      refused,
    };
  },

  // Workouts edited on the phone offline while a third-party client deleted
  // them on the server (POST /api/sync/push with deleted_at): an edit made
  // before the delete is answered as gone (410) and the phone drops the row;
  // one made after it brings the row back.
  async rowsDeletedElsewhere() {
    me();
    const mk = async (name, date) => (await web('phone', 'PUT', `/api/workout/${date}`, { name, exercises: [] })).workout;
    const deleteOnServer = async (w) => {
      const at = new Date().toISOString();
      await web('phone', 'POST', '/api/sync/push', { workout_log: [{ client_id: 1, server_id: w.id, date: w.date, deleted_at: at, updated_at: at }] });
    };
    const serverRow = async (w) => {
      const pull = await web('phone', 'GET', '/api/sync/pull?since=1970-01-01T00:00:00.000Z');
      const row = pull.workout_log.find(r => r.id === w.id);
      return row ? { deleted: !!row.deleted_at, name: row.name } : null;
    };
    const phone = async (w) => (await q(`SELECT name FROM workout_log WHERE id = ? AND deleted_at IS NULL`, [w.id]))[0]?.name ?? null;
    const older = await mk('Older', '2026-10-01'), newer = await mk('Newer', '2026-10-02');
    await syncNow();
    const held = [await phone(older), await phone(newer)];
    // Edited on the phone offline first; deleted after that.
    await later(1100);
    offline(true);
    await api.saveWorkout(older.date, { id: older.id, name: 'Older edited', exercises: [] });
    offline(false);
    await later(1100);
    await deleteOnServer(older);
    // Deleted first, edited on the phone after, offline.
    await deleteOnServer(newer);
    await later(1100);
    offline(true);
    await api.saveWorkout(newer.date, { id: newer.id, name: 'Newer edited', exercises: [] });
    offline(false);
    await syncNow(); await syncNow();
    return {
      held,
      older: { phone: await phone(older), server: await serverRow(older) },
      newer: { phone: await phone(newer), server: await serverRow(newer) },
      refused,
    };
  },

  // Rows only this phone has, moved out of the way of the server's rows with
  // the same ids, then written to: created on the server first, never lost.
  async movedRows() {
    me();
    await web('phone', 'PUT', '/api/workout/2026-09-01', { name: 'Server Row', exercises: [] });
    await web('phone', 'POST', '/api/exercises', { name: 'Web Lift' });
    await later(1100);   // made on the phone later than the server's rows
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    await api.saveWorkout('2026-10-01', { name: 'Local Only', notes: 'precious', exercises: [{ uuid: 'x1', name: 'Curl', sets: [{ uuid: 'y1', reps: 10 }] }] });
    await api.saveWorkout('2026-10-03', { name: 'Local Untouched', exercises: [] });
    for (let i = 0; i < 3; i++) await api.createExercise({ name: 'Filler ' + i });
    await api.createExercise({ name: 'Local Lift' });
    process.env.LT_SERVER = srv;
    await syncNow();
    const moved = (await q(`SELECT id FROM workout_log WHERE name = 'Local Only'`))[0];
    const movedLift = (await q(`SELECT id FROM exercises WHERE name = 'Local Lift'`))[0];
    // Written to after reconnecting, and an offline session on the date of
    // another row only this phone has.
    await api.saveWorkout('2026-10-01', { id: moved.id, name: 'Local Only edited', notes: 'precious', exercises: [{ uuid: 'x1', name: 'Curl', sets: [{ uuid: 'y1', reps: 12 }] }] });
    await api.updateExercise(movedLift.id, { name: 'Local Lift edited' });
    await api.saveWorkout('2026-10-04', { name: 'Uses Local Lift', exercises: [{ uuid: 'z1', exercise_id: movedLift.id, name: 'Local Lift edited', sets: [{ uuid: 'z2', reps: 3 }] }] });
    offline(true);
    await api.saveWorkout('2026-10-03', { new_session: true, name: 'Offline Session', exercises: [] });
    offline(false);
    await syncNow(); await syncNow();
    const lifts = (await web('phone', 'GET', '/api/exercises')).filter(e => e.name.startsWith('Local Lift'));
    return {
      movedIds: [moved.id < 0, movedLift.id < 0],
      server01: (await web('phone', 'GET', '/api/workout/2026-10-01/sessions')).sessions.map(w => `${w.name} ${w.notes} ${w.exercises[0]?.sets?.[0]?.reps}`),
      serverLifts: names(lifts),
      workoutPointsToIt: (await web('phone', 'GET', '/api/workout/2026-10-04')).workout?.exercises?.[0]?.exercise_id === lifts[0]?.id,
      phone03: names(await q(`SELECT name FROM workout_log WHERE date = '2026-10-03' ORDER BY name`)),
      phoneLifts: names(await q(`SELECT name FROM exercises WHERE name LIKE 'Local Lift%'`)),
      refused,
    };
  },

  // Upload: two sessions on one day stay two, the server's own workout that
  // day is untouched, body stats go up.
  async uploadSessions() {
    me();
    await web('phone', 'PUT', '/api/workout/2026-10-02', { name: 'Web Session', notes: 'web notes', duration_min: 45, exercises: [] });
    await web('phone', 'PUT', '/api/body-stats/2026-10-01', { stats: { weight: 80 } });
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    await api.saveWorkout('2026-10-01', { name: 'Morning', notes: 'AM', exercises: [{ uuid: 'a1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }] }] });
    await api.saveWorkout('2026-10-01', { new_session: true, name: 'Evening', notes: 'PM', exercises: [{ uuid: 'b1', name: 'Bench', sets: [{ uuid: 's2', reps: 8 }] }] });
    await api.saveWorkout('2026-10-02', { name: 'Phone 2nd', exercises: [] });
    await api.saveBodyStats('2026-10-01', { stats: { waist: 81 } });
    process.env.LT_SERVER = srv;
    const { uploadLocalToServer } = await import('../../src/lib/migrate.js');
    const sum = await uploadLocalToServer();
    const again = await uploadLocalToServer();   // nothing left to send twice
    await syncNow(); await syncNow();
    const s1 = (await web('phone', 'GET', '/api/workout/2026-10-01/sessions')).sessions;
    const s2 = (await web('phone', 'GET', '/api/workout/2026-10-02/sessions')).sessions;
    return {
      errors: sum.errors.length + again.errors.length,
      server01: s1.map(w => `${w.name} ${w.notes}`).sort(),
      server02: s2.map(w => `${w.name} ${w.notes ?? ''} ${w.duration_min ?? ''}`.trim()).sort(),
      body01: (await web('phone', 'GET', '/api/body-stats/2026-10-01')).stats?.stats,
      phoneSessions: (await q(`SELECT COUNT(*) AS n FROM workout_log WHERE date IN ('2026-10-01', '2026-10-02')`))[0].n,
    };
  },

  // A create sent again after its row was deleted on the web doesn't bring it
  // back; an online create whose answer is lost makes one row.
  async createKeys() {
    me();
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Made Then Deleted' });
    offline(false);
    let drop = 1;
    globalThis.__httpHook = async (method, o) => {
      if (drop > 0 && method === 'POST' && o.url.endsWith('/api/exercises')) {
        drop--;
        await realFetch(o.url, { method, headers: o.headers, body: JSON.stringify(o.data) });
        throw new TypeError('Failed to fetch');
      }
      return null;
    };
    await syncRaw();
    globalThis.__httpHook = null;
    const made = (await web('phone', 'GET', '/api/exercises')).find(p => p.name === 'Made Then Deleted');
    await web('phone', 'DELETE', `/api/exercises/${made.id}`);
    await syncNow(); await syncNow();
    const afterReplay = {
      server: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Made Then Deleted').length,
      phone: (await q(`SELECT COUNT(*) AS n FROM exercises WHERE name = 'Made Then Deleted'`))[0].n,
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n, refused: refused.length,
    };
    // Online, with the answer lost on the way back.
    let lose = 1;
    globalThis.__fetchHook = (u, i) => (lose > 0 && String(u).endsWith('/api/exercises') && i?.method === 'POST')
      ? (lose--, realFetch(u, i).then(() => { throw new TypeError('Failed to fetch'); })) : null;
    await api.createExercise({ name: 'Online Lost Answer' });
    globalThis.__fetchHook = null;
    await syncNow(); await syncNow();
    return { afterReplay, onlineCopies: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Online Lost Answer').length };
  },

  // A write the server keeps failing doesn't make every pull bigger.
  async floorAges() {
    me();
    const p = await web('phone', 'POST', '/api/exercises', { name: 'P' });
    await syncNow();
    offline(true);
    await api.updateExercise(p.id, { name: 'P renamed' });
    offline(false);
    globalThis.__httpHook = async (method, o) => (method === 'PUT' && o.url.includes('/api/exercises/')) ? { status: 503, data: { error: 'busy' } } : null;
    await syncNow();
    const db = await import('../../src/lib/db-native.js');
    const last = await db.getSyncMeta('last_server_time');
    const old = new Date(Date.parse(last) - 2 * 3600 * 1000).toISOString();
    await db.setSyncMeta('since_floor', old);
    const asked = [];
    const { CapacitorHttp } = await import('@capacitor/core');
    const get = CapacitorHttp.get;
    CapacitorHttp.get = o => { if (o.url.includes('/api/sync/pull')) asked.push(new URL(o.url).searchParams.get('since') || ''); return get(o); };
    await syncNow();
    const whileFailing = { since: asked.at(-1), floor: await db.getSyncMeta('since_floor'), later: await db.getSyncMeta('full_pull_when_drained') };
    globalThis.__httpHook = null;
    await syncNow();
    return { oldFloor: old, whileFailing, sinceAfterDrained: asked.at(-1), laterAfter: await db.getSyncMeta('full_pull_when_drained'),
      server: (await web('phone', 'GET', '/api/exercises')).find(x => x.id === p.id)?.name };
  },

  // Another account signs in on this phone (local-account.js): with the
  // first one's changes still waiting, and with nothing waiting.
  async accounts() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = { id: Number(process.env.LT_OTHER_USER) };
    const signIn = (token, user) => { platform.setAuthToken(token); localStorage.setItem('wl:userId', String(user.id)); };
    const seen = [];
    globalThis.__httpHook = async (method, o) => { if (method !== 'GET') seen.push({ path: o.url.replace(/^https?:\/\/[^/]+/, ''), auth: o.headers?.Authorization || '' }); return null; };
    signIn(tokens.phone, athlete);
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await web('phone', 'POST', '/api/exercises', { name: 'Athlete Synced' });
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Athlete Offline' });
    offline(false);
    // The coach signs in on this phone. Before the app has checked, a sync
    // refuses: the copy is the athlete's.
    signIn(tokens.other, coach);
    const early = await sync.fullSync(true, true);
    // Asked, and says keep: the sign-in is undone, nothing is cleared.
    let asked = null;
    const kept = await la.prepareLocalAccount(coach, { confirm: async n => { asked = n; return false; } });
    const afterKeep = names(await q(`SELECT name FROM exercises WHERE name LIKE 'Athlete%' ORDER BY name`));
    // The athlete signs back in: no question, the waiting change goes up.
    signIn(tokens.phone, athlete);
    let askedAthlete = null;
    const back = await la.prepareLocalAccount(athlete, { confirm: async n => { askedAthlete = n; return true; } });
    await syncNow();
    // The athlete makes another change offline; the coach signs in and
    // discards it.
    offline(true);
    await api.createExercise({ name: 'Athlete Discarded' });
    offline(false);
    signIn(tokens.other, coach);
    let askedAgain = null;
    const discarded = await la.prepareLocalAccount(coach, { confirm: async n => { askedAgain = n; return true; } });
    await syncNow();
    const coachPhone = names(await q(`SELECT name FROM exercises WHERE name LIKE 'Athlete%' OR name LIKE 'Coach%' ORDER BY name`));
    // Now the coach has nothing waiting; the athlete signs in: no question.
    await web('other', 'POST', '/api/exercises', { name: 'Coach Lift' });
    await syncNow();
    signIn(tokens.phone, athlete);
    let askedClean = null;
    const clean = await la.prepareLocalAccount(athlete, { confirm: async n => { askedClean = n; return true; } });
    await syncNow();
    globalThis.__httpHook = null;
    const coachAuth = `Bearer ${tokens.other}`;
    return {
      early: early.reason,
      keep: { kept, asked, afterKeep },
      back: { back, askedAthlete },
      discard: { discarded, askedAgain, coachPhone },
      clean: { clean, askedClean, athletePhone: names(await q(`SELECT name FROM exercises WHERE name LIKE 'Athlete%' OR name LIKE 'Coach%' ORDER BY name`)) },
      athleteServer: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name.startsWith('Athlete')).map(p => p.name).sort(),
      coachServer: (await web('other', 'GET', '/api/exercises')).filter(p => p.name.startsWith('Athlete')).map(p => p.name),
      athleteWritesUnderCoach: seen.filter(x => x.auth === coachAuth && /exercises/.test(x.path)).length,
    };
  },

  // The same account at another address of the same server, and opening the
  // app offline: no question, nothing cleared, the waiting change goes up.
  async sameAccountElsewhere() {
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Made Before Moving' });
    // Opened with no connection: the server's id is the one seen before.
    let askedOffline = null;
    const offlineOk = await la.prepareLocalAccount(athlete, { confirm: async n => { askedOffline = n; return false; } });
    offline(false);
    // The same server, reached at another address.
    process.env.LT_SERVER = process.env.LT_SERVER.replace('127.0.0.1', 'localhost');
    let asked = null;
    const ok = await la.prepareLocalAccount(athlete, { confirm: async n => { asked = n; return false; } });
    await syncNow();
    return { offlineOk, askedOffline, ok, asked,
      server: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Made Before Moving').length };
  },

  // A session that has expired: the app opens on the cached account (its
  // own data), the sync signs out and keeps the queue, and signing back in
  // sends it.
  async expiredToken() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const { currentUser } = await import('../../src/stores/auth.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER), username: 'athlete' };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Waiting Through Expiry' });
    offline(false);
    platform.setAuthToken(tokens.expired);
    currentUser.set(athlete);
    let asked = null;
    const ok = await la.prepareLocalAccount(athlete, { confirm: async n => { asked = n; return false; } });
    const r = await syncRaw();
    let user; currentUser.subscribe(v => { user = v; })();
    const queued = (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n;
    // Signs in again: same account, no question, the change goes up.
    platform.setAuthToken(tokens.phone);
    me();
    let asked2 = null;
    const ok2 = await la.prepareLocalAccount(athlete, { confirm: async n => { asked2 = n; return false; } });
    await syncNow();
    return { ok, asked, signedOut: !user, queuedAfter401: queued, ok2, asked2,
      server: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Waiting Through Expiry').length };
  },

  // Signing out part way through a sync never sends the rest under the
  // next account's session: the session is read once per sync.
  async signOutMidSync() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    offline(true);
    for (let i = 0; i < 4; i++) await api.createExercise({ name: 'Mid ' + i });
    offline(false);
    const auths = [];
    let switched = false;
    globalThis.__httpHook = async (method, o) => {
      if (method === 'POST' && o.url.endsWith('/api/exercises')) {
        auths.push(o.headers?.Authorization || '');
        if (!switched) { switched = true; platform.setAuthToken(tokens.other); localStorage.setItem('wl:userId', process.env.LT_OTHER_USER); }
      }
      return null;
    };
    await syncRaw();
    globalThis.__httpHook = null;
    return { sent: auths.length, allAthlete: auths.every(a => a === `Bearer ${tokens.phone}`),
      coachServer: (await web('other', 'GET', '/api/exercises')).filter(p => p.name.startsWith('Mid ')).length };
  },

  // Disconnect, use the phone on its own, then sign in as another account:
  // the data is the phone's own after Disconnect, so no question, nothing lost.
  async disconnectThenOther() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = { id: Number(process.env.LT_OTHER_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    await la.setLocalOwner();
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    await api.createExercise({ name: 'Made On Its Own' });
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.other);
    localStorage.setItem('wl:userId', process.env.LT_OTHER_USER);
    let asked = null;
    const ok = await la.prepareLocalAccount(coach, { confirm: async n => { asked = n; return false; } });
    return { ok, asked, kept: names(await q(`SELECT name FROM exercises WHERE name = 'Made On Its Own'`)) };
  },

  // Settings: Disconnect sends what's queued first and asks about what
  // can't go; Download over the phone's data clears it, asking first about
  // changes that never went up; neither drops them without a word.
  async settingsDownload() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = { id: Number(process.env.LT_OTHER_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Queued Before Disconnect' });
    // Disconnect with no connection: can't send, so it asks; saying no stops it.
    let asked = null;
    const stopped = await la.settleQueuedChanges('disconnect', { ask: async n => { asked = n; return false; } });
    const queueKept = (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n;
    offline(false);
    // Disconnect again, connected: it goes up first, nothing to ask.
    let asked2 = null;
    const went = await la.settleQueuedChanges('disconnect', { ask: async n => { asked2 = n; return false; } });
    await la.setLocalOwner();
    const onServer = (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Queued Before Disconnect').length;
    // Local mode: the phone's own data, plus a write an older version left queued.
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    await api.createExercise({ name: 'Standalone Before Download' });
    await sync.enqueueWrite('POST', '/api/exercises', { name: 'Left In Queue' });
    // Settings > connect as the coach > Download.
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.other);
    localStorage.setItem('wl:userId', process.env.LT_OTHER_USER);
    await web('other', 'POST', '/api/exercises', { name: 'Coach Server Lift' });
    let asked3 = null;
    const declined = await la.settleQueuedChanges('download', { send: false, ask: async n => { asked3 = n; return false; } });
    const stillThere = names(await q(`SELECT name FROM exercises WHERE name = 'Standalone Before Download'`));
    const go = await la.settleQueuedChanges('download', { send: false, ask: async () => true });
    await la.claimForServer(process.env.LT_SERVER, coach.id, { clear: true });
    let asked4 = null;
    const signIn = await la.prepareLocalAccount(coach, { confirm: async n => { asked4 = n; return false; } });
    await syncNow();
    return {
      disconnect: { stopped, asked, queueKept, went, asked2, onServer },
      download: { declined, asked3, stillThere, go, signIn, asked4,
        phone: names(await q(`SELECT name FROM exercises WHERE name IN ('Standalone Before Download', 'Coach Server Lift', 'Queued Before Disconnect') ORDER BY name`)),
        queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
        leftSent: (await web('other', 'GET', '/api/exercises')).filter(p => p.name === 'Left In Queue').length },
    };
  },

  // If the phone can't tell whose data it holds, it shows none of it, and
  // can try again.
  async gateError() {
    const la = await import('../../src/lib/local-account.js');
    const { get } = await import('svelte/store');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    me();
    const db = await (await import('../../src/lib/db-native.js')).getDb();
    await db.execute('ALTER TABLE sync_meta RENAME TO sync_meta_away');
    const first = await la.ensureLocalAccount(athlete, { confirm: async () => true });
    const gate1 = get(la.accountGate);
    const shown1 = la.accountReadyFor(gate1, athlete.id);
    await db.execute('ALTER TABLE sync_meta_away RENAME TO sync_meta');
    const second = await la.ensureLocalAccount(athlete, { confirm: async () => true });
    return { first, state1: gate1.state, shown1, second, shown2: la.accountReadyFor(get(la.accountGate), athlete.id) };
  },

  // A slow link: the full pull is compressed and finishes; a pull given up
  // on here (still downloading natively) isn't started again on top of it.
  async slowLink() {
    me();
    const ex = [];
    for (let k = 0; k < 6; k++) ex.push(await web('phone', 'POST', '/api/exercises', { name: 'Ex ' + k }));
    for (let i = 0; i < 120; i++) {
      const d = new Date(Date.UTC(2025, 0, 1) + i * 86400000).toISOString().slice(0, 10);
      await web('phone', 'PUT', '/api/workout/' + d, { name: 'Session ' + i, notes: 'notes about the session', exercises: ex.map((e, k) => ({ uuid: `u${i}-${k}`, exercise_id: e.id, name: e.name, sets: [1, 2, 3, 4].map(n => ({ uuid: `s${i}-${k}-${n}`, reps: 8, weight: 100 })) })) });
    }
    const RATE = 20000;   // bytes a second
    let wire = 0, raw = 0, pulls = 0, hang = false;
    globalThis.__httpHook = async (method, o) => {
      if (method !== 'GET' || !o.url.includes('/api/sync/pull')) return null;
      pulls++;
      if (hang) await new Promise(() => {});   // a native download that never ends
      const r = await realFetch(o.url, { headers: { ...o.headers, 'Accept-Encoding': 'gzip' } });
      const len = Number(r.headers.get('content-length')) || 0;
      const text = await r.text();
      wire = len || text.length; raw = text.length;
      await later(Math.round(wire / RATE * 1000));
      return { status: r.status, data: JSON.parse(text) };
    };
    globalThis.__ltDeadlineScale = 1 / 60;   // the pull's 10 minutes become 10 s
    const db = await import('../../src/lib/db-native.js');
    await db.setSyncMeta('full_pull', '1');
    const t0 = Date.now();
    const first = await syncRaw();
    const firstMs = Date.now() - t0;
    const fullPullAfter = await db.getSyncMeta('full_pull');
    // Now one that hangs: given up on after the deadline, and the next sync
    // doesn't start a second download beside it.
    globalThis.__ltDeadlineScale = 1 / 600;  // 1 s
    hang = true;
    await db.setSyncMeta('full_pull', '1');
    const before = pulls;
    const stuck = await syncRaw();
    const next = await syncRaw();
    return { firstOk: first.pull?.ok !== false, firstMs, wire, raw, fullPullAfter,
      stuckOk: stuck.pull?.ok !== false, nextOk: next.pull?.ok !== false, nativePullsStarted: pulls - before,
      workouts: (await q(`SELECT COUNT(*) AS n FROM workout_log`))[0].n };
  },

  // Another account signs in while a pull is still downloading: nothing of
  // the first account lands in the second one's copy, and the second still
  // gets its full pull.
  async accountRace() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const dbn = await import('../../src/lib/db-native.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = { id: Number(process.env.LT_OTHER_USER) };
    await web('phone', 'PUT', '/api/workout/2026-09-01', { name: 'Athlete Session', exercises: [] });
    await web('phone', 'POST', '/api/exercises', { name: 'Athlete Lift' });
    await web('phone', 'PUT', '/api/settings', { key: 'gotifyToken', value: 'athlete-secret' });
    await web('other', 'PUT', '/api/workout/2026-09-02', { name: 'Coach Session', exercises: [] });
    await web('other', 'POST', '/api/exercises', { name: 'Coach Lift' });
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    let release;
    const held = new Promise(r => { release = r; });
    let entered = false;
    globalThis.__httpHook = async (method, o) => {
      if (method === 'GET' && o.url.includes('/api/sync/pull') && !entered) {
        entered = true;
        const r = await realFetch(o.url, { headers: o.headers });
        const t = await r.text();
        await held;   // the download is still going when the coach signs in
        return { status: r.status, data: JSON.parse(t) };
      }
      return null;
    };
    const first = sync.fullSync(true, true);
    await until(() => entered, 'the pull to start');
    platform.setAuthToken(tokens.other);
    localStorage.setItem('wl:userId', String(coach.id));
    const t0 = Date.now();
    const switched = await la.prepareLocalAccount(coach, { confirm: async () => true });
    const switchMs = Date.now() - t0;
    release();
    const r1 = await first;
    await later(200);
    globalThis.__httpHook = null;
    const afterRace = {
      workouts: names(await q(`SELECT name FROM workout_log ORDER BY name`)),
      exercises: names(await q(`SELECT name FROM exercises WHERE name IN ('Athlete Lift', 'Coach Lift') ORDER BY name`)),
      setting: (await q(`SELECT value FROM user_settings WHERE key = 'gotifyToken'`)).length,
      fullPull: await dbn.getSyncMeta('full_pull'),
    };
    await syncNow();
    return {
      switched, quick: switchMs < 10000, r1: { ok: r1.ok, reason: r1.reason ?? r1.pull?.reason ?? null }, afterRace,
      coachPhone: {
        workouts: names(await q(`SELECT name FROM workout_log ORDER BY name`)),
        exercises: names(await q(`SELECT name FROM exercises WHERE name IN ('Athlete Lift', 'Coach Lift') ORDER BY name`)),
        setting: (await q(`SELECT value FROM user_settings WHERE key = 'gotifyToken'`)).length,
      },
    };
  },

  // Synced to one server, Disconnect, a workout logged on the phone alone,
  // then Upload to another server: everything goes up, the dialog counted
  // exactly that, and nothing leaves the phone before it's on the server.
  async uploadAfterDisconnect() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    const serverB = process.env.LT_SERVER_B, tokensB = JSON.parse(process.env.LT_TOKENS_B || '{}');
    const webB = async (method, path, body) => {
      const r = await realFetch(serverB + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokensB.phone}` }, body: body ? JSON.stringify(body) : undefined });
      const t = await r.text();
      if (!r.ok) throw new Error(`${method} ${path} ${r.status} ${t.slice(0, 120)}`);
      return t ? JSON.parse(t) : null;
    };
    await web('phone', 'POST', '/api/exercises', { name: 'A Lift' });
    await web('phone', 'PUT', '/api/workout/2026-08-01', { name: 'A Session', exercises: [{ uuid: 'e1', name: 'Squat', sets: [{ uuid: 's1', reps: 5, weight: 100 }] }] });
    await web('phone', 'PUT', '/api/body-stats/2026-08-01', { stats: { weight: 80 } });
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    // Settings > Disconnect.
    await la.settleQueuedChanges('disconnect', { ask: async () => true });
    await la.setLocalOwner();
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    const afterDisconnect = {
      workouts: (await q(`SELECT name, id < 0 AS own FROM workout_log ORDER BY name`)).map(r => `${r.name} ${r.own ? 'own' : 'server'}`),
      exercises: names(await q(`SELECT name FROM exercises WHERE name = 'A Lift'`)),
    };
    await api.saveWorkout('2026-08-05', { name: 'Local Session', exercises: [] });
    // Settings > connect to server B > Upload.
    process.env.LT_SERVER = serverB;
    platform.setAuthToken(tokensB.phone);
    localStorage.setItem('wl:userId', process.env.LT_B_USER);
    const { countLocalData, uploadLocalToServer } = await import('../../src/lib/migrate.js');
    const counts = await countLocalData();
    const sum = await uploadLocalToServer();
    await la.claimForServer(serverB, Number(process.env.LT_B_USER), { clear: false });
    await syncNow(); await syncNow();
    const onB = [];
    for (const d of ['2026-08-01', '2026-08-05']) onB.push(...((await webB('GET', `/api/workout/${d}/sessions`)).sessions || []).map(s => s.name));
    return {
      afterDisconnect,
      counts: { w: counts.workouts, e: counts.customExercises, b: counts.bodyStats },
      uploaded: { w: sum.success.workouts, e: sum.success.customExercises, b: sum.success.bodyStats },
      errors: sum.errors.length,
      onB: {
        workouts: onB.sort(),
        exercises: names(await webB('GET', '/api/exercises')).filter(n => n === 'A Lift'),
        weight: (await webB('GET', '/api/body-stats/2026-08-01')).stats?.stats?.weight ?? null,
      },
      phone: {
        workouts: names(await q(`SELECT name FROM workout_log ORDER BY name`)),
        exercises: names(await q(`SELECT name FROM exercises WHERE name = 'A Lift'`)),
      },
    };
  },

  // A pulled deletion never takes a row only this phone has, or one with a
  // change made here still on its way up.
  async pulledDeletes() {
    const platform = await import('./platform.mjs');
    const srv = process.env.LT_SERVER;
    // Made on the phone alone; its upload fails, so it stays here only.
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    await api.saveWorkout('2026-07-01', { name: 'Local Keep', exercises: [{ uuid: 'r1', name: 'Row', sets: [{ uuid: 'r2', reps: 8, weight: 40 }] }] });
    const localIds = (await q(`SELECT id FROM workout_log`)).map(r => r.id);
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.phone);
    me();
    // On the web meanwhile: sessions made and deleted under this account,
    // with the ids the phone's own row had.
    for (let i = 0; i < 3; i++) {
      await web('phone', 'PUT', `/api/workout/2026-06-0${i + 1}`, { name: 'Web Gone ' + i, exercises: [] });
      await web('phone', 'DELETE', `/api/workout/2026-06-0${i + 1}`);
    }
    globalThis.__fetchHook = (u, i) => (/\/api\/workout\//.test(String(u)) && i?.method === 'PUT')
      ? Promise.resolve(new Response(JSON.stringify({ error: 'boom' }), { status: 500 })) : null;
    const { uploadLocalToServer } = await import('../../src/lib/migrate.js');
    const sum = await uploadLocalToServer();
    globalThis.__fetchHook = null;
    const la = await import('../../src/lib/local-account.js');
    await la.claimForServer(srv, Number(process.env.LT_PHONE_USER), { clear: false });
    await syncNow();
    const localOnly = (await q(`SELECT name, sync_state FROM workout_log WHERE name = 'Local Keep'`)).map(r => `${r.name} ${r.sync_state}`);
    // A server exercise edited here while its change can't go up yet; on the
    // web it is deleted meanwhile. And a workout edited the same way.
    const ex = await web('phone', 'POST', '/api/exercises', { name: 'Edited Here' });
    const w = (await web('phone', 'PUT', '/api/workout/2026-07-10', { name: 'Edited Session', exercises: [] })).workout;
    await syncNow();
    globalThis.__httpHook = async (method, o) => (method === 'PUT' ? { status: 503, data: { error: 'busy' } } : null);
    offline(true);
    await api.updateExercise(ex.id, { name: 'Edited Here, renamed' });
    await api.saveWorkout('2026-07-10', { id: w.id, name: 'Edited Session, renamed', exercises: [] });
    offline(false);
    await web('phone', 'DELETE', `/api/exercises/${ex.id}`);
    await web('phone', 'DELETE', `/api/workout/2026-07-10?id=${w.id}`);
    await syncRaw();   // the changes can't go up; the pull brings the deletions
    globalThis.__httpHook = null;
    return {
      localIds, uploadErrors: sum.errors.length, localOnly,
      whileWaiting: {
        exercise: names(await q(`SELECT name FROM exercises WHERE id = ?`, [ex.id])),
        workout: names(await q(`SELECT name FROM workout_log WHERE id = ?`, [w.id])),
      },
    };
  },

  // A copy an earlier version kept: an exercise it made offline (its create
  // queued without saying which row), a server row it edited offline (left
  // marked changed), and a row made before connecting under a number the
  // server also uses for another of this account's rows.
  async legacyUpgrade() {
    const dbn = await import('../../src/lib/db-native.js');
    me();
    await web('phone', 'POST', '/api/exercises', { name: 'Server Lift One' });
    const two = await web('phone', 'POST', '/api/exercises', { name: 'Server Lift Two' });
    const three = await web('phone', 'POST', '/api/exercises', { name: 'Server Lift Three' });
    await web('phone', 'POST', '/api/exercises', { name: 'Already Up' });
    await syncNow();
    // Back to what the earlier version left: no owner tag, ids not sorted out.
    await dbn.dbRun(`DELETE FROM sync_meta WHERE key IN ('account', 'local_ids')`, []);
    const next = ((await q(`SELECT MAX(id) AS m FROM exercises`))[0].m || 0) + 1;
    await dbn.dbRun(`INSERT INTO exercises (id, name, source, is_global, created_by, created_at, updated_at, sync_state)
      VALUES (?, 'Legacy Lift', 'custom', 0, ?, '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z', 'pending')`, [next, Number(process.env.LT_PHONE_USER)]);
    await sync.enqueueWrite('POST', '/api/exercises', { name: 'Legacy Lift' });
    await dbn.dbRun(`UPDATE exercises SET name = 'Server Lift One', sync_state = 'pending' WHERE name = 'Server Lift One'`, []);
    await dbn.dbRun(`UPDATE exercises SET name = 'Phone Only Lift', created_at = '2020-01-01T00:00:00.000Z', sync_state = 'pending' WHERE id = ?`, [two.id]);
    // A row with no time it was made, under a number the server uses: not
    // taken for the server's row.
    await dbn.dbRun(`UPDATE exercises SET name = 'No Time Lift', created_at = NULL, sync_state = 'pending' WHERE id = ?`, [three.id]);
    // An exercise made offline whose create went up (the earlier version never
    // learned the server's id): the server's "Already Up" is that row.
    const upId = ((await q(`SELECT MAX(id) AS m FROM exercises`))[0].m || 0) + 1;
    await dbn.dbRun(`INSERT INTO exercises (id, name, source, is_global, created_by, created_at, updated_at, sync_state)
      VALUES (?, 'Already Up', 'custom', 0, ?, '2026-09-01T10:00:00.000Z', '2026-09-01T10:00:00.000Z', 'pending')`, [upId, Number(process.env.LT_PHONE_USER)]);
    await syncNow(); await syncNow();
    const phone = await q(`SELECT id, name, sync_state FROM exercises WHERE name IN ('Legacy Lift', 'Server Lift One', 'Server Lift Two', 'Phone Only Lift', 'Server Lift Three', 'No Time Lift', 'Already Up') ORDER BY name`);
    const server = (await web('phone', 'GET', '/api/exercises')).map(p => p.name);
    return {
      phone: phone.map(r => `${r.name} ${r.id > 0 ? 'server' : 'own'} ${r.sync_state}`),
      serverLegacy: server.filter(n => n === 'Legacy Lift').length,
      serverTwo: server.filter(n => n === 'Server Lift Two').length,
      serverUp: server.filter(n => n === 'Already Up').length,
      flag: await dbn.getSyncMeta('local_ids'),
      refused,
    };
  },

  // Made offline, sent by a sync whose answers were all lost on the way
  // back (the server made each), then changed or deleted here while still
  // known by the phone's id: the change and the delete reach the server's
  // rows, as the web app's queue now does too (offline-create-keys.test.js).
  async lostAnswerChangeDelete() {
    me();
    await syncNow();
    offline(true);
    const kept = await api.createCardio({ date: '2026-10-06', activity: 'Phone Kept', duration_min: 20 });
    const doomed = await api.createCardio({ date: '2026-10-06', activity: 'Phone Doomed', duration_min: 15 });
    const ex = await api.createExercise({ name: 'Phone Curl' });
    const exGone = await api.createExercise({ name: 'Phone Shrug' });
    const w = (await api.saveWorkout('2026-10-06', { name: 'Phone Pull', new_session: true, completed: false, exercises: [] })).workout;
    offline(false);
    const lost = [];
    globalThis.__httpHook = async (method, o) => {
      const path = o.url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
      const create = (method === 'POST' && /^\/api\/(cardio|exercises)$/.test(path)) || (method === 'PUT' && path === '/api/workout/2026-10-06' && o.data?.new_session);
      // Each create's first send; one waits behind another to the same place.
      if (create && !lost.includes(o.data?.client_key)) {
        lost.push(o.data?.client_key);
        await realFetch(o.url, { method, headers: o.headers, body: JSON.stringify(o.data) });
        throw new TypeError('Failed to fetch');
      }
      return null;
    };
    for (let i = 0; i < 5 && lost.length < 5; i++) await syncRaw();
    globalThis.__httpHook = null;
    const before = {
      lost: lost.length,
      phoneIds: [kept.id, doomed.id, ex.id, exGone.id, w.id].every(id => id < 0),
      server: (await web('phone', 'GET', '/api/cardio/2026-10-06')).length,
    };
    offline(true);
    await api.updateCardio(kept.id, { notes: 'edited offline', duration_min: 25 });
    await api.deleteCardio(doomed.id);
    await api.updateExercise(ex.id, { name: 'Phone Hammer Curl' });
    await api.deleteExercise(exGone.id);
    await api.deleteWorkout('2026-10-06', w.id);
    offline(false);
    await syncNow(); await syncNow();
    // Online, the answer lost on the way back, then changed and deleted
    // before a sync: each waits behind its create, which the key repeats.
    let lose = 2;
    globalThis.__fetchHook = (u, i) => (lose > 0 && String(u).endsWith('/api/cardio') && i?.method === 'POST')
      ? (lose--, realFetch(u, i).then(() => { throw new TypeError('Failed to fetch'); })) : null;
    const onlineKept = await api.createCardio({ date: '2026-10-07', activity: 'Online Kept', duration_min: 20 });
    const onlineGone = await api.createCardio({ date: '2026-10-07', activity: 'Online Gone', duration_min: 15 });
    globalThis.__fetchHook = null;
    const onlineBefore = { phoneIds: onlineKept.id < 0 && onlineGone.id < 0, server: (await web('phone', 'GET', '/api/cardio/2026-10-07')).length };
    await api.updateCardio(onlineKept.id, { notes: 'edited online' });
    await api.deleteCardio(onlineGone.id);
    await syncNow(); await syncNow();
    const exercises = await web('phone', 'GET', '/api/exercises');
    return {
      before, onlineBefore,
      online: (await web('phone', 'GET', '/api/cardio/2026-10-07')).map(c => [c.activity, c.notes]),
      cardio: (await web('phone', 'GET', '/api/cardio/2026-10-06')).map(c => [c.activity, c.duration_min, c.notes]),
      exercises: (Array.isArray(exercises) ? exercises : exercises.exercises).filter(e => /^Phone /.test(e.name)).map(e => e.name).sort(),
      workouts: (await web('phone', 'GET', '/api/workout/2026-10-06/sessions')).sessions.map(s => s.name),
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
      refused: refused.length,
    };
  },

  // A create whose answer was lost: the pull brings the server's copy, which
  // is then edited offline. Sent again, it finds that same row: one copy.
  async lostAnswerEdit() {
    me();
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Phone Lift' });
    offline(false);
    let drop = 1;
    globalThis.__httpHook = async (method, o) => {
      if (drop > 0 && method === 'POST' && /\/api\/exercises$/.test(o.url)) {
        drop--;
        await realFetch(o.url, { method, headers: o.headers, body: JSON.stringify(o.data) });
        throw new TypeError('Failed to fetch');
      }
      return null;
    };
    await syncRaw();
    globalThis.__httpHook = null;
    const pulled = (await q(`SELECT id FROM exercises WHERE name = 'Phone Lift' AND id > 0`))[0];
    offline(true);
    await api.updateExercise(pulled.id, { name: 'Phone Lift edited' });
    offline(false);
    await syncNow(); await syncNow();
    return {
      phone: names(await q(`SELECT name FROM exercises WHERE name LIKE 'Phone Lift%' ORDER BY name`)),
      server: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name.startsWith('Phone Lift')).map(p => p.name),
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
    };
  },

  // What the app holds in memory for one account (setting stores, the
  // workout on show) is gone when another signs in, and never saved as the
  // next one's.
  async storesReset() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const { get } = await import('svelte/store');
    const st = await import('../../src/stores/settings.js');
    const wk = await import('../../src/stores/workout.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = { id: Number(process.env.LT_OTHER_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    st.gotifyToken.set('athlete-secret');
    st.exerciseDbApiKey.set('athlete-edb');
    st.favoriteExercises.set([101]);
    st.restPerExercise.set({ 101: 90 });
    const settings = async (who) => web(who, 'GET', '/api/settings');
    await until(async () => (await settings('phone')).restPerExercise?.['101'] === 90, 'the athlete\'s settings to save');
    wk.todayLog.set({ name: 'Athlete Workout', exercises: [] });
    // Changed just before the switch: still waiting to be sent. (A setting the
    // server sends back: a token only the server uses comes back as dots,
    // TraceApps/cooktrace#92.)
    st.exerciseDbApiKey.set('athlete-late');
    // The coach signs in on this phone.
    platform.setAuthToken(tokens.other);
    localStorage.setItem('wl:userId', String(coach.id));
    await la.prepareLocalAccount(coach, { confirm: async () => true });
    const seen = {
      gotify: get(st.gotifyToken), exerciseDb: get(st.exerciseDbApiKey), favorites: get(st.favoriteExercises),
      rest: get(st.restPerExercise), workout: get(wk.todayLog),
    };
    // What the rest timer does at the end of a rest: its value, plus one.
    st.restPerExercise.set({ ...get(st.restPerExercise), 202: 60 });
    await until(async () => (await settings('other')).restPerExercise?.['202'] === 60, 'the coach\'s rest to save');
    await later(1200);
    const coachServer = await settings('other');
    // And signing out (stores/auth.js) clears them as well.
    const auth = await import('../../src/stores/auth.js');
    st.ntfyToken.set('coach-ntfy');
    await auth.logout();
    return {
      seen,
      coachServer: { gotify: coachServer.gotifyToken ?? null, exerciseDb: coachServer.exerciseDbApiKey ?? null, favorites: coachServer.favoriteExercises ?? null, rest: coachServer.restPerExercise },
      athleteServer: (await settings('phone')).exerciseDbApiKey,
      afterSignOut: get(st.ntfyToken),
    };
  },

  // Synced, Disconnect, a change and a new workout while disconnected, then
  // the same account on the same server again with Upload: everything once.
  async sameAccountUpload() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const srv = process.env.LT_SERVER;
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    await web('phone', 'POST', '/api/exercises', { name: 'S Lift' });
    const curl = await web('phone', 'POST', '/api/exercises', { name: 'S Curl' });
    await web('phone', 'PUT', '/api/workout/2026-08-01', { name: 'S Session', exercises: [{ uuid: 'e1', exercise_id: curl.id, name: 'S Curl', sets: [{ uuid: 's1', reps: 5, weight: 100 }] }] });
    await web('phone', 'PUT', '/api/workout/2026-08-02', { name: 'B Session', exercises: [{ uuid: 'e2', name: 'Bench', sets: [{ uuid: 's2', reps: 5, weight: 60 }] }] });
    await web('phone', 'POST', '/api/cardio', { date: '2026-08-01', activity: 'Server Row', duration_min: 20 });
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    await la.settleQueuedChanges('disconnect', { ask: async () => true });
    await la.setLocalOwner();
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    const own = (await q(`SELECT id FROM exercises WHERE name = 'S Lift'`))[0];
    await api.updateExercise(own.id, { name: 'S Lift renamed here' });
    await api.saveWorkout('2026-08-05', { name: 'Offline Session', exercises: [] });
    await api.createCardio({ date: '2026-08-05', activity: 'Phone Row', duration_min: 25 });
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.phone);
    me();
    const { countLocalData, uploadLocalToServer } = await import('../../src/lib/migrate.js');
    const counts = await countLocalData();
    const sum = await uploadLocalToServer();
    await la.claimForServer(srv, athlete.id, { clear: false });
    await syncNow(); await syncNow();
    const sess = [];
    for (const d of ['2026-08-01', '2026-08-02', '2026-08-05']) sess.push(...((await web('phone', 'GET', `/api/workout/${d}/sessions`)).sessions || []).map(s => s.name));
    return {
      counts: { w: counts.workouts, e: counts.customExercises, c: counts.cardio },
      uploaded: { w: sum.success.workouts, e: sum.success.customExercises, c: sum.success.cardio }, errors: sum.errors.length,
      server: {
        sessions: sess.sort(), lifts: names(await web('phone', 'GET', '/api/exercises')).filter(n => n.startsWith('S Lift')),
        curls: (await web('phone', 'GET', '/api/exercises')).filter(e => e.name === 'S Curl').length,
        cardio: (await web('phone', 'GET', '/api/cardio')).map(c => c.activity).sort(),
      },
      phone: {
        sessions: names(await q(`SELECT name FROM workout_log ORDER BY name`)),
        lifts: (await q(`SELECT name, id > 0 AS server FROM exercises WHERE name LIKE 'S Lift%'`)).map(r => `${r.name} ${r.server ? 'server' : 'own'}`),
        curlRef: (await q(`SELECT exercises FROM workout_log WHERE name = 'S Session'`)).map(r => JSON.parse(r.exercises)[0]?.exercise_id === curl.id),
      },
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n,
    };
  },

  // Disconnect stopped part way (the app killed, an error), at several
  // points: the copy is as it was, still the account's, and syncs with no
  // duplicates; Disconnect again then works.
  async disconnectKilled() {
    const la = await import('../../src/lib/local-account.js');
    const dbn = await import('../../src/lib/db-native.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    const lifts = [];
    for (let i = 0; i < 4; i++) lifts.push(await web('phone', 'POST', '/api/exercises', { name: 'K Lift ' + i }));
    for (let d = 1; d <= 4; d++) {
      await web('phone', 'PUT', `/api/workout/2026-03-0${d}`, { name: 'K' + d, exercises: lifts.map(e => ({ uuid: `k${d}-${e.id}`, exercise_id: e.id, name: e.name, sets: [] })) });
    }
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    const state = async () => ({
      lifts: (await q(`SELECT id, name FROM exercises WHERE name LIKE 'K Lift%' ORDER BY name`)).map(r => `${r.name} ${r.id > 0 ? 'server' : 'own'}`),
      dangling: await danglingExercises(),
      ownRows: (await q(`SELECT (SELECT COUNT(*) FROM exercises WHERE id < 0) + (SELECT COUNT(*) FROM workout_log WHERE id < 0) AS n`))[0].n,
      owner: JSON.parse(await dbn.getSyncMeta('account') || 'null')?.u ?? null,
      origins: (await q(`SELECT COUNT(*) AS n FROM row_origin`).catch(() => [{ n: null }]))[0].n,
    });
    const points = {
      first: (sql) => /^INSERT INTO id_remap/.test(sql),
      refs: (sql) => /^UPDATE workout_log SET exercises/.test(sql),
      ids: (sql) => /^UPDATE exercises SET id/.test(sql),
      tag: (sql, n) => /^INSERT OR REPLACE INTO sync_meta/.test(sql) && n > 5,
    };
    const killed = {};
    for (const [at, when] of Object.entries(points)) {
      globalThis.__dbKill = when;
      let err = null;
      try { await la.setLocalOwner(); } catch (e) { err = e.message; }
      globalThis.__dbKill = null;
      await syncNow();
      killed[at] = { err, ...(await state()) };
    }
    // Still connected: a rename goes to the server's exercise, once.
    const p = (await q(`SELECT id FROM exercises WHERE name = 'K Lift 0'`))[0];
    await api.updateExercise(p.id, { name: 'K Lift 0 renamed' });
    await syncNow();
    await la.setLocalOwner();
    return {
      killed, after: await state(),
      server: names(await web('phone', 'GET', '/api/exercises')).filter(n => n.startsWith('K Lift')).sort(),
    };
  },

  // A sync (the 30-second poll) starts while Disconnect is moving the rows.
  async syncDuringDisconnect() {
    const la = await import('../../src/lib/local-account.js');
    const gen = await import('../../src/lib/account-gen.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    const ps = [];
    for (let i = 0; i < 4; i++) ps.push(await web('phone', 'POST', '/api/exercises', { name: 'P' + i }));
    for (let d = 1; d <= 9; d++) await web('phone', 'PUT', `/api/workout/2026-05-0${d}`, { name: 'W' + d, exercises: ps.map(e => ({ uuid: `w${d}-${e.id}`, exercise_id: e.id, name: e.name, sets: [] })) });
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    await web('phone', 'PUT', `/api/exercises/${ps[0].id}`, { name: 'P0 renamed on the web' });
    await la.settleQueuedChanges('disconnect', { ask: async () => true });
    globalThis.__dbJitter = 8;
    const disc = la.setLocalOwner();
    await until(async () => gen.copyMoving?.() || (await q(`SELECT 1 FROM exercises WHERE id < 0`)).length, 'Disconnect to start');
    const poll = await sync.fullSync(true, true);
    await disc;
    globalThis.__dbJitter = 0;
    return {
      poll: { ok: poll.ok, reason: poll.reason ?? null },
      exercises: (await q(`SELECT name, id < 0 AS own FROM exercises WHERE name GLOB 'P[0-9]*' ORDER BY name`)).map(r => `${r.name} ${r.own ? 'own' : 'server'}`),
      serverRows: (await q(`SELECT (SELECT COUNT(*) FROM exercises WHERE id > 0 AND name GLOB 'P[0-9]*') + (SELECT COUNT(*) FROM workout_log WHERE id > 0) AS n`))[0].n,
      dangling: await danglingExercises(),
    };
  },

  // Disconnect on a big account: how many statements, and every reference
  // follows (every workout's exercises).
  async bigDisconnect() {
    const la = await import('../../src/lib/local-account.js');
    const dbn = await import('../../src/lib/db-native.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    const N = 1500, E = 40;
    for (let i = 1; i <= E; i++) await dbn.dbRun(`INSERT INTO exercises (id, name, source, is_global, sync_state, created_by) VALUES (?, ?, 'custom', 0, 'clean', ?)`, [100000 + i, 'Big Ex ' + i, athlete.id]);
    for (let i = 0; i < N; i++) {
      const date = new Date(Date.UTC(2020, 0, 1) + i * 86400000).toISOString().slice(0, 10);
      const exs = [0, 1, 2, 3, 4, 5].map(k => ({ exercise_id: 100001 + ((i + k) % E), uuid: `u${i}-${k}`, sets: [{ uuid: `s${i}-${k}`, reps: 5, weight: 100 + k }] }));
      await dbn.dbRun(`INSERT INTO workout_log (id, user_id, date, name, exercises, sync_state, created_at) VALUES (?, 1, ?, ?, ?, 'clean', ?)`, [200000 + i, date, 'BW' + i, JSON.stringify(exs), date]);
      if (i % 3 === 0) await dbn.dbRun(`INSERT INTO body_stats_log (id, user_id, date, stats, sync_state) VALUES (?, 1, ?, '{"weight":80}', 'clean')`, [300000 + i, date]);
    }
    await dbn.dbRun(`INSERT INTO user_settings (user_id, key, value) VALUES (1, 'favoriteExercises', '[100001,100002]')`, []);
    globalThis.__dbStats = { calls: 0, statements: 0 };
    const t0 = Date.now();
    await la.setLocalOwner();
    const ms = Date.now() - t0;
    const stats = globalThis.__dbStats;
    const ex1 = (await q(`SELECT id FROM exercises WHERE name = 'Big Ex 1'`))[0].id;
    const w0 = (await q(`SELECT * FROM workout_log WHERE name = 'BW0'`))[0];
    return {
      rows: N, calls: stats.calls, statements: stats.statements, ms,
      own: (await q(`SELECT (SELECT COUNT(*) FROM workout_log WHERE id > 0) + (SELECT COUNT(*) FROM exercises WHERE id > 0 AND is_global = 0) AS n`))[0].n === 0,
      workoutRefs: JSON.parse(w0.exercises)[0].exercise_id === ex1 && (await danglingExercises()) === 0,
      favorites: JSON.parse((await q(`SELECT value FROM user_settings WHERE key = 'favoriteExercises'`))[0].value).includes(ex1),
      unchangedSets: JSON.parse(w0.exercises)[0].sets[0].weight === 100,
    };
  },

  // The account check and a sync claim the same copy at once.
  async claimRace() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const dbn = await import('../../src/lib/db-native.js');
    const srv = process.env.LT_SERVER;
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    const rounds = [];
    for (let round = 0; round < 4; round++) {
      // A fresh copy made standalone, never connected.
      await dbn.dbClearUserData();
      await dbn.dbRun(`DELETE FROM sync_meta WHERE key IN ('account', 'local_ids', 'full_pull')`, []);
      process.env.LT_SERVER = '';
      platform.setAuthToken(null);
      for (let i = 0; i < 3; i++) {
        const e = await api.createExercise({ name: `G${round}${i}` });
        for (let j = 0; j < 3; j++) {
          await api.saveWorkout(`2026-04-${10 + i * 3 + j}`, { name: `GW${round}${i}${j}`, exercises: [{ uuid: `g${i}${j}`, exercise_id: e.id, name: e.name, sets: [] }] });
        }
      }
      process.env.LT_SERVER = srv;
      platform.setAuthToken(tokens.phone);
      me();
      globalThis.__dbJitter = 10;
      await Promise.all([la.prepareLocalAccount(athlete, { confirm: async () => true }), la.localDataIsThisAccount()]);
      globalThis.__dbJitter = 0;
      rounds.push({
        own: (await q(`SELECT COUNT(*) AS n FROM exercises WHERE name GLOB 'G[0-9]*' AND id < 0`))[0].n,
        workouts: (await q(`SELECT COUNT(*) AS n FROM workout_log WHERE id < 0`))[0].n,
        dangling: await danglingExercises(),
      });
    }
    return rounds;
  },

  // An athlete's save still out when the coach signs in, then the network
  // drops it.
  async writeDuringSwitch() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = { id: Number(process.env.LT_OTHER_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    let release;
    const held = new Promise(r => { release = r; });
    let entered = false;
    globalThis.__fetchHook = (u, i) => {
      if (/\/api\/body-stats\//.test(String(u)) && i?.method === 'PUT') { entered = true; return held.then(() => { throw new TypeError('Failed to fetch'); }); }
      return null;
    };
    const write = api.saveBodyStats('2026-02-03', { stats: { weight: 99.9 } }).catch(e => 'refused: ' + e.message);
    await until(() => entered, 'the save to be out');
    platform.setAuthToken(tokens.other);
    localStorage.setItem('wl:userId', String(coach.id));
    await la.prepareLocalAccount(coach, { confirm: async () => true });
    release();
    await write;
    globalThis.__fetchHook = null;
    const queue = (await q(`SELECT payload FROM sync_queue`)).map(r => JSON.parse(r.payload).path);
    const local = (await q(`SELECT date FROM body_stats_log WHERE date = '2026-02-03'`)).length;
    await syncNow();
    return { queue, local, coachServer: (await web('other', 'GET', '/api/body-stats/2026-02-03'))?.stats?.stats ?? null };
  },

  // A copy from an earlier version: the server's "Push" edited offline (its
  // edit queued), and a new "Push" made offline with a workout using it.
  async legacySameName() {
    const dbn = await import('../../src/lib/db-native.js');
    me();
    const push = await web('phone', 'POST', '/api/exercises', { name: 'Push' });
    await syncNow();
    await dbn.dbRun(`DELETE FROM sync_meta WHERE key IN ('account', 'local_ids')`, []);
    await dbn.dbRun(`UPDATE exercises SET instructions = 'edited offline', sync_state = 'pending' WHERE id = ?`, [push.id]);
    await sync.enqueueWrite('PUT', `/api/exercises/${push.id}`, { name: 'Push', instructions: 'edited offline' });
    const next = ((await q(`SELECT MAX(id) AS m FROM exercises`))[0].m || 0) + 1;
    await dbn.dbRun(`INSERT INTO exercises (id, name, source, is_global, created_by, created_at, updated_at, sync_state)
      VALUES (?, 'Push', 'custom', 0, ?, '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z', 'pending')`, [next, Number(process.env.LT_PHONE_USER)]);
    await sync.enqueueWrite('POST', '/api/exercises', { name: 'Push' });
    const uses = [{ uuid: 'p1', exercise_id: next, name: 'Push', sets: [{ uuid: 'p2', reps: 5 }] }];
    const wnext = ((await q(`SELECT MAX(id) AS m FROM workout_log`))[0].m || 0) + 1;
    await dbn.dbRun(`INSERT INTO workout_log (id, user_id, date, name, exercises, created_at, updated_at, sync_state)
      VALUES (?, 1, '2026-10-01', 'New Push Session', ?, '2026-10-01T10:00:01.000Z', '2026-10-01T10:00:01.000Z', 'pending')`, [wnext, JSON.stringify(uses)]);
    const qid = await sync.enqueueWrite('PUT', '/api/workout/2026-10-01', { name: 'New Push Session', exercises: uses });
    await sync.noteQueuedLocalId(qid, wnext);
    await syncNow(); await syncNow();
    // Each "Push" by its instructions, and which of them the workout uses.
    const told = (rows, list) => ({ push: rows.map(r => r.instructions || '-').sort(), uses: list.map(x => { const e = rows.find(r => r.id === x.exercise_id); return e ? e.instructions || '-' : 'neither'; }) });
    const onServer = (await web('phone', 'GET', '/api/exercises')).filter(e => e.name === 'Push');
    const here = await q(`SELECT id, instructions FROM exercises WHERE name = 'Push'`);
    return {
      server: told(onServer, (await web('phone', 'GET', '/api/workout/2026-10-01')).workout?.exercises || []),
      phone: told(here, (await q(`SELECT exercises FROM workout_log WHERE name = 'New Push Session'`)).flatMap(r => JSON.parse(r.exercises))),
      queue: (await q(`SELECT COUNT(*) AS n FROM sync_queue`))[0].n, refused,
    };
  },

  // The same user id on a server that can't say which it is, at another
  // address: asked, never decided silently. Then: another account's
  // servers that both say who they are; a copy from before the tag.
  async ambiguousServer() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const dbn = await import('../../src/lib/db-native.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    const serverA = process.env.LT_SERVER, serverB = process.env.LT_SERVER_B, tokensB = JSON.parse(process.env.LT_TOKENS_B || '{}');
    const bUser = { id: Number(process.env.LT_B_USER) };
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await web('phone', 'POST', '/api/exercises', { name: 'A Private Lift' });
    await syncNow();
    offline(true);
    await api.saveWorkout('2026-09-01', { name: 'A Offline Session', exercises: [] });
    await api.createCardio({ date: '2026-09-01', activity: 'A Offline Row', duration_min: 10 });
    offline(false);
    const oldServer = (u) => String(u).startsWith(serverB) && /\/api\/auth\/status/.test(String(u));
    globalThis.__fetchHook = (u) => (oldServer(u)
      ? Promise.resolve(new Response(JSON.stringify({ active: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : null);
    process.env.LT_SERVER = serverB;
    platform.setAuthToken(tokensB.phone);
    localStorage.setItem('wl:userId', String(bUser.id));
    const early = await la.localDataIsThisAccount();
    let askedServer = null, askedDiscard = null;
    const ok = await la.prepareLocalAccount(bUser, {
      confirmServer: async (before, now) => { askedServer = [before === serverA.toLowerCase(), now === serverB.toLowerCase()]; return false; },
      confirm: async n => { askedDiscard = n; return true; },
    });
    await syncNow();
    globalThis.__fetchHook = null;
    const r = await realFetch(serverB + '/api/workout/2026-09-01/sessions', { headers: { Authorization: `Bearer ${tokensB.phone}` } });
    const different = {
      sameIds: bUser.id === athlete.id, early, ok, askedServer, askedDiscard,
      onB: ((await r.json()).sessions || []).map(s => s.name),
      phoneShowsA: names(await q(`SELECT name FROM exercises WHERE name = 'A Private Lift'`)),
    };
    // A copy kept by an earlier version (no tag): tagged at startup as the
    // account last signed in here, so another account doesn't get it.
    process.env.LT_SERVER = serverA;
    platform.setAuthToken(tokens.phone);
    me();
    await dbn.dbClearUserData();
    await dbn.dbRun(`DELETE FROM sync_meta WHERE key = 'account'`, []);
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Athlete Waiting' });
    offline(false);
    await dbn.dbRun(`DELETE FROM sync_meta WHERE key IN ('account', 'local_ids')`, []);
    const tagged = (await la.tagLegacyCopy?.()) ?? false;
    platform.setAuthToken(tokens.other);
    localStorage.setItem('wl:userId', process.env.LT_OTHER_USER);
    let askedCoach = null;
    const coachOk = await la.prepareLocalAccount({ id: Number(process.env.LT_OTHER_USER) }, { confirm: async n => { askedCoach = n; return false; } });
    return { different, legacy: { tagged, coachOk, askedCoach, kept: names(await q(`SELECT name FROM exercises WHERE name = 'Athlete Waiting'`)) } };
  },

  // Signing out: a setting changed just before goes up under the account,
  // the session is gone, and signing in again shows the next account's own
  // values (kept on this device) without a reload.
  async signOutIn() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const { get } = await import('svelte/store');
    const st = await import('../../src/stores/settings.js');
    const auth = await import('../../src/stores/auth.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) }, coach = Number(process.env.LT_OTHER_USER);
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    localStorage.setItem(`wl_u${coach}_forceMobileLayout`, 'true');
    // A setting the server sends back (TraceApps/cooktrace#92).
    st.exerciseDbApiKey.set('athlete-edb-late');
    await auth.logout();
    const afterSignOut = { token: platform.getAuthToken(), exerciseDb: get(st.exerciseDbApiKey) };
    platform.setAuthToken(tokens.other);
    await auth.loadAuthState();
    return {
      afterSignOut,
      athleteServer: (await web('phone', 'GET', '/api/settings')).exerciseDbApiKey ?? null,
      coachLocal: get(st.forceMobileLayout),
    };
  },

  // Disconnect, then the same account again (another address of the same
  // server) while the server can't say which it is: asked. Same server:
  // the rows go back in place. Different: they go up as new.
  async unknownSameServer() { return reconnectUnknown(true); },
  async unknownDifferentServer() { return reconnectUnknown(false); },

  // The coach signed in on this phone (the server's cookie is in the
  // phone's jar), then the athlete signs in: the athlete's data only.
  async cookieSwitch() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const { CapacitorHttp } = await import('@capacitor/core');
    const coach = { id: Number(process.env.LT_OTHER_USER) }, athlete = { id: Number(process.env.LT_PHONE_USER) };
    await web('other', 'POST', '/api/exercises', { name: 'Coach Private' });
    await web('phone', 'POST', '/api/exercises', { name: 'Athlete Own' });
    // Another host's cookie (a sign-in gate in front of the server).
    const { CapacitorCookies } = await import('@capacitor/core');
    await CapacitorCookies.setCookie({ url: 'https://gate.example', key: 'gate_session', value: 'keep-me' });
    // And a gate's cookie on the server's own host (Cloudflare Access).
    await CapacitorCookies.setCookie({ url: server, key: 'CF_Authorization', value: 'keep-me-too' });
    // Signing in as the setup screen does: the server sets its cookie.
    const login = await CapacitorHttp.post({ url: server + '/api/auth/login', headers: { 'Content-Type': 'application/json' }, data: { username: 'coach', password: 'Str0ng-Pass-77!x' } });
    platform.setAuthToken(login.data.token);
    localStorage.setItem('wl:userId', String(coach.id));
    await la.prepareLocalAccount(coach, { confirm: async () => true });
    await syncNow();
    const coachSees = names(await q(`SELECT name FROM exercises WHERE name IN ('Coach Private', 'Athlete Own') ORDER BY name`));
    // The athlete signs in on the same phone.
    platform.setAuthToken(tokens.phone);
    localStorage.setItem('wl:userId', String(athlete.id));
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow(); await syncNow();
    return {
      coachSees, athleteSees: names(await q(`SELECT name FROM exercises WHERE name IN ('Coach Private', 'Athlete Own') ORDER BY name`)),
      cookies: {
        server: await CapacitorCookies.getCookies({ url: server }),
        app: await CapacitorCookies.getCookies({ url: 'https://app.lifttrace.local' }),
        gate: await CapacitorCookies.getCookies({ url: 'https://gate.example' }),
      },
    };
  },

  // Edits made offline meet later (and earlier) edits on the web: the
  // newer edit of each field stays, on the server and on the phone.
  async newerWins() {
    me();
    const ex = await web('phone', 'POST', '/api/exercises', { name: 'NW Curl' });
    const w = (await web('phone', 'PUT', '/api/workout/2026-09-01', { name: 'NW Session', notes: 'n0', exercises: [{ uuid: 'e1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }] }] })).workout;
    await web('phone', 'PUT', '/api/body-stats/2026-09-01', { stats: { weight: 80, waist: 90 } });
    await web('phone', 'PUT', '/api/settings', { key: 'weeklyWorkoutGoal', value: 3 });
    await syncNow();
    // Offline on the phone (earlier) ...
    offline(true);
    await api.updateExercise(ex.id, { name: 'Phone Curl', category: 'arms' });
    await api.saveWorkout('2026-09-01', { id: w.id, name: 'Phone Session', notes: 'n0', exercises: [{ uuid: 'e1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }, { uuid: 's2', reps: 6 }] }] });
    await api.saveBodyStats('2026-09-01', { stats: { weight: 79, waist: 90 } });
    await fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'weeklyWorkoutGoal', value: 4 }) });
    await later(1100);
    // ... then the web, later.
    await web('phone', 'PUT', `/api/exercises/${ex.id}`, { name: 'Web Curl' });
    await web('phone', 'PUT', '/api/workout/2026-09-01', { id: w.id, name: 'Web Session', notes: 'n0', exercises: [{ uuid: 'e1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }] }] });
    await web('phone', 'PUT', '/api/body-stats/2026-09-01', { stats: { weight: 81 } });
    await web('phone', 'PUT', '/api/settings', { key: 'weeklyWorkoutGoal', value: 5 });
    offline(false);
    await syncNow(); await syncNow();
    const sw = (await web('phone', 'GET', `/api/workout/2026-09-01?id=${w.id}`)).workout;
    const server = {
      exercise: (await web('phone', 'GET', '/api/exercises')).filter(e => e.id === ex.id).map(e => `${e.name} ${e.category}`)[0],
      workout: `${sw.name} sets:${sw.exercises[0].sets.length}`,
      body: (await web('phone', 'GET', '/api/body-stats/2026-09-01')).stats?.stats,
      goal: (await web('phone', 'GET', '/api/settings')).weeklyWorkoutGoal,
    };
    const pw = (await q(`SELECT name, exercises FROM workout_log WHERE id = ?`, [w.id]))[0];
    const phone = {
      exercise: (await q(`SELECT name, category FROM exercises WHERE id = ?`, [ex.id])).map(r => `${r.name} ${r.category}`)[0],
      workout: pw ? `${pw.name} sets:${JSON.parse(pw.exercises)[0].sets.length}` : null,
      body: JSON.parse((await q(`SELECT stats FROM body_stats_log WHERE date = '2026-09-01'`))[0]?.stats || 'null'),
      goal: JSON.parse((await q(`SELECT value FROM user_settings WHERE key = 'weeklyWorkoutGoal'`))[0]?.value ?? 'null'),
    };
    // The other way round: the web first, the phone's offline edit later.
    await web('phone', 'PUT', `/api/exercises/${ex.id}`, { name: 'Web Earlier' });
    await syncNow();
    offline(true);
    await later(1100);
    await api.updateExercise(ex.id, { name: 'Phone Later' });
    offline(false);
    await syncNow(); await syncNow();
    return { server, phone, laterPhone: [(await web('phone', 'GET', `/api/exercises/${ex.id}`)).name, (await q(`SELECT name FROM exercises WHERE id = ?`, [ex.id]))[0]?.name] };
  },

  // A sync runs while a workout using a phone-only exercise is half-way
  // into the queue (queued, applied here, its row not yet noted on it).
  async queueRace() {
    const platform = await import('./platform.mjs');
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    await api.createExercise({ name: 'QR Lift' });
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.phone);
    me();
    await syncNow();
    const ex = (await q(`SELECT id FROM exercises WHERE name = 'QR Lift'`))[0];
    let release, held = false;
    const gate = new Promise(r => { release = r; });
    globalThis.__dbBefore = async (sql, params) => {
      if (!held && /^UPDATE sync_queue SET payload = \? WHERE id = \?$/.test(sql) && String(params?.[0]).includes('"localId"')) { held = true; await gate; }
    };
    const making = api.saveWorkout('2026-10-05', { new_session: true, name: 'QR Session', exercises: [{ uuid: 'q1', exercise_id: ex.id, name: 'QR Lift', sets: [] }] });
    await until(() => held, 'the write to be half-way');
    const syncing = sync.fullSync(true, true);
    await later(400);
    release();
    await making; await syncing;
    globalThis.__dbBefore = null;
    await syncNow(); await syncNow();
    const sp = (await web('phone', 'GET', '/api/exercises')).find(p => p.name === 'QR Lift');
    return {
      server: await sessionsUsing('2026-10-05', sp?.id),
      phone: names(await q(`SELECT name FROM workout_log WHERE name = 'QR Session'`)),
    };
  },

  // Made offline and then deleted, or renamed, offline: the delete and the
  // rename are newer than the create, wherever it arrives.
  async createThenEdit() {
    me();
    await syncNow();
    offline(true);
    const gone = await api.createExercise({ name: 'CT Gone' });
    const ex = await api.createExercise({ name: 'CT Gone Curl' });
    const s = (await api.saveWorkout('2026-09-05', { new_session: true, name: 'CT Gone Session', exercises: [] }));
    await later(1100);
    await api.deleteExercise(gone.id);
    await api.deleteExercise(ex.id);
    const sid = s?.workout?.id ?? s?.id;
    await fetch(`/api/workout/2026-09-05?id=${sid}`, { method: 'DELETE' });
    const kept = await api.createExercise({ name: 'CT Lift' });
    await later(1100);
    await api.updateExercise(kept.id, { name: 'CT Lift renamed' });
    offline(false);
    await syncRaw(); await syncNow();
    const { get } = await import('svelte/store');
    const sp = (await web('phone', 'GET', '/api/exercises')).filter(p => p.name.startsWith('CT')).map(p => p.name).sort();
    return {
      server: { exercises: sp, curls: (await web('phone', 'GET', '/api/exercises')).filter(e => e.name === 'CT Gone Curl').length,
        sessions: ((await web('phone', 'GET', '/api/workout/2026-09-05/sessions')).sessions || []).length },
      phone: names(await q(`SELECT name FROM exercises WHERE name LIKE 'CT%' AND deleted_at IS NULL ORDER BY name`)),
      refused: (get(sync.syncState).refused || []).map(x => x.what),
    };
  },

  // A queued change whose last step never finishes: syncs still run and
  // finish, and never make its row a second time.
  async stuckQueueWrite() {
    const platform = await import('./platform.mjs');
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    await api.createExercise({ name: 'SQ Lift' });
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.phone);
    me();
    await syncNow();
    const ex = (await q(`SELECT id FROM exercises WHERE name = 'SQ Lift'`))[0];
    let release, held = false;
    const gate = new Promise(r => { release = r; });
    globalThis.__dbBefore = async (sql, params) => {
      if (!held && /^UPDATE sync_queue SET payload = \? WHERE id = \?$/.test(sql) && String(params?.[0]).includes('"localId"')) { held = true; await gate; }
    };
    api.saveWorkout('2026-10-05', { new_session: true, name: 'SQ Session', exercises: [{ uuid: 'q1', exercise_id: ex.id, name: 'SQ Lift', sets: [] }] }).catch(() => {});
    await until(() => held, 'the write to be half-way');
    const t0 = Date.now();
    const first = await sync.fullSync(true, true);
    const second = await sync.fullSync(true, true);
    const ms = Date.now() - t0;
    const whileStuck = (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'SQ Lift').length;
    release();
    await later(300);
    globalThis.__dbBefore = null;
    await syncNow(); await syncNow();
    const sp = (await web('phone', 'GET', '/api/exercises')).find(p => p.name === 'SQ Lift');
    return {
      finished: [first.ok !== undefined, second.ok !== undefined], quick: ms < 30000, whileStuck,
      sessions: await sessionsUsing('2026-10-05', sp?.id),
      phone: names(await q(`SELECT name FROM workout_log WHERE name = 'SQ Session'`)),
    };
  },

  // Deleted offline, edited on the web later: the edit is newer, so the
  // row stays and comes back to the phone. Edited on the web first, deleted
  // offline later: the delete goes.
  async deleteVsEdit() {
    me();
    const ex = await web('phone', 'POST', '/api/exercises', { name: 'DV Curl' });
    const w = (await web('phone', 'PUT', '/api/workout/2026-09-03', { name: 'DV Session', exercises: [{ uuid: 'e1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }] }] })).workout;
    const gone = await web('phone', 'POST', '/api/exercises', { name: 'DV Gone' });
    await syncNow();
    offline(true);
    await api.deleteExercise(ex.id);
    await fetch(`/api/workout/2026-09-03?id=${w.id}`, { method: 'DELETE' });
    const phoneWhileOffline = (await q(`SELECT COUNT(*) AS n FROM exercises WHERE id = ? AND deleted_at IS NULL`, [ex.id]))[0].n;
    await later(1100);
    await web('phone', 'PUT', `/api/exercises/${ex.id}`, { name: 'DV Curl edited later' });
    await web('phone', 'PUT', '/api/workout/2026-09-03', { id: w.id, name: 'DV Session', exercises: [{ uuid: 'e1', name: 'Squat', sets: [{ uuid: 's1', reps: 5 }, { uuid: 's2', reps: 7 }] }] });
    offline(false);
    await syncRaw();
    await syncNow();
    // Every refusal the app reports, from whichever sync sent it.
    const { get } = await import('svelte/store');
    const reported = [...new Set((get(sync.syncState).refused || []).map(x => x.what))].sort();
    // The other way: edited on the web first, then deleted offline.
    await web('phone', 'PUT', `/api/exercises/${gone.id}`, { name: 'DV Gone edited first' });
    await syncNow();
    offline(true);
    await later(1100);
    await api.deleteExercise(gone.id);
    offline(false);
    await syncNow(); await syncNow();
    const sp = await web('phone', 'GET', '/api/exercises');
    const sw = ((await web('phone', 'GET', '/api/workout/2026-09-03/sessions')).sessions || []).map(s => `${s.name} sets:${s.exercises[0]?.sets?.length}`);
    return {
      phoneWhileOffline,
      refused: reported,
      server: {
        exercises: names(sp).filter(n => n.startsWith('DV')).sort(),
        sessions: sw,
      },
      phone: {
        exercises: names(await q(`SELECT name FROM exercises WHERE name LIKE 'DV%' AND deleted_at IS NULL ORDER BY name`)),
        sessions: (await q(`SELECT name, exercises FROM workout_log WHERE date = '2026-09-03' AND deleted_at IS NULL`)).map(s => `${s.name} sets:${JSON.parse(s.exercises)[0]?.sets?.length}`),
      },
    };
  },

  // Signing out with no connection: signed out at once, the sign-in screen
  // even on a relaunch with no connection, and the account's queued
  // changes wait for its own next sign-in.
  async logoutOffline() {
    const platform = await import('./platform.mjs');
    const la = await import('../../src/lib/local-account.js');
    const { get } = await import('svelte/store');
    const auth = await import('../../src/stores/auth.js');
    const athlete = { id: Number(process.env.LT_PHONE_USER) };
    me();
    await auth.loadAuthState();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    offline(true);
    await api.createExercise({ name: 'Queued Before Sign Out' });
    const t0 = Date.now();
    await auth.logout();
    const ms = Date.now() - t0;
    const queue = (await q(`SELECT payload FROM sync_queue`)).map(r => JSON.parse(r.payload).path);
    const right = { token: platform.getAuthToken(), user: get(auth.currentUser), quick: ms < 3000 };
    // Opened again with no connection.
    await auth.loadAuthState();
    const relaunch = { mgmt: get(auth.userMgmtActive), user: get(auth.currentUser) };
    // The connection comes back: nothing goes up for a signed-out account.
    offline(false);
    const sync1 = await syncRaw();
    const serverWhileOut = (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Queued Before Sign Out').length;
    // The athlete signs in again: it goes up then.
    platform.setAuthToken(tokens.phone);
    me();
    await la.prepareLocalAccount(athlete, { confirm: async () => true });
    await syncNow();
    return {
      queue, right, relaunch, sync1: sync1.reason ?? null, serverWhileOut,
      afterSignIn: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Queued Before Sign Out').length,
    };
  },

  // A workout using a phone-only exercise saved while a sync is
  // creating that exercise on the server: made once.
  async createDuringFlush() {
    const platform = await import('./platform.mjs');
    const srv = process.env.LT_SERVER;
    process.env.LT_SERVER = '';
    platform.setAuthToken(null);
    await api.createExercise({ name: 'Race Lift' });
    process.env.LT_SERVER = srv;
    platform.setAuthToken(tokens.phone);
    me();
    await syncNow();
    const ex = (await q(`SELECT id FROM exercises WHERE name = 'Race Lift'`))[0];
    let release, entered = false;
    const held = new Promise(r => { release = r; });
    globalThis.__httpHook = async (method, o) => {
      if (method === 'POST' && /\/api\/exercises$/.test(o.url) && !entered) { entered = true; await held; }
      return null;
    };
    await api.updateExercise(ex.id, { name: 'Race Lift renamed' });
    const first = sync.fullSync(true, true);
    await until(() => entered, 'the exercise to be on its way up');
    await api.saveWorkout('2026-10-05', { new_session: true, name: 'Race Session', exercises: [{ uuid: 'r1', exercise_id: ex.id, name: 'Race Lift', sets: [] }] });
    release();
    await first;
    globalThis.__httpHook = null;
    await syncNow(); await syncNow();
    const sp = (await web('phone', 'GET', '/api/exercises')).filter(p => p.name.startsWith('Race Lift'));
    return {
      lifts: sp.map(p => p.name),
      sessions: await sessionsUsing('2026-10-05', sp[0]?.id),
      phoneSessions: names(await q(`SELECT name FROM workout_log WHERE name = 'Race Session'`)),
    };
  },
};

async function reconnectUnknown(answer) {
  const platform = await import('./platform.mjs');
  const la = await import('../../src/lib/local-account.js');
  const athlete = { id: Number(process.env.LT_PHONE_USER) };
  await web('phone', 'POST', '/api/exercises', { name: 'Q Lift' });
  await web('phone', 'PUT', '/api/workout/2026-08-01', { name: 'Q Session', exercises: [] });
  me();
  await la.prepareLocalAccount(athlete, { confirm: async () => true });
  await syncNow();
  await la.settleQueuedChanges('disconnect', { ask: async () => true });
  await la.setLocalOwner();
  // Back at another address of the same server, which (an older build, or
  // its status not answering) reports no instance id.
  const other = process.env.LT_SERVER.replace('127.0.0.1', 'localhost');
  globalThis.__fetchHook = (u) => (String(u).startsWith(other) && /\/api\/auth\/status/.test(String(u))
    ? Promise.resolve(new Response(JSON.stringify({ active: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })) : null);
  process.env.LT_SERVER = other;
  platform.setAuthToken(tokens.phone);
  me();
  const asked = [];
  const confirmServer = async (before, now) => { asked.push([before.includes('127.0.0.1'), now.includes('localhost')]); return answer; };
  const { countLocalData, uploadLocalToServer } = await import('../../src/lib/migrate.js');
  const counts = await countLocalData({ confirmServer });
  const sum = await uploadLocalToServer({ confirmServer });
  await la.claimForServer(other, athlete.id, { clear: false, confirmServer });
  await syncNow(); await syncNow();
  globalThis.__fetchHook = null;
  const sessions = ((await web('phone', 'GET', '/api/workout/2026-08-01/sessions')).sessions || []).map(s => s.name);
  return {
    asked, counts: { w: counts.workouts, e: counts.customExercises }, uploaded: { w: sum.success.workouts, e: sum.success.customExercises },
    server: { sessions, lifts: (await web('phone', 'GET', '/api/exercises')).filter(p => p.name === 'Q Lift').length },
    phone: { sessions: names(await q(`SELECT name FROM workout_log ORDER BY name`)), lifts: (await q(`SELECT COUNT(*) AS n FROM exercises WHERE name = 'Q Lift'`))[0].n },
  };
}

const name = process.argv[2];
const out = await scenarios[name]();
console.log(JSON.stringify(out));
process.exit(0);
