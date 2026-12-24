/**
 * RepBoard has no programs, but opens a LiftTrace database and restores a
 * LiftTrace backup that has them (against the real server, scratch databases):
 *
 * - Workouts done from a program stay whole, and can be edited and finished.
 * - The programs are neither read nor backed up, and don't stop an account
 *   being deleted or a backup being restored.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const serverRequire = createRequire(new URL('../server/package.json', import.meta.url));
let ready = false;
try { const D = serverRequire('better-sqlite3'); new D(':memory:').close(); ready = true; } catch { /* server packages missing: skip */ }
const skip = !ready && 'server packages missing';

const freePort = () => new Promise((res) => { const s = netServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanEnv = () => {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'SystemRoot', 'NODE_OPTIONS'];
  return Object.fromEntries(keep.filter((k) => process.env[k] != null).map((k) => [k, process.env[k]]));
};
const PW = 'Str0ng-Pass-77!x';
const JWT_SECRET = 'lifttrace-programs-0123456789abcdef0123';
const serverDir = fileURLToPath(new URL('../server/', import.meta.url));

function server() {
  const s = { tok: {}, ids: {} };
  s.dir = mkdtempSync(join(tmpdir(), 'rb-lt-programs-'));
  s.boot = async () => {
    const port = await freePort();
    s.base = `http://127.0.0.1:${port}`;
    s.proc = spawn(process.execPath, ['index.js'], {
      cwd: serverDir,
      env: { ...cleanEnv(), PORT: String(port), DB_PATH: join(s.dir, 'lt.db'), UPLOADS_PATH: join(s.dir, 'uploads'), BACKUPS_PATH: join(s.dir, 'backups'), JWT_SECRET, INSECURE_COOKIES: '1', NODE_ENV: 'test', LOG_LEVEL: 'error', UPDATE_CHECK: 'off' },
      stdio: ['ignore', 'ignore', process.env.SRV_LOG ? 'inherit' : 'ignore'],
    });
    for (let i = 0; i < 300; i++) {
      if (s.proc.exitCode != null) throw new Error('server exited at startup');
      try { if ((await fetch(s.base + '/api/auth/status')).ok) return; } catch { /* not up yet */ }
      await sleep(100);
    }
    throw new Error('server did not start');
  };
  s.stop = async () => { const p = s.proc; s.proc = null; if (p && p.exitCode == null && p.signalCode == null) await new Promise((r) => { p.once('exit', r); p.kill(); }); };
  s.call = async (who, method, path, body) => {
    const h = { 'Content-Type': 'application/json' };
    if (who) h.Authorization = `Bearer ${s.tok[who]}`;
    const r = await fetch(s.base + path, { method, headers: h, body: body == null ? undefined : JSON.stringify(body) });
    const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  };
  s.ok = async (...a) => { const r = await s.call(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]} -> ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };
  s.sql = (fn) => { const d = new (serverRequire('better-sqlite3'))(join(s.dir, 'lt.db')); d.pragma('foreign_keys = ON'); try { return fn(d); } finally { d.close(); } };
  s.admin = async () => {
    await s.ok(null, 'POST', '/api/auth/register', { username: 'admin', password: PW });
    s.tok.admin = (await s.ok(null, 'POST', '/api/auth/login', { username: 'admin', password: PW })).token;
  };
  s.roles = () => s.sql((d) => Object.fromEntries(d.prepare('SELECT username, role FROM users ORDER BY id').all().map((u) => [u.username, u.role])));
  s.close = async () => { await s.stop(); rmSync(s.dir, { recursive: true, force: true }); };
  return s;
}


// LiftTrace 1.5's own program tables, and its workouts' links to them.
const PROGRAM_TABLES = ['programs', 'workout_templates', 'program_assignments'];
const WORKOUT_LINKS = ['template_id', 'program_id', 'program_week'];
const LIFTTRACE_PROGRAMS = `
  CREATE TABLE programs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT, goal TEXT DEFAULT 'general',
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, visibility TEXT DEFAULT 'private',
    created_at TEXT DEFAULT (datetime('now')), duration_weeks INTEGER NOT NULL DEFAULT 1,
    advance_mode TEXT NOT NULL DEFAULT 'sessions', on_complete TEXT NOT NULL DEFAULT 'hold',
    updated_at TEXT, deleted_at TEXT, field_times TEXT);
  CREATE TABLE workout_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
    name TEXT NOT NULL, day_label TEXT, order_index INTEGER DEFAULT 0, exercises TEXT DEFAULT '[]',
    created_at TEXT DEFAULT (datetime('now')), updated_at TEXT, deleted_at TEXT, field_times TEXT);
  CREATE TABLE program_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
    assigned_to INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, assigned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    start_date TEXT, active INTEGER DEFAULT 1, assigned_at TEXT DEFAULT (datetime('now')),
    week_cursor INTEGER, week_cursor_session_base INTEGER, week_cursor_pinned_at TEXT,
    updated_at TEXT, deleted_at TEXT, field_times TEXT, UNIQUE(program_id, assigned_to));`;
