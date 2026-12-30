/**
 * Tidying the log, against the real server on a scratch database: a workout
 * logged through MCP or the REST API is finished once nothing in it waits,
 * and POST /api/exercises/:id/merge makes one exercise of two.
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
import { mergeSuggestions, moveSetting } from '../src/lib/merge-exercise.js';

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
const JWT_SECRET = 'tidy-log-test-aaaaaaaaaaa-0123456789abcdef';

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

test.before(async () => {
  if (!ready) return;
  dir = mkdtempSync(join(tmpdir(), 'rb-tidy-'));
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
  await mk('snatch', 'Test Snatch', 'reps');
  await mk('power', 'Test Power Snatch', 'reps');
});

test.after(async () => {
  if (proc) { const p = proc; proc = null; await new Promise((r) => { if (p.exitCode != null || p.signalCode != null) return r(); p.once('exit', r); p.kill(); }); }
  if (receiver) await new Promise((r) => receiver.close(r));
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const done = (weight, reps, more = {}) => ({ weight, reps, completed: true, ...more });
const save = async (date, exercises, more = {}) => (await app('PUT', `/api/workout/${date}`, { exercises, ...more })).workout;
const numbers = (sets) => sets.map(s => [s.weight, s.reps]);
const record = async (id) => (await rest('GET', '/records')).data.records.find(r => Number(r.exercise_id) === id);

const wod = async (args) => { const r = await mcp('log_wod', args); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const set = async (args) => { const r = await mcp('log_set', args); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const finished = async (date) => (await sessions(date)).map(w => !!w.completed);

test('a day logged by an assistant is finished, whatever it logs and in any order', opts, async () => {
  const A = DAY(-20), B = DAY(-21), C = DAY(-22);
  await set({ date: A, exercise_id: ex.dips, reps: 5, weight: 40 });
  assert.deepEqual(await finished(A), [true]);
  await set({ date: A, exercise_id: ex.dips, reps: 5, weight: 50 });
  await wod({ date: A, name: 'Fran', time: '4:32', scaling: 'rx' });
  assert.deepEqual(await finished(A), [true]);
  assert.deepEqual(numbers(setsOf((await sessions(A))[0], ex.dips)), [[40, 5], [50, 5]]);
  await wod({ date: B, name: 'Fran', time: '4:40' });
  assert.deepEqual(await finished(B), [true]);
  assert.equal((await rest('POST', `/workouts/${C}/sets`, { exercise_id: ex.dips, reps: 5 })).status, 200);
  assert.deepEqual(await finished(C), [true]);
  for (const d of [A, B, C]) await app('DELETE', `/api/workout/${d}`);
});

test('a workout with something still to do stays open until it is done', opts, async () => {
  const D = DAY(-23);
  await wod({ date: D, name: 'Fran' });
  assert.deepEqual(await finished(D), [false], 'a WOD with no score is a plan');
  await set({ date: D, exercise_id: ex.dips, reps: 5 });
  assert.deepEqual(await finished(D), [false]);
  await wod({ date: D, name: 'Fran', time: '5:00' });
  assert.deepEqual(await finished(D), [true]);
  await app('DELETE', `/api/workout/${D}`);

  const E = DAY(-24);
  await save(E, [{ exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [{ weight: 20, reps: 5, completed: false }, { weight: 30, reps: 5, completed: false }] }]);
  await set({ date: E, exercise_id: ex.dips, reps: 5 });
  assert.deepEqual(await finished(E), [false]);
  await set({ date: E, exercise_id: ex.dips, reps: 5 });
  assert.deepEqual(await finished(E), [true]);
  await app('DELETE', `/api/workout/${E}`);

  const F = DAY(-25);
  await save(F, [{ exercise_id: ex.power, exercise_name: 'Test Power Snatch', planned: true, sets: [{ weight: 0, reps: 10, completed: false }] }]);
  await set({ date: F, exercise_id: ex.dips, reps: 5 });
  assert.deepEqual(await finished(F), [false], 'a planned lift is waiting');
  await app('DELETE', `/api/workout/${F}`);
});

test('logging through a tool sends no workout.completed, saving in the app does', opts, async () => {
  const D = DAY(-26);
  const a = await sent(() => set({ date: D, exercise_id: ex.dips, reps: 5 }));
  assert.equal(a.events.filter(e => e.event === 'workout.completed').length, 0);
  await app('DELETE', `/api/workout/${D}`);
  const b = await sent(() => save(D, [{ exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(1, 5)] }], { completed: 1 }));
  assert.equal(b.events.filter(e => e.event === 'workout.completed').length, 1);
  await app('DELETE', `/api/workout/${D}`);
});

test('an open workout counts towards how often and when an exercise was last done', opts, async () => {
  const D = DAY(-27);
  await save(D, [{ exercise_id: ex.power, exercise_name: 'Test Power Snatch', sets: [done(0, 10)] }]);
  assert.deepEqual((await app('GET', '/api/exercises/usage'))[ex.power], { count: 1, last_date: D });
  await app('DELETE', `/api/workout/${D}`);
});

const merge = (from, into, auth = tok.surf) => call(auth, 'POST', `/api/exercises/${from}/merge`, { into });

test('two names for one lift become one, with one history and one set of records', opts, async () => {
  const A = DAY(-30), B = DAY(-31), C = DAY(-32);
  const old = (await app('POST', '/api/exercises', { name: 'Old Thruster', load_type: 'paired', tips: 'x' })).id;
  const keep = (await app('POST', '/api/exercises', { name: 'New Thruster' })).id;
  const w = await save(A, [
    { exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(10, 5)] },
    { exercise_id: old, exercise_name: 'Old Thruster', superset_id: 's1', sets: [done(40, 5, { rpe: 8, notes: 'heavy' }), done(45, 3)] },
  ], { name: 'Morning', notes: 'keep me', completed: 1 });
  await save(B, [{ exercise_name: 'old thruster', sets: [done(50, 1)] }]);
  await save(C, [{ exercise_id: keep, exercise_name: 'New Thruster', sets: [done(42.5, 1)] }]);
  const volumeBefore = JSON.stringify(await app('GET', `/api/stats/volume?start=${C}&end=${A}`));

  const r = await merge(old, keep);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { ok: true, workouts: 2, removed: true, into: { id: keep, name: 'New Thruster' } });

  const after = (await sessions(A))[0];
  assert.deepEqual([after.name, after.notes, !!after.completed, after.id], ['Morning', 'keep me', true, w.id]);
  assert.deepEqual(after.exercises.map(e => [e.exercise_id, e.exercise_name]), [[ex.dips, 'Ring Dips'], [keep, 'New Thruster']]);
  assert.equal(after.exercises[1].superset_id, 's1');
  assert.deepEqual(numbers(after.exercises[1].sets), [[40, 5], [45, 3]]);
  assert.deepEqual([after.exercises[1].sets[0].rpe, after.exercises[1].sets[0].notes], [8, 'heavy']);
  assert.equal(setsOf((await sessions(B))[0], keep).length, 1, 'the one saved by name went too');
  assert.equal(JSON.stringify(await app('GET', `/api/stats/volume?start=${C}&end=${A}`)), volumeBefore, 'the weight lifted is what it was');
  const rec = await record(keep);
  assert.equal(rec.maxWeight, 50);
  assert.equal((await app('GET', `/api/workout/history/${keep}`)).length, 3);
  assert.equal((await app('GET', '/api/exercises')).some(e => e.id === old), false);

  // A copy from before the merge, saved by an app that doesn't say what it changed.
  await app('PUT', `/api/workout/${A}`, { ...w, id: w.id });
  assert.deepEqual((await sessions(A))[0].exercises.map(e => e.exercise_id), [ex.dips, keep]);
  for (const d of [A, B, C]) await app('DELETE', `/api/workout/${d}`);
});

test('a merge into itself, into nothing or of nothing is refused and changes nothing', opts, async () => {
  const D = DAY(-33);
  await save(D, [{ exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(10, 5)] }]);
  assert.equal((await merge(ex.dips, ex.dips)).status, 400);
  assert.equal((await merge(ex.dips, 99999999)).status, 404);
  assert.equal((await merge(99999999, ex.dips)).status, 404);
  assert.equal((await merge(ex.dips, 'abc')).status, 404);
  assert.equal((await merge(ex.dips, ex.snatch, null)).status, 401);
  assert.deepEqual((await sessions(D))[0].exercises.map(e => e.exercise_id), [ex.dips]);
  assert.ok((await app('GET', '/api/exercises')).some(e => e.id === ex.dips));
  await app('DELETE', `/api/workout/${D}`);
});

test('another account\'s exercises and workouts are out of reach', opts, async () => {
  const D = DAY(-34);
  await app('POST', '/api/auth/register', { username: 'other', password: PW, full_name: 'Other', role: 'member' });
  tok.other = (await ok(null, 'POST', '/api/auth/login', { username: 'other', password: PW })).token;
  const theirs = (await app('POST', '/api/exercises', { name: 'Their Lift' }, 'other')).id;
  await app('PUT', `/api/workout/${D}`, { exercises: [{ exercise_id: theirs, exercise_name: 'Their Lift', sets: [done(60, 1)] }] }, 'other');
  assert.equal((await merge(theirs, ex.dips)).status, 404);
  assert.equal((await merge(ex.dips, theirs)).status, 404);
  assert.deepEqual((await sessions(D, 'other'))[0].exercises.map(e => e.exercise_id), [theirs]);
});

test('likely matches: the same words first, then gym names, never the exercise itself', () => {
  const lib = ['Toes to Bar', 'Thruster', 'Dumbbell Thruster', 'Hang Power Clean', 'Power Clean', 'Dumbbell Snatch', 'Barbell Bench Press - Medium Grip', 'Pushups'].map((name, i) => ({ id: i + 1, name }));
  const first = (name) => mergeSuggestions({ id: 99, name }, lib)[0]?.name;
  assert.equal(first('Toes to bar'), 'Toes to Bar');
  assert.equal(first('Barbell Hang Power Clean'), 'Hang Power Clean');
  assert.equal(first('dumbbell snatch'), 'Dumbbell Snatch');
  assert.equal(first('Thrusters'), 'Thruster');
  assert.equal(first('Bench Press'), 'Barbell Bench Press - Medium Grip');
  assert.equal(first('Qzx'), undefined);
  assert.ok(!mergeSuggestions(lib[1], lib).includes(lib[1]));
});

test('settings kept per exercise move, and never replace the kept one\'s', () => {
  assert.deepEqual(moveSetting([1, 2], 1, 3), [2, 3]);
  assert.deepEqual(moveSetting([1, 3], 1, 3), [3]);
  assert.deepEqual(moveSetting({ 1: 'paired', 2: 'x' }, 1, 3), { 2: 'x', 3: 'paired' });
  assert.deepEqual(moveSetting({ 1: 'paired', 3: 'y' }, 1, 3), { 3: 'y' });
  const same = { 2: 'x' };
  assert.equal(moveSetting(same, 1, 3), same);
});
