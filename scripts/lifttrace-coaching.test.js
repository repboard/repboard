/**
 * RepBoard has no coaching, but opens a LiftTrace database and restores a
 * LiftTrace backup that has it (against the real server, scratch databases):
 *
 * - A Trainer becomes a Member, in accounts and in invites still open.
 * - The coaching rows are neither read nor backed up, and don't stop an
 *   account being deleted or a backup being restored.
 * - Photos from coach conversations are never readable by URL, and a restore
 *   doesn't bring them in.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const JWT_SECRET = 'lifttrace-coaching-0123456789abcdef0123';
const serverDir = fileURLToPath(new URL('../server/', import.meta.url));

function server() {
  const s = { tok: {}, ids: {} };
  s.dir = mkdtempSync(join(tmpdir(), 'rb-lt-coaching-'));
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

// LiftTrace 1.5's own coaching tables. A prescription names a program's
// workout (scripts/lifttrace-programs.test.js has those).
const LIFTTRACE_COACHING = `
  CREATE TABLE workout_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL);
  ALTER TABLE users ADD COLUMN trainer_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
  ALTER TABLE invite_tokens ADD COLUMN coach_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
  CREATE TABLE coach_clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT, coach_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined', 'ended')),
    note TEXT, requested_at TEXT NOT NULL DEFAULT (datetime('now')), responded_at TEXT, ended_at TEXT,
    ended_by INTEGER REFERENCES users(id) ON DELETE SET NULL, updated_at TEXT NOT NULL DEFAULT (datetime('now')));
  CREATE TABLE coach_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL UNIQUE,
    pairing_id INTEGER NOT NULL REFERENCES coach_clients(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT, image_url TEXT,
    recommendation_id INTEGER, read_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT);
  CREATE TABLE coach_prescriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trainer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT,
    template_id INTEGER REFERENCES workout_templates(id) ON DELETE SET NULL, name TEXT, exercises TEXT, notes TEXT,
    created_at TEXT DEFAULT (datetime('now')), status TEXT NOT NULL DEFAULT 'accepted', responded_at TEXT);
  CREATE TABLE coach_feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trainer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workout_id INTEGER NOT NULL REFERENCES workout_log(id) ON DELETE CASCADE, exercise_idx INTEGER, note TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')), seen_by_member_at TEXT);
  CREATE TABLE coach_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, trainer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
    prescription_id INTEGER REFERENCES coach_prescriptions(id) ON DELETE CASCADE,
    workout_id INTEGER REFERENCES workout_log(id) ON DELETE SET NULL,
    occurred_at TEXT DEFAULT (datetime('now')), seen_at TEXT);`;
const COACH_TABLES = ['coach_clients', 'coach_messages', 'coach_prescriptions', 'coach_feedback', 'coach_activity'];
const PHOTO = 'coaching/1/abc.jpg';

test('a LiftTrace database with coaching opens: the coach is a member, their client keeps their training', { skip }, async () => {
  const S = server();
  await S.boot();
  try {
    await S.admin();
    for (const name of ['sam', 'cleo']) S.ids[name] = (await S.ok('admin', 'POST', '/api/auth/register', { username: name, password: PW, role: 'member' })).user.id;
    await S.stop();
    // As LiftTrace left it.
    S.sql((d) => {
      d.exec(LIFTTRACE_COACHING);
      const { sam, cleo } = S.ids;
      d.prepare("UPDATE users SET role = 'trainer' WHERE id = ?").run(sam);
      d.prepare('UPDATE users SET trainer_id = ? WHERE id = ?').run(sam, cleo);
      d.prepare("INSERT INTO invite_tokens (token, email, role, created_by, expires_at, coach_id) VALUES ('inv-t', 't@example.com', 'trainer', ?, datetime('now', '+7 days'), ?)").run(sam, sam);
      const w = d.prepare("INSERT INTO workout_log (user_id, date, name, exercises) VALUES (?, '2026-04-01', 'Leg Day', '[]')").run(cleo).lastInsertRowid;
      const pair = d.prepare("INSERT INTO coach_clients (coach_id, client_id, status) VALUES (?, ?, 'active')").run(sam, cleo).lastInsertRowid;
      d.prepare("INSERT INTO coach_messages (uuid, pairing_id, sender_id, body, image_url) VALUES ('m1', ?, ?, 'Good week', ?)").run(pair, sam, PHOTO);
      const px = d.prepare("INSERT INTO coach_prescriptions (trainer_id, member_id, date, name) VALUES (?, ?, '2026-04-01', 'Leg Day')").run(sam, cleo).lastInsertRowid;
      d.prepare("INSERT INTO coach_feedback (trainer_id, member_id, workout_id, note) VALUES (?, ?, ?, 'Knees out')").run(sam, cleo, w);
      d.prepare("INSERT INTO coach_activity (trainer_id, member_id, kind, prescription_id, workout_id) VALUES (?, ?, 'prescription_completed', ?, ?)").run(sam, cleo, px, w);
    });
    mkdirSync(join(S.dir, 'uploads', 'coaching', '1'), { recursive: true });
    writeFileSync(join(S.dir, 'uploads', PHOTO), 'private');
    writeFileSync(join(S.dir, 'uploads', 'public.jpg'), 'public');
    await S.boot();

    assert.deepEqual(S.roles(), { admin: 'admin', sam: 'member', cleo: 'member' });
    assert.equal(S.sql((d) => d.prepare("SELECT role FROM invite_tokens WHERE token = 'inv-t'").get().role), 'member');
    for (const name of ['sam', 'cleo']) S.tok[name] = (await S.ok(null, 'POST', '/api/auth/login', { username: name, password: PW })).token;
    assert.equal((await S.ok('cleo', 'GET', '/api/workout/2026-04-01')).workout.name, 'Leg Day');
    await S.ok('cleo', 'GET', '/api/sync/pull');

    // A Trainer can no longer be made, by any of the three ways.
    assert.equal((await S.call('admin', 'PUT', `/api/auth/users/${S.ids.cleo}/role`, { role: 'trainer' })).status, 400);
    assert.equal((await S.call('admin', 'POST', '/api/auth/register', { username: 'new', password: PW, role: 'trainer' })).status, 400);
    assert.equal((await S.call('admin', 'POST', '/api/auth/invite', { role: 'trainer' })).status, 400);

    // The photo is not public; one beside it that should be, is.
    assert.equal(await (await fetch(`${S.base}/uploads/public.jpg`)).text(), 'public');
    assert.notEqual(await (await fetch(`${S.base}/uploads/${PHOTO}`)).text(), 'private');

    // A backup leaves the coaching out, and restores over it.
    const { filename } = await S.ok('admin', 'POST', '/api/full-backup');
    const zip = new (serverRequire('adm-zip'))(join(S.dir, 'backups', filename));
    const data = JSON.parse(zip.readAsText('database.json'));
    assert.deepEqual(Object.keys(data).filter((k) => k.startsWith('coach')), []);
    await S.ok('admin', 'DELETE', `/api/auth/users/${S.ids.sam}`);
    assert.deepEqual(S.roles(), { admin: 'admin', cleo: 'member' }, 'an account with coaching rows can be deleted');
    assert.equal(S.sql((d) => d.prepare("SELECT COUNT(*) AS n FROM workout_log WHERE name = 'Leg Day' AND deleted_at IS NULL").get().n), 1, "and the client's workout stays");
    await S.ok('admin', 'POST', `/api/full-backup/${encodeURIComponent(filename)}/restore`);
    assert.deepEqual(S.roles(), { admin: 'admin', sam: 'member', cleo: 'member' });
  } finally { await S.close(); }
});

test('a LiftTrace backup with coaching restores everything but the coaching', { skip }, async () => {
  const S = server();
  await S.boot();
  try {
    await S.admin();
    const cleo = (await S.ok('admin', 'POST', '/api/auth/register', { username: 'cleo', password: PW, role: 'member' })).user.id;
    S.sql((d) => d.prepare("INSERT INTO workout_log (user_id, date, name, exercises) VALUES (?, '2026-04-01', 'Leg Day', '[]')").run(cleo));
    const { filename } = await S.ok('admin', 'POST', '/api/full-backup');
    const zip = new (serverRequire('adm-zip'))(join(S.dir, 'backups', filename));
    const data = JSON.parse(zip.readAsText('database.json'));
    // What LiftTrace's own backup of a coach and a client adds.
    const client = data.users.find((u) => u.username === 'cleo');
    data.users.push({ ...client, id: 77, username: 'sam', role: 'trainer', email: null });
    client.trainer_id = 77;
    data.invite_tokens = [{ token: 'inv-t', email: 't@example.com', role: 'trainer', created_by: 77, coach_id: 77, expires_at: '2999-01-01 00:00:00', used: 0 }];
    data.coach_clients = [{ id: 1, coach_id: 77, client_id: cleo, status: 'active' }];
    data.coach_messages = [{ id: 1, uuid: 'm1', pairing_id: 1, sender_id: 77, body: 'Good week', image_url: PHOTO }];
    data.coach_prescriptions = [{ id: 1, trainer_id: 77, member_id: cleo, name: 'Leg Day', status: 'accepted' }];
    data.coach_feedback = [{ id: 1, trainer_id: 77, member_id: cleo, workout_id: 1, note: 'Knees out' }];
    data.coach_activity = [{ id: 1, trainer_id: 77, member_id: cleo, kind: 'prescription_completed', prescription_id: 1 }];
    zip.updateFile('database.json', Buffer.from(JSON.stringify(data)));
    zip.addFile(`images/${PHOTO}`, Buffer.from('private'));
    zip.addFile('images/exercise.jpg', Buffer.from('public'));
    const form = new FormData();
    form.append('backup', new Blob([zip.toBuffer()], { type: 'application/zip' }), 'lifttrace.zip');
    const r = await fetch(S.base + '/api/full-backup/upload-restore', { method: 'POST', headers: { Authorization: `Bearer ${S.tok.admin}` }, body: form });
    assert.ok(r.ok, await r.text());

    assert.deepEqual(S.roles(), { admin: 'admin', cleo: 'member', sam: 'member' });
    assert.equal(S.sql((d) => d.prepare("SELECT role FROM invite_tokens WHERE token = 'inv-t'").get().role), 'member');
    assert.equal(S.sql((d) => d.prepare("SELECT COUNT(*) AS n FROM workout_log WHERE name = 'Leg Day' AND user_id = ?").get(cleo).n), 1);
    const tables = S.sql((d) => d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
    assert.deepEqual(tables.filter((t) => COACH_TABLES.includes(t)), [], 'no coaching tables are made');
    assert.equal(existsSync(join(S.dir, 'uploads', 'exercise.jpg')), true, 'other pictures come in');
    assert.equal(existsSync(join(S.dir, 'uploads', PHOTO)), false, "photos from coach conversations don't");
    // And it starts again on what it restored.
    await S.stop();
    await S.boot();
  } finally { await S.close(); }
});