const LINK_COLUMNS = `
  ALTER TABLE workout_log ADD COLUMN template_id INTEGER REFERENCES workout_templates(id) ON DELETE SET NULL;
  ALTER TABLE workout_log ADD COLUMN program_id INTEGER REFERENCES programs(id) ON DELETE SET NULL;
  ALTER TABLE workout_log ADD COLUMN program_week INTEGER;`;
const SQUATS = [{ uuid: 'e1', exercise_name: 'Squat', sets: [{ uuid: 's1', reps: 5, weight: 100, completed: true }, { uuid: 's2', reps: 5, weight: 100, completed: false }] }];

const columnsOf = (d, table) => d.prepare(`SELECT name FROM pragma_table_info('${table}')`).all().map((c) => c.name);
const tablesOf = (d) => d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
const kg = (w) => w.exercises.map((e) => [e.exercise_name, e.sets.map((x) => [x.reps, x.weight, !!x.completed])]);

/** A program with a day, followed by `who`, and a workout done from it. */
function addProgram(d, who) {
  const p = d.prepare("INSERT INTO programs (name, created_by, duration_weeks) VALUES ('Block', ?, 4)").run(who).lastInsertRowid;
  const t = d.prepare("INSERT INTO workout_templates (program_id, name, exercises) VALUES (?, 'Leg Day', '[]')").run(p).lastInsertRowid;
  d.prepare('INSERT INTO program_assignments (program_id, assigned_to, week_cursor) VALUES (?, ?, 2)').run(p, who);
  return { p, t };
}

async function member(S) {
  await S.admin();
  S.ids.cleo = (await S.ok('admin', 'POST', '/api/auth/register', { username: 'cleo', password: PW, role: 'member' })).user.id;
}
const signIn = async (S) => { S.tok.cleo = (await S.ok(null, 'POST', '/api/auth/login', { username: 'cleo', password: PW })).token; };

test('a new database has no program tables or links', { skip }, async () => {
  const S = server();
  await S.boot();
  try {
    S.sql((d) => {
      assert.deepEqual(tablesOf(d).filter((t) => PROGRAM_TABLES.includes(t)), []);
      assert.deepEqual(columnsOf(d, 'workout_log').filter((c) => WORKOUT_LINKS.includes(c)), []);
    });
  } finally { await S.close(); }
});

test('a LiftTrace database with programs opens: the workouts done from them stay, and can be saved and finished', { skip }, async () => {
  const S = server();
  await S.boot();
  try {
    await member(S);
    await S.stop();
    S.sql((d) => {
      d.exec(LIFTTRACE_PROGRAMS);
      d.exec(LINK_COLUMNS);
      const { p, t } = addProgram(d, S.ids.cleo);
      S.ids.w = d.prepare("INSERT INTO workout_log (user_id, date, name, exercises, template_id, program_id, program_week) VALUES (?, '2026-04-01', 'Leg Day', ?, ?, ?, 2)")
        .run(S.ids.cleo, JSON.stringify(SQUATS), t, p).lastInsertRowid;
      // What a server without accounts followed.
      d.prepare("INSERT OR REPLACE INTO app_config (key, value) VALUES ('active_program', ?)").run(String(p));
    });
    await S.boot();
    await signIn(S);

    const w = (await S.ok('cleo', 'GET', '/api/workout/2026-04-01')).workout;
    assert.equal(w.name, 'Leg Day');
    assert.deepEqual(kg(w), [['Squat', [[5, 100, true], [5, 100, false]]]]);
    const done = w.exercises.map((e) => ({ ...e, sets: e.sets.map((x) => ({ ...x, completed: true })) }));
    await S.ok('cleo', 'PUT', '/api/workout/2026-04-01', { ...w, exercises: done, completed: true });
    const after = (await S.ok('cleo', 'GET', '/api/workout/2026-04-01')).workout;
    assert.equal(!!after.completed, true);
    assert.deepEqual(kg(after), [['Squat', [[5, 100, true], [5, 100, true]]]]);
    await S.ok('cleo', 'PUT', '/api/workout/2026-04-02', { name: 'Next', exercises: SQUATS });
    const pull = await S.ok('cleo', 'GET', '/api/sync/pull');
    assert.deepEqual(pull.workout_log.map((x) => x.name).sort(), ['Leg Day', 'Next']);
    assert.equal((await S.call('cleo', 'GET', '/api/programs')).data?.length, undefined, 'the programs are not served');

    // A backup leaves the programs out, restores over them, and the account
    // that has them can be deleted.
    const { filename } = await S.ok('admin', 'POST', '/api/full-backup');
    const data = JSON.parse(new (serverRequire('adm-zip'))(join(S.dir, 'backups', filename)).readAsText('database.json'));
    assert.deepEqual(Object.keys(data).filter((k) => PROGRAM_TABLES.includes(k)), []);
    await S.ok('cleo', 'DELETE', `/api/workout/2026-04-01?id=${S.ids.w}`);
    await S.ok('admin', 'POST', `/api/full-backup/${encodeURIComponent(filename)}/restore`);
    await signIn(S);
    assert.deepEqual(kg((await S.ok('cleo', 'GET', '/api/workout/2026-04-01')).workout), [['Squat', [[5, 100, true], [5, 100, true]]]]);
    await S.ok('admin', 'DELETE', `/api/auth/users/${S.ids.cleo}`);
    await S.stop();
    await S.boot();
  } finally { await S.close(); }
});

