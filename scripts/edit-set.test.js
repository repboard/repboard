/**
 * Correcting what is logged, over MCP, against the real server on a scratch
 * database with a local webhook receiver: edit_set changes one set's
 * numbers, move_exercise files a day's lift under another exercise.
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
const JWT_SECRET = 'edit-set-test-aaaaaaaaaaa-0123456789abcdef';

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
  dir = mkdtempSync(join(tmpdir(), 'rb-edit-set-'));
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
const edit = async (args) => { const r = await mcp('edit_set', args); return r.isError ? r.content[0].text : r.structuredContent; };
const move = async (args) => { const r = await mcp('move_exercise', args); return r.isError ? r.content[0].text : r.structuredContent; };
const numbers = (sets) => sets.map(s => [s.weight, s.reps]);
const record = async (id) => (await rest('GET', '/records')).data.records.find(r => Number(r.exercise_id) === id);

test('a single that was really a triple is corrected, and the records follow', opts, async () => {
  const D = DAY(-3);
  // Its own record alert is out before the correction's are counted.
  await sent(() => save(D, [{ exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(87.5, 1)] }]));
  const r = await sent(() => edit({ date: D, exercise_id: ex.dips, reps: 3 }));
  assert.deepEqual([r.out.set, r.out.before.reps, r.out.after.reps, r.out.after.weight], [1, 1, 3, 87.5]);
  const w = (await sessions(D))[0];
  assert.deepEqual(numbers(setsOf(w, ex.dips)), [[87.5, 3]]);
  assert.equal(setsOf(w, ex.dips)[0].completed, true);
  const rec = await record(ex.dips);
  assert.equal(rec.repMax['3'].weight, 87.5);
  assert.equal(rec.single, null);
  assert.equal(r.events.filter(e => e.event === 'pr.set').length, 1, 'a better estimate is a record');
  await app('DELETE', `/api/workout/${D}`);
});

test('one set of several changes by its number, and nothing else does', opts, async () => {
  const D = DAY(-4);
  const w = await save(D, [
    { exercise_id: ex.snatch, exercise_name: 'Test Snatch', sets: [done(30, 1)] },
    { exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(20, 5, { rpe: 8 }), done(25, 5), done(30, 5, { notes: 'last' })] },
  ]);
  assert.match(await edit({ date: D, exercise_id: ex.dips, reps: 4 }), /which set.*1: 20 x 5 reps, 2: 25 x 5 reps, 3: 30 x 5 reps/);
  assert.match(await edit({ date: D, exercise_id: ex.dips, set: 4, reps: 4 }), /no set 4/);
  assert.match(await edit({ date: D, exercise_id: ex.dips, set: 3 }), /what to change/);
  assert.match(await edit({ date: D, exercise_id: ex.dips, set: 3, duration_sec: 30 }), /send reps instead of duration_sec/);
  await edit({ date: D, exercise_id: ex.dips, set: 3, weight: 32.5, reps: 4 });
  const after = (await sessions(D))[0];
  assert.equal(after.id, w.id);
  assert.deepEqual(numbers(setsOf(after, ex.dips)), [[20, 5], [25, 5], [32.5, 4]]);
  assert.deepEqual([setsOf(after, ex.dips)[0].rpe, setsOf(after, ex.dips)[2].notes], [8, 'last']);
  assert.deepEqual(numbers(setsOf(after, ex.snatch)), [[30, 1]]);
  await app('DELETE', `/api/workout/${D}`);
});

test('reps split left and right, and a hold per side, take the new number', opts, async () => {
  const D = DAY(-5);
  await save(D, [
    { exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(10, 6, { reps_l: 6, reps_r: 7 })] },
    { exercise_id: ex.planche, exercise_name: 'Planche Lean', set_type: 'time', sets: [done(0, 0, { duration_sec: 20, duration_l_sec: 20, duration_r_sec: 25 })] },
  ]);
  await edit({ date: D, exercise_id: ex.dips, reps: 9 });
  await edit({ date: D, exercise_id: ex.planche, duration_sec: 40 });
  const { exercises } = (await mcp('get_workout', { date: D })).structuredContent;
  assert.equal(exercises[0].sets[0].reps, 9);
  assert.equal(exercises[1].sets[0].duration_sec, 40);
  assert.equal(exercises[1].sets[0].duration_l_sec, undefined);
  await app('DELETE', `/api/workout/${D}`);
});

test('an older copy saved later does not undo a correction', opts, async () => {
  const D = DAY(-6);
  const w = await save(D, [{ exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(50, 1)] }]);
  await edit({ date: D, exercise_id: ex.dips, reps: 3 });
  await app('PUT', `/api/workout/${D}`, { ...w, id: w.id });
  assert.deepEqual(numbers(setsOf((await sessions(D))[0], ex.dips)), [[50, 3]]);
  // A change made in the app after it still counts.
  const cur = (await sessions(D))[0];
  const exs = cur.exercises.map(e => ({ ...e, sets: e.sets.map(s => ({ ...s, reps: 2 })) }));
  await app('PUT', `/api/workout/${D}`, { ...cur, exercises: exs, changed_uuids: { exercises: [exs[0].uuid], sets: { [exs[0].uuid]: [exs[0].sets[0].uuid] } } });
  assert.deepEqual(numbers(setsOf((await sessions(D))[0], ex.dips)), [[50, 2]]);
  await app('DELETE', `/api/workout/${D}`);
});

test('a lift filed under the wrong exercise moves with all its sets and its records', opts, async () => {
  const D = DAY(-7), E = DAY(-8);
  await save(E, [{ exercise_id: ex.snatch, exercise_name: 'Test Snatch', sets: [done(42.5, 1)] }]);
  await save(D, [{ exercise_id: ex.snatch, exercise_name: 'Test Snatch', sets: [done(40, 1), done(45, 1), done(45, 1)] }], { name: 'Morning', notes: 'fast' });
  assert.equal((await record(ex.snatch)).maxWeight, 45);
  assert.match(await move({ date: D, exercise_id: ex.snatch, to_exercise_id: ex.planche }), /logged by duration_sec/);
  assert.match(await move({ date: D, exercise_id: ex.snatch, to_exercise_id: 99999999 }), /No exercise with id/);
  const r = await move({ date: D, exercise_id: ex.snatch, to_exercise_id: ex.power });
  assert.deepEqual([r.sets_moved, r.from.exercise_name, r.to.exercise_name], [3, 'Test Snatch', 'Test Power Snatch']);
  const w = (await sessions(D))[0];
  assert.deepEqual([w.name, w.notes, w.exercises.length, w.exercises[0].exercise_name], ['Morning', 'fast', 1, 'Test Power Snatch']);
  assert.deepEqual(numbers(setsOf(w, ex.power)), [[40, 1], [45, 1], [45, 1]]);
  assert.equal((await record(ex.snatch)).maxWeight, 42.5);
  assert.equal((await record(ex.power)).maxWeight, 45);
  for (const d of [D, E]) await app('DELETE', `/api/workout/${d}`);
});

test('a day with nothing, a missing lift or two workouts with it is refused, never guessed', opts, async () => {
  const D = DAY(-9);
  assert.match(await edit({ date: D, exercise_id: ex.dips, reps: 3 }), /Nothing is logged/);
  assert.equal((await sessions(D)).length, 0, 'no workout is made');
  const a = await save(D, [{ exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(10, 5)] }]);
  assert.match(await edit({ date: D, exercise_id: ex.snatch, reps: 3 }), /not logged/);
  const b = await save(D, [{ exercise_id: ex.dips, exercise_name: 'Ring Dips', sets: [done(20, 5)] }], { new_session: true });
  assert.notEqual(a.id, b.id);
  assert.match(await edit({ date: D, exercise_id: ex.dips, reps: 3 }), new RegExp(`send workout_id: ${a.id} .*; ${b.id} `));
  assert.match(await edit({ date: D, exercise_id: ex.dips, reps: 3, workout_id: 9999999 }), /No workout 9999999/);
  await edit({ date: D, exercise_id: ex.dips, reps: 3, workout_id: b.id });
  assert.deepEqual((await sessions(D)).map(w => numbers(setsOf(w, ex.dips))), [[[10, 5]], [[20, 3]]]);
  for (const w of [a, b]) await app('DELETE', `/api/workout/${D}?id=${w.id}`);
});
