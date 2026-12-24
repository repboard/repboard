/**
 * Logging a set from the API into a workout with sets still to do (issue
 * #140), against the real server on a scratch database, with a local webhook
 * receiver.
 *
 * The report: Home Assistant times planche-lean holds on a Wii Fit board and
 * logs them with POST /api/v1/workouts/:date/sets, and the logged sets went
 * after the planned ones (three planned, three logged: six).
 *
 * Now log_set fills the next planned set still to do in an unfinished
 * workout. A plain workout gets its sets exactly as before.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const serverRequire = createRequire(new URL('../server/package.json', import.meta.url));
let ready = false;
try { const D = serverRequire('better-sqlite3'); new D(':memory:').close(); ready = true; } catch { /* server packages missing: skip */ }
const opts = { skip: !ready && 'server packages missing' };

const freePort = () => new Promise((res) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanEnv = () => {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'SystemRoot', 'NODE_OPTIONS'];
  return Object.fromEntries(keep.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]]));
};
const PW = 'Str0ng-Pass-77!x';
const JWT_SECRET = 'log-set-planned-test-0123456789abcdef';

let proc = null, base = null, dir = null, receiver = null, secret = null;
const deliveries = [];
const tok = {};      // session tokens by user
const api = {};      // API tokens by user
const ex = {};       // exercises by key

async function call(auth, method, path, body) {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const r = await fetch(base + path, { method, headers, body: body == null ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch {
    const line = text.split('\n').filter(l => l.startsWith('data:')).pop();
    try { data = JSON.parse(line.slice(5)); } catch { data = text; }
  }
  return { status: r.status, data };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 300)}`); return r.data; };
const app = (method, path, body, who = 'surf') => ok(tok[who], method, path, body);
const rest = (method, path, body, who = 'surf') => call(api[who], method, `/api/v1${path}`, body);
const logSet = async (date, body, who = 'surf') => { const r = await rest('POST', `/workouts/${date}/sets`, body, who); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
let rpc = 0;
async function mcp(name, args, who = 'surf') {
  const r = await call(api[who], 'POST', '/api/mcp', { jsonrpc: '2.0', id: ++rpc, method: 'tools/call', params: { name, arguments: args } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.result;
}
const sessions = async (date, who = 'surf') => (await app('GET', `/api/workout/${date}/sessions`, null, who)).sessions;
const setsOf = (w, exerciseId) => (w.exercises.find(e => e.exercise_id === exerciseId)?.sets || []);
// Deliveries `fn` caused; delivery is fire-and-forget, so wait for quiet.
async function sent(fn) {
  const from = deliveries.length;
  const out = await fn();
  let last = -1;
  for (let i = 0; i < 40 && deliveries.length !== last; i++) { last = deliveries.length; await sleep(150); }
  return { out, events: deliveries.slice(from) };
}
const DAY = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const holds = (n, sec = 30) => Array.from({ length: n }, () => ({ weight: 0, reps: 0, duration_sec: sec, completed: false, notes: '' }));
// A workout with three holds to do, as the Diary saves one.
const plan = async (date, body = {}) => (await app('PUT', `/api/workout/${date}`, {
  name: 'Day A', exercises: [{ exercise_id: ex.planche, exercise_name: 'Planche Lean', set_type: 'time', sets: holds(3) }], ...body,
})).workout;

test.before(async () => {
  if (!ready) return;
  dir = mkdtempSync(join(tmpdir(), 'rb-log-set-'));
  const hookPort = await freePort();
  receiver = createHttpServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const env = JSON.parse(raw);
      const signed = !!secret && req.headers['x-lifttrace-signature'] === `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
      deliveries.push({ event: env.event, data: env.data, signed });
      res.writeHead(200).end('ok');
    });
  });
  await new Promise((r) => receiver.listen(hookPort, '127.0.0.1', r));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ['index.js'], {
    cwd: fileURLToPath(new URL('../server/', import.meta.url)),
    env: {
      ...cleanEnv(), TZ: 'UTC', PORT: String(port), DB_PATH: join(dir, 'lt.db'), UPLOADS_PATH: join(dir, 'uploads'),
      BACKUPS_PATH: join(dir, 'backups'), JWT_SECRET, INSECURE_COOKIES: '1', NODE_ENV: 'test', LOG_LEVEL: 'error', UPDATE_CHECK: 'off',
      MCP_ENABLED: '1', MCP_WRITE_ENABLED: '1', PUBLIC_API_ENABLED: '1', PUBLIC_API_WRITE_ENABLED: '1',
      WEBHOOKS_ENABLED: '1', ALLOW_PRIVATE_WEBHOOK_URLS: '1', API_RATE_LIMIT_PER_MIN: '5000',
    },
    stdio: ['ignore', 'ignore', process.env.SRV_LOG ? 'inherit' : 'ignore'],
  });
  for (let i = 0; i < 300; i++) {
    if (proc.exitCode != null) throw new Error('server exited at startup');
    try { if ((await fetch(base + '/api/auth/status')).ok) break; } catch { /* not up yet */ }
    await sleep(100);
  }
  // The reporter: an admin, so it may hold API tokens.
  tok.surf = (await ok(null, 'POST', '/api/auth/register', { username: 'surf', password: PW, full_name: 'Surf Bytes' })).token;
  for (const who of ['surf']) {
    api[who] = (await app('POST', '/api/admin/api-tokens', { name: 'Home Assistant', scopes: ['mcp:read', 'mcp:write'], password: PW }, who)).raw;
    assert.ok(api[who]);
  }
  secret = (await app('POST', '/api/webhooks', { url: `http://127.0.0.1:${hookPort}/hook`, events: ['pr.set', 'workout.completed'] })).secret;
  const mk = async (key, name, set_type) => { ex[key] = (await app('POST', '/api/exercises', { name, set_type })).id; };
  await mk('planche', 'Planche Lean', 'time');
  await mk('dips', 'Ring Dips', 'reps');
  await mk('hip', 'Hip Opener', 'reps');
});