test('an early LiftTrace database, one workout a day, opens with its workouts whole', { skip }, async () => {
  const S = server();
  await S.boot();
  try {
    await member(S);
    await S.stop();
    S.sql((d) => {
      d.pragma('foreign_keys = OFF');
      d.exec(LIFTTRACE_PROGRAMS);
      const { p, t } = addProgram(d, S.ids.cleo);
      d.exec(`DROP TABLE workout_log;
        CREATE TABLE workout_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, date TEXT NOT NULL,
          template_id INTEGER REFERENCES workout_templates(id) ON DELETE SET NULL,
          program_id INTEGER REFERENCES programs(id) ON DELETE SET NULL,
          name TEXT, exercises TEXT DEFAULT '[]', notes TEXT, duration_min REAL, completed INTEGER DEFAULT 0,
          created_at TEXT DEFAULT (datetime('now')), UNIQUE(user_id, date));`);
      d.prepare("INSERT INTO workout_log (id, user_id, date, template_id, program_id, name, exercises, notes, duration_min, completed) VALUES (41, ?, '2025-04-01', ?, ?, 'Leg Day', ?, 'Hard', 50, 1)")
        .run(S.ids.cleo, t, p, JSON.stringify(SQUATS));
    });
    await S.boot();
    await signIn(S);
    const w = (await S.ok('cleo', 'GET', '/api/workout/2025-04-01')).workout;
    assert.deepEqual([w.id, w.name, w.notes, w.duration_min, !!w.completed], [41, 'Leg Day', 'Hard', 50, true]);
    assert.deepEqual(kg(w), [['Squat', [[5, 100, true], [5, 100, false]]]]);
    // Two workouts a day work now.
    await S.ok('cleo', 'PUT', '/api/workout/2025-04-01', { new_session: true, name: 'Evening', exercises: [] });
    assert.deepEqual((await S.ok('cleo', 'GET', '/api/workout/2025-04-01/sessions')).sessions.map((x) => x.name), ['Leg Day', 'Evening']);
  } finally { await S.close(); }
});

test('a LiftTrace backup with programs restores everything but the programs', { skip }, async () => {
  const S = server();
  await S.boot();
  try {
    await member(S);
    const cleo = S.ids.cleo;
    S.sql((d) => d.prepare("INSERT INTO workout_log (user_id, date, name, exercises) VALUES (?, '2026-04-01', 'Leg Day', ?)").run(cleo, JSON.stringify(SQUATS)));
    const { filename } = await S.ok('admin', 'POST', '/api/full-backup');
    const zip = new (serverRequire('adm-zip'))(join(S.dir, 'backups', filename));
    const data = JSON.parse(zip.readAsText('database.json'));
    // What LiftTrace's own backup adds.
    data.programs = [{ id: 5, name: 'Block', goal: 'general', created_by: cleo, visibility: 'private', duration_weeks: 4, advance_mode: 'calendar', on_complete: 'hold' }];
    data.workout_templates = [{ id: 9, program_id: 5, name: 'Leg Day', order_index: 0, exercises: '[]' }];
    data.program_assignments = [{ id: 1, program_id: 5, assigned_to: cleo, assigned_by: cleo, active: 1, week_cursor: 2 }];
    assert.equal(data.workout_log.length, 1);
    Object.assign(data.workout_log[0], { template_id: 9, program_id: 5, program_week: 2 });
    zip.updateFile('database.json', Buffer.from(JSON.stringify(data)));
    S.sql((d) => d.prepare('DELETE FROM workout_log').run());
    const form = new FormData();
    form.append('backup', new Blob([zip.toBuffer()], { type: 'application/zip' }), 'lifttrace.zip');
    const r = await fetch(S.base + '/api/full-backup/upload-restore', { method: 'POST', headers: { Authorization: `Bearer ${S.tok.admin}` }, body: form });
    assert.ok(r.ok, await r.text());

    await signIn(S);
    const w = (await S.ok('cleo', 'GET', '/api/workout/2026-04-01')).workout;
    assert.equal(w.name, 'Leg Day');
    assert.deepEqual(kg(w), [['Squat', [[5, 100, true], [5, 100, false]]]]);
    S.sql((d) => {
      assert.deepEqual(tablesOf(d).filter((t) => PROGRAM_TABLES.includes(t)), [], 'no program tables are made');
      assert.deepEqual(columnsOf(d, 'workout_log').filter((c) => WORKOUT_LINKS.includes(c)), []);
    });
    // And it starts again on what it restored.
    await S.stop();
    await S.boot();
  } finally { await S.close(); }
});
