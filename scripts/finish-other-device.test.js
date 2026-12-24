/**
 * A workout finished on one device stays finished when another, still
 * holding its copy from before, saves to it.
 *
 * Each save says which of the session's own fields it changed (in the
 * body's `changed_fields`, or X-Changed-Fields for a queued one), so none
 * puts back a detail from a copy older than the server's. The server says
 * whether a save is the one that finished the workout, so Workout Complete
 * is said, and the calories sent, once.
 *
 * Against the real server (server/index.js on a scratch database).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire, register } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// ── The real server ─────────────────────────────────────────────────────

const serverRequire = createRequire(new URL('../server/package.json', import.meta.url));
let ready = false;
// Opened, not just required: a binding built for another Node version
// loads only when a database opens.
try { const D = serverRequire('better-sqlite3'); new D(':memory:').close(); ready = true; } catch { /* server packages missing: skip */ }

const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanEnv = () => {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'SystemRoot', 'NODE_OPTIONS'];
  return Object.fromEntries(keep.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]]));
};

const PW = 'Str0ng-Pass-77!x';
let proc = null, base = null, dir = null, token = null;

async function call(method, path, body, headers = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${text.slice(0, 300)}`);
  return data;
}

async function boot() {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ['index.js'], {
    cwd: fileURLToPath(new URL('../server/', import.meta.url)),
    env: { ...cleanEnv(), PORT: String(port), DB_PATH: join(dir, 'lt.db'), UPLOADS_PATH: join(dir, 'uploads'), BACKUPS_PATH: join(dir, 'backups'), JWT_SECRET: 'other-finish-test-0123456789abcdef0123456789', INSECURE_COOKIES: '1', NODE_ENV: 'test', LOG_LEVEL: 'error', UPDATE_CHECK: 'off' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 150; i++) {
    try { if ((await fetch(base + '/api/auth/status')).ok) return; } catch { /* not up yet */ }
    await sleep(100);
  }
  throw new Error('server did not start');
}

test.before(async () => {
  if (!ready) return;
  dir = mkdtempSync(join(tmpdir(), 'lt-other-finish-'));
  await boot();
  await call('POST', '/api/auth/register', { username: 'alex', password: PW, full_name: 'Alex Rivera', birthday: '1990-05-04', gender: 'male' });
  token = (await call('POST', '/api/auth/login', { username: 'alex', password: PW })).token;
});
test.after(async () => {
  // A server that already exited (it failed to start) never says so again:
  // waiting for it hung here, and the folder stayed behind.
  try {
    if (proc && proc.exitCode == null && proc.signalCode == null) await new Promise((r) => { proc.once('exit', r); proc.kill(); });
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const exercises = (date, doneUpTo) => [
  { uuid: `e1-${date}`, exercise_name: 'Bench Press', sets: [
    { uuid: `s1-${date}`, reps: 5, weight: 185, completed: true },
    { uuid: `s2-${date}`, reps: 5, weight: 185, completed: doneUpTo >= 2 },
  ] },
  { uuid: `e2-${date}`, exercise_name: 'Overhead Press', load_type: 'paired', sets: [
    { uuid: `s3-${date}`, reps: 6, weight: 50, completed: doneUpTo >= 3 },
  ] },
];
async function startDay(date) {
  return (await call('PUT', `/api/workout/${date}`, { name: 'Push', notes: '', exercises: exercises(date, 1) })).workout;
}
/** Another device's save: the day it read, its changes on top, and what it changed. */
async function otherSave(date, change, fields) {
  const { workout } = await call('GET', `/api/workout/${date}`);
  const body = { ...workout, ...change.details };
  if (change.done) body.exercises = exercises(date, change.done);
  body.changed_uuids = { exercises: [], sets: change.sets || {} };
  return await call('PUT', `/api/workout/${date}`, body, { 'X-Changed-Fields': fields.join(',') });
}

test('the server says which save finished the workout', { skip: !ready }, async () => {
  const date = '2026-10-21';
  await startDay(date);
  const finish = () => otherSave(date, { done: 3, details: { completed: 1, duration_min: 47.3 } }, ['completed', 'duration_min']);
  const first = await finish();
  assert.equal(first.workout.completed, 1);
  assert.equal(first.workout.duration_min, 47.3);
  assert.equal(first.finished, true);
  assert.equal((await finish()).finished, false, 'sent again (its answer lost), it was done already');
});

test('a set saved on one device leaves the session\'s details as another left them', { skip: !ready }, async () => {
  const date = '2026-10-24';
  await startDay(date);
  // One device read the day, then another renamed it.
  const { workout: read } = await call('GET', `/api/workout/${date}`);
  await call('PUT', `/api/workout/${date}`, { ...read, name: 'Push Day', changed_fields: ['name'] });
  const body = { ...read, exercises: exercises(date, 2), changed_uuids: { exercises: [], sets: { [`e1-${date}`]: [`s2-${date}`] } } };
  const saved = (await call('PUT', `/api/workout/${date}`, body, { 'X-Changed-Fields': '' })).workout;
  assert.equal(saved.name, 'Push Day', 'the name it read is not put back');
  assert.equal(saved.exercises[0].sets[1].completed, true, 'the set is saved');
});

// ── The phone's own save, run through the real store ────────────────────

const STUB = `export const LtApi = globalThis.__ltApi;`;
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(specifier, context, next) {
    if (specifier === '../lib/api.js' && context.parentURL?.endsWith('/src/stores/workout.js')) {
      return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
    }
    return next(specifier, context);
  }`), import.meta.url);