test.after(async () => {
  if (proc) { const p = proc; proc = null; await new Promise((r) => { if (p.exitCode != null || p.signalCode != null) return r(); p.once('exit', r); p.kill(); }); }
  if (receiver) await new Promise((r) => receiver.close(r));
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('the "six sets" case: a workout planned in the app gets the logged holds in its planned sets', opts, async () => {
  const D = DAY(10);
  await plan(D);
  for (const sec of [31, 28, 25]) await logSet(D, { exercise_id: ex.planche, duration_sec: sec });
  const day = (await sessions(D))[0];
  assert.deepEqual(setsOf(day, ex.planche).map(s => [s.duration_sec, s.completed]), [[31, true], [28, true], [25, true]], 'three sets, not six');
  await app('DELETE', `/api/workout/${D}`);
});

test('a plain workout gets its sets exactly as before', opts, async () => {
  const D = DAY(11);
  const a = await logSet(D, { exercise_id: ex.hip, reps: 10 });
  const b = await logSet(D, { exercise_id: String(ex.hip), reps: 8, weight: 5, rpe: 7 });
  assert.equal(a.filled_planned_set, false);
  const day = (await sessions(D))[0];
  assert.equal(day.exercises.length, 1, 'an id sent as text is the same exercise');
  assert.deepEqual(setsOf(day, ex.hip).map(({ uuid, ...s }) => s), [
    { reps: 10, weight: 0, completed: true, warmup: false, rpe: null },
    { reps: 8, weight: 5, completed: true, warmup: false, rpe: 7 },
  ]);
  assert.equal(b.sets_on_exercise, 2);
  // A finished workout's unticked sets are skipped, not to do: added after.
  await app('PUT', `/api/workout/${D}`, { ...day, exercises: day.exercises.map(e => ({ ...e, sets: [...e.sets, { weight: 0, reps: 10, completed: false }] })), completed: true });
  const c = await logSet(D, { exercise_id: ex.hip, reps: 12 });
  assert.deepEqual([c.filled_planned_set, c.sets_on_exercise], [false, 4]);
  // A set sent as not done is added, never filling one.
  const D2 = DAY(12);
  await app('PUT', `/api/workout/${D2}`, { exercises: [{ exercise_id: ex.hip, exercise_name: 'Hip Opener', sets: [{ reps: 10, weight: 0, completed: false }] }] });
  const d = await logSet(D2, { exercise_id: ex.hip, reps: 9, completed: false });
  assert.deepEqual([d.filled_planned_set, d.sets_on_exercise], [false, 2]);
  await app('DELETE', `/api/workout/${D}`);
  await app('DELETE', `/api/workout/${D2}`);
});

test('a day with two workouts: a set goes to the one that plans it, then the first; workout_id names one', opts, async () => {
  const D = DAY(13);
  const mobility = (await app('PUT', `/api/workout/${D}`, { name: 'Mobility', exercises: [{ exercise_id: ex.hip, exercise_name: 'Hip Opener', sets: [{ reps: 10, weight: 0, completed: true }] }] })).workout;
  const w = await plan(D, { new_session: true });
  assert.notEqual(w.id, mobility.id);
  assert.equal((await logSet(D, { exercise_id: ex.planche, duration_sec: 33 })).workout_id, w.id, 'planned there');
  assert.equal((await logSet(D, { exercise_id: ex.dips, reps: 8 })).workout_id, mobility.id, 'planned nowhere: the first');
  assert.equal((await logSet(D, { exercise_id: ex.dips, reps: 8, workout_id: w.id })).workout_id, w.id, 'workout_id names one');
  const bad = await rest('POST', `/workouts/${D}/sets`, { exercise_id: ex.hip, reps: 10, workout_id: 999999 });
  assert.equal(bad.status, 400);
  // Finished, its unticked holds are skipped, not to do.
  const now = (await app('GET', `/api/workout/${D}?id=${w.id}`)).workout;
  await app('PUT', `/api/workout/${D}`, { ...now, id: w.id, completed: true });
  assert.equal((await logSet(D, { exercise_id: ex.planche, duration_sec: 20 })).workout_id, mobility.id);
  for (const x of await sessions(D)) await app('DELETE', `/api/workout/${D}?id=${x.id}`);
});

test('MCP: log_set takes workout_id, and only a token that may write has it', opts, async () => {
  const tools = async (t) => (await call(t, 'POST', '/api/mcp', { jsonrpc: '2.0', id: ++rpc, method: 'tools/list', params: {} })).data.result.tools;
  const listed = await tools(api.surf);
  assert.ok(listed.find(x => x.name === 'log_set').inputSchema.properties.workout_id);
  assert.deepEqual(listed.map(x => x.name).filter(n => /program/.test(n)), [], 'no program tools');
  const readOnly = (await app('POST', '/api/admin/api-tokens', { name: 'ro', scopes: ['mcp:read'], password: PW })).raw;
  assert.ok(!(await tools(readOnly)).some(x => x.name === 'log_set'));
  const D = DAY(17);
  assert.equal((await call(readOnly, 'POST', `/api/v1/workouts/${D}/sets`, { exercise_id: ex.hip, reps: 5 })).status, 403);
  assert.equal((await call(null, 'POST', `/api/v1/workouts/${D}/sets`, { exercise_id: ex.hip, reps: 5 })).status, 401);
  const w = await plan(D);
  const logged = await mcp('log_set', { exercise_id: ex.planche, date: D, workout_id: w.id, duration_sec: 30 });
  const out = logged.structuredContent ?? JSON.parse(logged.content[0].text);
  assert.deepEqual([out.workout_id, out.filled_planned_set], [w.id, true]);
  await app('DELETE', `/api/workout/${D}`);
});

test('pr.set: a hold that fills a planned set and beats the record sends one; a shorter one sends none', opts, async () => {
  const D = DAY(18);
  const w = await plan(D);
  const first = await sent(() => logSet(D, { exercise_id: ex.planche, duration_sec: 90 }));
  const prs = first.events.filter(e => e.event === 'pr.set');
  assert.equal(prs.length, 1);
  assert.ok(prs[0].signed);
  assert.deepEqual([Number(prs[0].data.exercise_id), prs[0].data.date], [ex.planche, D]);
  const second = await sent(() => logSet(D, { exercise_id: ex.planche, duration_sec: 10 }));
  assert.equal(second.events.filter(e => e.event === 'pr.set').length, 0);
  // A planned weighted set filled without a weight sent keeps the planned
  // weight, and that can be a record.
  const E = DAY(19);
  await app('PUT', `/api/workout/${E}`, { exercises: [
    { exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [{ weight: 40, reps: 5, completed: false }] }] });
  const weighted = await sent(() => logSet(E, { exercise_id: ex.dips, reps: 5 }));
  assert.equal(weighted.out.logged_set.weight, 40);
  assert.equal(weighted.events.filter(e => e.event === 'pr.set').length, 1);
  for (const d of [D, E]) for (const x of await sessions(d)) await app('DELETE', `/api/workout/${d}?id=${x.id}`);
  assert.ok(w.id);
});

test('a phone gets the planned workout and the filled sets by sync, and its saves keep them', opts, async () => {
  const D = DAY(20);
  const since = new Date(Date.now() - 1000).toISOString();
  const w = await plan(D);
  await logSet(D, { exercise_id: ex.planche, duration_sec: 29 });
  const pull = await app('GET', `/api/sync/pull?since=${encodeURIComponent(since)}`);
  const row = pull.workout_log.find(r => r.id === w.id);
  assert.ok(row, 'pulled');
  const exs = typeof row.exercises === 'string' ? JSON.parse(row.exercises) : row.exercises;
  assert.ok(exs.every(e => e.uuid && e.sets.every(s => s.uuid)), 'every exercise and set has an id');
  assert.deepEqual(exs[0].sets.map(s => [s.duration_sec, s.completed]), [[29, true], [30, false], [30, false]]);
  // The app (1.4.0 and later) ticks the next set, saying what it changed:
  // the hold filled on the server stays, nothing doubles.
  const shown = (await app('GET', `/api/workout/${D}?id=${w.id}`)).workout;
  const ticked = shown.exercises.map((e, i) => (i ? e : { ...e, sets: e.sets.map((s, j) => (j === 1 ? { ...s, duration_sec: 27, completed: true } : s)) }));
  await app('PUT', `/api/workout/${D}`, { ...shown, id: w.id, exercises: ticked,
    changed_uuids: { exercises: [ticked[0].uuid], sets: { [ticked[0].uuid]: [ticked[0].sets[1].uuid] } } });
  // An older app (no changed_uuids) saving its copy from before the fill,
  // with the third hold ticked: both stay.
  const fromBefore = { ...shown, id: w.id, exercises: exs.map((e, i) => (i ? e : { ...e, sets: e.sets.map((s, j) => (j === 0 ? { ...s, duration_sec: 30, completed: false, completedAt: undefined } : j === 1 ? { ...s, duration_sec: 27, completed: true } : s)) })) };
  await app('PUT', `/api/workout/${D}`, fromBefore);
  assert.deepEqual(setsOf((await sessions(D))[0], ex.planche).map(s => [s.duration_sec, s.completed]), [[29, true], [27, true], [30, false]], 'the filled hold is not unticked');
  // A phone's sync push of an older copy (edited before these): nothing
  // doubles, nothing goes back.
  const older = new Date(Date.now() - 60000).toISOString().replace('T', ' ').slice(0, 19);
  await app('POST', '/api/sync/push', { workout_log: [{ ...row, server_id: row.id, client_id: 77, exercises: exs, updated_at: older }] });
  const after = (await sessions(D));
  assert.equal(after.length, 1);
  assert.deepEqual(setsOf(after[0], ex.planche).map(s => [s.duration_sec, s.completed]), [[29, true], [27, true], [30, false]]);
  await app('DELETE', `/api/workout/${D}`);
});
