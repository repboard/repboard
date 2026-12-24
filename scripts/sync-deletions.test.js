/**
 * What was deleted on the server leaves the phone too (issue #139, reported
 * by @surfingbytes).
 *
 * Some rows are deleted outright on the server (a custom exercise, a cleared
 * library, workouts, body stats and a Trace chat wiped by Clear Data or
 * Clear Chat), so the phone's differential sync pull never heard of the
 * deletion and kept showing them. Deletions are recorded by triggers and
 * sent in the pull as { id, deleted_at } rows, which the app already
 * applies, and the ones from before the fix are backfilled once.
 */
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'sync-del-'));
process.env.DB_PATH = join(dir, 'test.db');
// Removed however the tests end, the database closed first.
test.after(() => { try { db?.close(); } catch { /* not open */ } rmSync(dir, { recursive: true, force: true }); });
let db;
try { db = (await import('../server/db.js')).default; } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const tombs = (tbl) => db.prepare('SELECT row_id FROM sync_deletions WHERE tbl = ? ORDER BY row_id').all(tbl).map(r => r.row_id);

test('deleting a row records it, and putting it back under the same id (a backup restore) clears the record', () => {
  const p = db.prepare("INSERT INTO exercises (name) VALUES ('Restored')").run().lastInsertRowid;
  db.prepare('DELETE FROM exercises WHERE id = ?').run(p);
  assert.ok(tombs('exercises').includes(Number(p)));
  db.prepare("INSERT INTO exercises (id, name) VALUES (?, 'Restored')").run(p);
  assert.ok(!tombs('exercises').includes(Number(p)));
});

test('a user\'s own rows are recorded with their owner, shared rows without one', () => {
  const owner = db.prepare("INSERT INTO users (username, password_hash) VALUES ('u2', 'x')").run().lastInsertRowid;
  const w = db.prepare("INSERT INTO workout_log (user_id, date, exercises) VALUES (?, '2026-10-01', '[]')").run(owner).lastInsertRowid;
  const b = db.prepare("INSERT INTO body_stats_log (user_id, date, stats) VALUES (?, '2026-10-01', '{}')").run(owner).lastInsertRowid;
  const c = db.prepare("INSERT INTO ai_chat_history (user_id, role, content) VALUES (?, 'user', 'hi')").run(owner).lastInsertRowid;
  const mine = db.prepare("INSERT INTO exercises (name, is_global, created_by, source) VALUES ('Mine', 0, ?, 'custom')").run(owner).lastInsertRowid;
  const lib = db.prepare("INSERT INTO exercises (name, is_global, source) VALUES ('Library', 1, 'free-db')").run().lastInsertRowid;
  db.prepare('DELETE FROM workout_log WHERE id = ?').run(w);
  db.prepare('DELETE FROM body_stats_log WHERE id = ?').run(b);
  db.prepare('DELETE FROM ai_chat_history WHERE id = ?').run(c);
  db.prepare('DELETE FROM exercises WHERE id IN (?, ?)').run(mine, lib);
  const ownerOf = (tbl, id) => db.prepare('SELECT user_id FROM sync_deletions WHERE tbl = ? AND row_id = ?').get(tbl, id)?.user_id;
  assert.equal(ownerOf('workout_log', w), Number(owner));
  assert.equal(ownerOf('body_stats_log', b), Number(owner));
  assert.equal(ownerOf('ai_chat_history', c), Number(owner));
  assert.equal(ownerOf('exercises', mine), Number(owner));
  assert.equal(ownerOf('exercises', lib), null, 'a library exercise is everyone\'s');
});

test('the pull sends deletions since the cursor as rows the app applies', () => {
  const sync = read('../server/routes/sync.js');
  assert.match(sync, /SELECT row_id AS id, deleted_at FROM sync_deletions\s+WHERE tbl = \? AND deleted_at >= \? \$\{u != null \? 'AND \(user_id IS NULL OR user_id = \?\)' : ''\}/,
    'only this user\'s own deletions, and shared ones');
  for (const t of ['exercises', 'workout_log', 'body_stats_log', 'ai_chat_history', 'excused_days']) {
    assert.match(sync, new RegExp(`${t}\\.push\\(\\.\\.\\.gone\\('${t}'\\)\\);`), t);
  }
  assert.match(sync, /const gone = \(tbl\) => \(fullPull \? \[\] : deletedSince\.all\(tbl, sinceSql, \.\.\.userParams\)\);/, 'a first, full pull skips them');
  assert.match(sync, /const fullPull = sinceSql <= '1970-01-01 00:00:00' && req\.query\.held !== '1';/, 'unless the device holds rows');
  // The cursor is taken before the queries, so nothing deleted in between is missed.
  assert.ok(sync.indexOf('const serverTime = new Date().toISOString();') < sync.indexOf('deletedSince.all('));
  // and the app removes a pulled row that carries deleted_at
  const app = read('../src/lib/sync.js');
  // (a row with a change made on the phone still on its way up stays until
  // that change has gone: those deletes skip rows marked pending)
  assert.match(app, /if \(e\.deleted_at\) \{\s*await dbRun\(`DELETE FROM exercises WHERE id = \?[^`]*`, \[e\.id\]\);/);
  assert.match(app, /if \(w\.deleted_at\) \{\s*await dbRun\(`DELETE FROM workout_log WHERE id = \?[^`]*`, \[w\.id\]\);/);
  assert.match(app, /if \(b\.deleted_at\) \{ await dbRun\(`DELETE FROM body_stats_log WHERE id = \?[^`]*`, \[b\.id\]\); continue; \}/);
  assert.match(app, /if \(c\.deleted_at\) \{ await dbRun\(`DELETE FROM ai_chat_history WHERE id = \?`, \[c\.id\]\); continue; \}/);
});

test('deletions from before the fix are backfilled once', () => {
  const src = read('../server/db.js');
  assert.match(src, /backfill\('sync_deletions_backfill_v2', \['exercises', 'workout_log', 'body_stats_log', 'ai_chat_history'\]\)/);
  assert.match(src, /SELECT seq FROM sqlite_sequence WHERE name = \?/);
  assert.ok(db.prepare("SELECT 1 FROM app_config WHERE key = 'sync_deletions_backfill_v2'").get(), 'marked after it ran');
});
