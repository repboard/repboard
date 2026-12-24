/**
 * The WOD on a workout through the real routes: saved and read back, left
 * alone by a save that doesn't mention it, kept through a sync push and a
 * full backup, counted as training, and listed under Statistics.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

let db = null, dir = null, server = null, base = null, getWorkoutCore = null;
try {
  const req = createRequire(new URL('../server/package.json', import.meta.url));
  req('better-sqlite3');
  dir = mkdtempSync(join(tmpdir(), 'wod-'));
  process.env.DB_PATH = join(dir, 'test.db');
  db = (await import('../server/db.js')).default;
  const express = req('express');
  const app = express();
  app.use(express.json());
  app.use((r, _res, next) => { r.user = { id: Number(r.headers['x-user']), role: 'admin' }; next(); });
  for (const [path, file] of [['workout', 'workout'], ['stats', 'stats'], ['sync', 'sync']]) {
    app.use(`/api/${path}`, (await import(`../server/routes/${file}.js`)).default);
  }
  ({ getWorkoutCore } = await import('../server/lib/mcp/tools/get-workout.js'));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
} catch (e) { if (db) throw e; /* better-sqlite3 not built for this Node: the cases skip */ }
test.after(() => { server?.close(); try { db?.close(); } catch {} if (dir) rmSync(dir, { recursive: true, force: true }); });

let me = 0;
const run = (name, fn) => test(name, async (t) => {
  if (!db) return t.skip('better-sqlite3 is not built for this Node');
  me = Number(db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(`u${Math.random()}`, 'x').lastInsertRowid);
  await fn(t);
});
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { 'x-user': String(me), 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  assert.ok(r.ok, `${method} ${path}: ${r.status}`);
  return r.json();
};
const put = async (date, body, headers) => (await call('PUT', `/api/workout/${date}`, body, headers)).workout;
const get = async (date) => (await call('GET', `/api/workout/${date}`)).workout;

const FRAN = { format: 'for_time', name: 'Fran', description: '21-15-9', cap_sec: 600, scaling: 'rx', score: { time_sec: 272 } };

run('saved, read back everywhere, and unknown fields dropped', async () => {
  const w = await put('2026-12-01', { exercises: [], wod: { ...FRAN, junk: 1 } });
  assert.deepEqual(w.wod, FRAN);
  assert.deepEqual((await get('2026-12-01')).wod, FRAN);
  assert.deepEqual((await call('GET', '/api/workout/2026-12-01/sessions')).sessions[0].wod, FRAN);
  assert.deepEqual((await call('GET', '/api/workout/recent'))[0].wod, FRAN);
  assert.deepEqual(getWorkoutCore(me, { date: '2026-12-01' }).wod, FRAN);
});

run('a save that says nothing about it leaves it; null, or an unknown format, clears it', async () => {
  const { id } = await put('2026-12-01', { exercises: [], wod: FRAN });
  assert.deepEqual((await put('2026-12-01', { id, exercises: [], notes: 'hot' })).wod, FRAN);
  assert.equal((await put('2026-12-01', { id, exercises: [], wod: null })).wod, null);
  await put('2026-12-01', { id, exercises: [], wod: FRAN });
  assert.equal((await put('2026-12-01', { id, exercises: [], wod: { format: 'tabata' } })).wod, null);
  assert.equal((await put('2026-12-02', { exercises: [] })).wod, null);
});

run('an older offline edit does not replace a newer WOD, a newer one does', async () => {
  const { id } = await put('2026-12-01', { exercises: [], wod: FRAN });
  await put('2026-12-01', { id, exercises: [], wod: { ...FRAN, score: { time_sec: 260 } } });
  const old = { 'x-edited-at': '2026-01-01T10:00:00.000Z', 'x-changed-fields': 'wod' };
  assert.equal((await put('2026-12-01', { id, exercises: [], wod: { ...FRAN, score: { time_sec: 999 } } }, old)).wod.score.time_sec, 260);
  assert.equal((await put('2026-12-01', { id, exercises: [], wod: { ...FRAN, score: { time_sec: 250 } } })).wod.score.time_sec, 250);
});

run('a sync push that leaves it out keeps it', async () => {
  const { id } = await put('2026-12-01', { exercises: [], wod: FRAN });
  await call('POST', '/api/sync/push', { workout_log: [{ client_id: 1, server_id: id, date: '2026-12-01', name: 'Class', exercises: [], edited_at: new Date().toISOString() }] });
  const w = await get('2026-12-01');
  assert.deepEqual(w.wod, FRAN);
});

run('a scored WOD alone is a trained day; one with no score is not', async () => {
  await put('2026-12-01', { exercises: [], wod: FRAN });
  await put('2026-12-02', { exercises: [], wod: { ...FRAN, score: null } });
  const s = await call('GET', '/api/stats/streaks');
  assert.deepEqual([s.totalWorkouts, s.totalSessions, s.longestStreak], [1, 1, 1]);
});

run('Statistics lists the history, this account and live workouts only', async () => {
  await put('2026-11-01', { exercises: [], wod: { ...FRAN, score: { time_sec: 300 } } });
  await put('2026-12-01', { exercises: [], wod: FRAN });
  await put('2026-12-05', { exercises: [], wod: { ...FRAN, score: { time_sec: 100 } } });
  await call('DELETE', '/api/workout/2026-12-05');
  const [fran, ...rest] = await call('GET', '/api/stats/wods');
  assert.equal(rest.length, 0);
  assert.equal(fran.attempts.length, 2);
  assert.equal(fran.best.rx.score.time_sec, 272);
  me = -1;
  assert.deepEqual(await call('GET', '/api/stats/wods'), []);
});

test('the backup restores it, and the image and the Diary carry it', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../server/routes/full-backup.js'), /INSERT OR IGNORE INTO workout_log \([^)]*\bwod\)[^`]*@wod\)`/);
  assert.match(read('../Dockerfile'), /COPY src\/lib\/wod\.js \/src\/lib\/wod\.js/);
  const store = read('../src/stores/workout.js');
  assert.match(store, /const _DETAILS = \[[^\]]*'wod'/);
  assert.match(store, /wod: client\.wod \?\? current\.wod/);
  assert.match(read('../src/lib/offline-api.js'), /'template_id', 'wod'\]/);
});