// The phone app reads the day from its own copy first, which can be a
// moment behind the server; `copy` stands in for it.
let copy = null;
const sent = [];
globalThis.__ltApi = {
  async getWorkout(date, id = null) {
    if (copy) return { workout: structuredClone(copy) };
    return call('GET', `/api/workout/${date}${id != null ? `?id=${id}` : ''}`);
  },
  async saveWorkout(date, data) { sent.push(structuredClone(data)); return call('PUT', `/api/workout/${date}`, data); },
  async getWorkoutSessions() { return { sessions: [] }; },
};
globalThis.window = new EventTarget();

test('a set saved on the phone from a copy older than another device\'s finish keeps it finished', { skip: !ready }, async () => {
  const { get } = await import('svelte/store');
  const store = await import('../src/stores/workout.js');
  const date = '2026-10-25';
  await startDay(date);
  copy = null;
  await store.loadWorkout(date);
  const shown = get(store.todayLog);
  assert.equal(shown.completed, 0);
  // Another device finishes it; the phone's copy is still from before.
  copy = structuredClone(shown);
  await otherSave(date, { done: 3, details: { completed: 1, duration_min: 47.3 } }, ['completed', 'duration_min']);
  // A set changed on the phone, against the screen it has.
  const next = structuredClone(shown);
  next.exercises[0].sets[1].reps = 6;
  const saved = await store.saveWorkout(date, next);
  const body = sent.at(-1);
  assert.equal(body.completed, 0, 'the phone sends what its copy says');
  assert.deepEqual(body.changed_fields, [], 'and says it changed none of the details');
  assert.equal(saved.completed, 1, 'so the server keeps the workout finished');
  assert.equal(saved.duration_min, 47.3);
  assert.equal(saved.exercises[0].sets[1].reps, 6, 'with the set as the phone changed it');
  copy = null;
});

test('a detail the phone did change still counts, and a queued save counts all it sends', { skip: !ready }, async () => {
  const { get } = await import('svelte/store');
  const store = await import('../src/stores/workout.js');
  const date = '2026-10-26';
  await startDay(date);
  await store.loadWorkout(date);
  const next = { ...structuredClone(get(store.todayLog)), notes: 'heavy day' };
  const saved = await store.saveWorkout(date, next);
  assert.deepEqual(sent.at(-1).changed_fields, ['notes']);
  assert.equal(saved.notes, 'heavy day');
  // A queued save (X-Edited-At) says what it changed in its header, or
  // counts everything it sends: the body's list isn't read for it.
  const { workout } = await call('GET', `/api/workout/${date}`);
  const later = new Date(Date.now() + 1000).toISOString();
  const replay = (await call('PUT', `/api/workout/${date}`, { ...workout, name: 'Renamed offline', changed_fields: [] }, { 'X-Edited-At': later })).workout;
  assert.equal(replay.name, 'Renamed offline');
});

test("the Diary's Save says Workout Complete and sends calories only for a finish its save made", () => {
  const diary = readFileSync(new URL('../src/routes/Diary.svelte', import.meta.url), 'utf8');
  assert.match(diary, /const saved = await saveWorkout\(\$currentDate, \{\s*\.\.\.\(\$todayLog \|\| \{\}\),\s*exercises: saveAll\(exercises\),\s*completed: 1,\s*\}\);/);
  assert.match(diary, /const finishedHere = !wasSaved && saveMadeTheFinish\(saved\) !== false;\s*if \(finishedHere\) celebrateWorkoutComplete\(workoutName\);/);
  assert.match(diary, /if \(finishedHere && \$ntFederationEnabled && \$caloriesBurnedEnabled\) \{\s*_pushWorkoutToNutriTrace/);
  const server = readFileSync(new URL('../server/routes/workout.js', import.meta.url), 'utf8');
  assert.match(server, /finished: !!\(workout\?\.completed && !wasCompleted\)/);
});
