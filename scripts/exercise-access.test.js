/**
 * exercise-access.js: an id from a request is checked and stored as the same
 * number. SQLite stores "4.0e1" as 40 where parseInt reads 4: a write could
 * reach a row the check never looked at.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

// server/db.js opens DB_PATH when imported: a scratch database.
let access = null, db = null, dir = null;
try {
  createRequire(new URL('../server/package.json', import.meta.url))('better-sqlite3');
  dir = mkdtempSync(join(tmpdir(), 'rb-exercise-access-'));
  process.env.DB_PATH = join(dir, 'test.db');
  db = (await import('../server/db.js')).default;
  access = await import('../server/lib/exercise-access.js');
} catch { /* better-sqlite3 not built for this Node: skipped */ }
test.after(() => { try { db?.close(); } catch {} if (dir) rmSync(dir, { recursive: true, force: true }); });
const skip = !access && 'better-sqlite3 is not built for this Node';

test('an id is one plain whole number, or nothing', { skip }, () => {
  for (const bad of ['4.0e1', '12.34e2', '4abc', ' 4', '0', '-4', '', null, undefined, 4.5, '04']) {
    assert.equal(access.toId(bad), null, JSON.stringify(bad));
  }
  assert.equal(access.toId(40), 40);
  assert.equal(access.toId('40'), 40);
});

test('a workout keeps the library, your own and what it already had; another account\'s exercise goes', { skip }, () => {
  const user = (n) => Number(db.prepare("INSERT INTO users (username, password_hash, role) VALUES (?, 'x', 'member')").run(n).lastInsertRowid);
  const me = user('me'), other = user('other');
  const add = (name, by, global = 0) => Number(db.prepare('INSERT INTO exercises (name, created_by, is_global) VALUES (?, ?, ?)').run(name, by, global).lastInsertRowid);
  const shared = add('Squat', null, 1), mine = add('My Lift', me), theirs = add('Their Lift', other);
  const list = [shared, mine, theirs, String(mine), `${mine}.0e0`].map((exercise_id) => ({ exercise_id, exercise_name: 'x', sets: [] }));
  const ids = (existing) => access.cleanExerciseIds(me, list, existing).map((e) => e.exercise_id);
  assert.deepEqual(ids(), [shared, mine, null, mine, null]);
  assert.deepEqual(ids({ exercises: JSON.stringify([{ exercise_id: theirs }]) }), [shared, mine, theirs, mine, null], 'one the workout already had stays');
  assert.equal(access.cleanExerciseIds(me, 'nonsense'), undefined);
});
