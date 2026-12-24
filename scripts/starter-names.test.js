/**
 * LiftTrace's starter programs name their exercises without ids (#171), so
 * a history brought from it can hold days logged by name only. The Last row,
 * the progress chart and Records look history up by id, and missed them.
 *
 * - nameIndex picks one library exercise per name (accents and case aside,
 *   your own before a catalog's, then the lowest id); withNameIds gives
 *   name-only exercises that id.
 * - On a real server: history, the progress chart and Records count days
 *   logged by name only as that exercise (one Records row).
 * - The phone and every server reader use the same rule.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const { nameIndex, withNameIds } = await import('../src/lib/planned-workout.js');
const { foldText } = await import('../src/lib/search-text.js');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('a name-only exercise takes the library id of that name, accents and case aside', () => {
  const library = [{ id: 9, name: 'Bench Press', is_global: 1 }, { id: 4, name: 'bench press', is_global: 1 }, { id: 5, name: 'Développé couché' }, { id: 6, name: 'Front Squat' }];
  const out = withNameIds([
    { exercise_name: 'Bench Press', sets: [{ reps: 8 }] },
    { exercise_name: 'Developpe Couche' },
    { exercise_name: 'Squat' },
    { exercise_id: 77, exercise_name: 'Bench Press' },
    null,
  ], nameIndex(library, foldText), foldText);
  assert.equal(out[0].exercise_id, 4, 'the lowest id when a catalog has the name twice');
  assert.deepEqual(out[0].sets, [{ reps: 8 }]);
  assert.equal(out[1].exercise_id, 5);
  assert.equal(out[2].exercise_id, undefined, 'only the same name, never a near one (Front Squat)');
  assert.equal(out[3].exercise_id, 77, 'an id already there stays');
  assert.equal(out[4], null);
});

test('your own exercise wins over a catalog one of the same name, and a temporary id comes last', () => {
  const idx = nameIndex([{ id: 3, name: 'Squat', is_global: 1 }, { id: 40, name: 'squat', is_global: 0 }, { id: -2, name: 'Squat', is_global: 0 }], foldText);
  assert.equal(idx.get('squat'), 40);
  assert.equal(nameIndex([{ id: -2, name: 'Row' }, { id: 7, name: 'Row' }], foldText).get('row'), 7);
});

test('withNameIds fills only entries with no id', () => {
  const idx = new Map([['bench press', 4]]);
  const out = withNameIds([{ exercise_name: ' bench PRESS ' }, { exercise_id: '', exercise_name: 'Bench Press' }, { exercise_id: 0, exercise_name: 'Bench Press' }, { exercise_id: 9, exercise_name: 'Bench Press' }, { exercise_name: 'Curl' }], idx, foldText);
  assert.deepEqual(out.map(e => e.exercise_id), [4, 4, 0, 9, undefined]);
});

test('the phone and the server readers use it', () => {
  const phone = read('../src/lib/api-native.js');
  assert.match(phone, /return _linkNames\(rows\.map\(_workoutFromRow\)\);/, 'phone statistics and records');
  assert.match(phone, /const workouts = await _linkNames\(rows\.map\(r => \(\{ date: r\.date, exercises: _parseJson\(r\.exercises, \[\]\) \}\)\)\);/, 'phone history');
  assert.match(read('../server/lib/exercise-history.js'), /linkRowNames\(rows, userId\);/);
  assert.equal((read('../server/routes/stats.js').match(/linkRowNames\(rows, userId\);/g) || []).length, 2);
  for (const f of ['../server/lib/mcp/tools/get-records.js', '../server/lib/mcp/tools/get-exercise-progress.js']) assert.match(read(f), /linkRowNames\(rows, userId\);/, f);
  assert.match(read('../server/lib/scheduler.js'), /linkRowNames\(workouts, userId\);/, 'weekly summary');
  assert.match(read('../server/routes/exercises.js'), /const visible = visibleExercisesSql\(userId\);/, 'one library rule');
});

const serverRequire = createRequire(new URL('../server/package.json', import.meta.url));
let ready = false;
try { const D = serverRequire('better-sqlite3'); new D(':memory:').close(); ready = true; } catch { /* server packages missing: skip */ }
const opts = { skip: !ready && 'server packages missing', timeout: 60000 };

const freePort = () => new Promise((res) => { const s = netServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const PW = 'Str0ng-Pass-77!x';

test('on a server: days logged by name only count in history, progress and records', opts, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lt-starter-names-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const keep = ['PATH', 'HOME', 'TMPDIR', 'LANG'];
  const proc = spawn(process.execPath, ['index.js'], {
    cwd: fileURLToPath(new URL('../server/', import.meta.url)),
    env: {
      ...Object.fromEntries(keep.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]])),
      TZ: 'UTC', PORT: String(port), DB_PATH: join(dir, 'lt.db'), UPLOADS_PATH: join(dir, 'uploads'), BACKUPS_PATH: join(dir, 'backups'),
      JWT_SECRET: 'starter-names-test-0123456789abcdef', INSECURE_COOKIES: '1', NODE_ENV: 'test', LOG_LEVEL: 'error', UPDATE_CHECK: 'off',
      API_RATE_LIMIT_PER_MIN: '5000',
    },
    stdio: ['ignore', 'ignore', process.env.SRV_LOG ? 'inherit' : 'ignore'],
  });
  try {
    for (let i = 0; i < 300; i++) {
      if (proc.exitCode != null) throw new Error('server exited at startup');
      try { if ((await fetch(base + '/api/auth/status')).ok) break; } catch { /* not up yet */ }
      await sleep(100);
    }
    let auth = null;
    const call = async (method, path, body, token = auth) => {
      const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
      const data = await r.json().catch(() => null);
      assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(data).slice(0, 200)}`);
      return data;
    };
    auth = (await call('POST', '/api/auth/register', { username: 'rock', password: PW, full_name: 'Rock' })).token;

    const bench = await call('POST', '/api/exercises', { name: 'bench press', category: 'strength' });
    // A starter day, logged by name only.
    await call('PUT', `/api/workout/${DAY(-3)}`, { name: 'Push Day',
      exercises: [{ exercise_name: 'Bench Press', sets: [{ weight: 60, reps: 10, completed: true }, { weight: 62.5, reps: 8, completed: true }] }] });

    const history = await call('GET', `/api/workout/history/${bench.id}`);
    assert.deepEqual(history.map(h => [h.date, h.sets.map(s => s.weight)]), [[DAY(-3), [60, 62.5]]], 'the name-only day is in its history');
    const progress = await call('GET', `/api/stats/progress/${bench.id}?start=${DAY(-30)}&end=${DAY(0)}`);
    assert.deepEqual(progress.map(p => p.date), [DAY(-3)], 'and in its progress chart');

    // Logged by id now: Records keeps one Bench Press, old day and new.
    await call('PUT', `/api/workout/${DAY(0)}`, { name: 'Push Day', exercises: [{ exercise_id: bench.id, exercise_name: 'bench press', sets: [{ weight: 65, reps: 8, completed: true }] }] });
    const records = (await call('GET', '/api/stats/records')).filter(r => foldText(r.name || r.exerciseName || '').includes('bench'));
    assert.equal(records.length, 1, JSON.stringify(records).slice(0, 300));
  } finally {
    proc.kill();
    await new Promise((r) => (proc.exitCode != null ? r() : proc.once('exit', r)));
    rmSync(dir, { recursive: true, force: true });
  }
});
