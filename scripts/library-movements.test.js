/** The one library: its added movements, clearing the old ones, and search names. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MOVEMENTS } from '../src/lib/exercise-sources/movements.js';
import { referencedExerciseIds } from '../src/lib/exercise-sources/old-libraries.js';
import { nameMatches } from '../src/lib/exercise-aliases.js';

process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'rb-lib-')), 'test.db');
process.env.JWT_SECRET ||= 'test-secret-for-the-library-test-only';
const { default: db } = await import('../server/db.js');
const { tidyLibrary } = await import('../server/exercise-sources/index.js');

const add = (name, source, extra = {}) => db.prepare(
  `INSERT INTO exercises (name, category, source, external_id, is_global, tips) VALUES (?, 'legs', ?, ?, 1, ?)`,
).run(name, source, extra.ext ?? name, extra.tips ?? null).lastInsertRowid;
const live = (id) => !db.prepare('SELECT deleted_at FROM exercises WHERE id = ?').get(id).deleted_at;

test('each movement is whole and has an id of its own', () => {
  assert.equal(new Set(MOVEMENTS.map((m) => m.external_id)).size, MOVEMENTS.length);
  assert.equal(new Set(MOVEMENTS.map((m) => m.name.toLowerCase())).size, MOVEMENTS.length);
  for (const m of MOVEMENTS) {
    assert.match(m.external_id, /^rb_[a-z0-9_]+$/);
    assert.ok(['chest', 'back', 'shoulders', 'arms', 'legs', 'core', 'cardio', 'full_body'].includes(m.category), m.name);
    assert.ok([null, 'time', 'distance', 'calories'].includes(m.set_type), m.name);
    assert.ok(m.primary_muscles.length && m.equipment.length && m.instructions, m.name);
  }
});

test('without the library in place, startup changes nothing', () => {
  const id = add('Old Curl', 'wger');
  tidyLibrary();
  assert.ok(live(id));
  assert.equal(db.prepare(`SELECT COUNT(*) n FROM exercises WHERE source = 'free-db'`).get().n, 0);
});

test('with it, the movements arrive, unused old exercises go and used ones stay', () => {
  add('Barbell Squat', 'free-db');
  const unused = add('Old Press', 'exercisedb');
  const logged = add('Old Row', 'wger');
  const favorite = add('Old Dip', 'exercisedb-oss');
  const tipped = add('Old Fly', 'wger', { tips: 'elbows in' });
  const user = db.prepare(`INSERT INTO users (username, password_hash) VALUES ('alex', 'x')`).run().lastInsertRowid;
  db.prepare(`INSERT INTO workout_log (user_id, date, exercises) VALUES (?, '2026-12-01', ?)`).run(user, JSON.stringify([{ exercise_id: Number(logged) }]));
  db.prepare(`INSERT INTO user_settings (user_id, key, value) VALUES (?, 'favoriteExercises', ?)`).run(user, JSON.stringify([Number(favorite)]));
  tidyLibrary();
  assert.deepEqual([unused, logged, favorite, tipped].map(live), [false, true, true, true]);
  const rows = db.prepare(`SELECT external_id, set_type FROM exercises WHERE source = 'free-db' AND external_id LIKE 'rb_%'`).all();
  assert.equal(rows.length, MOVEMENTS.length);
  assert.equal(rows.find((r) => r.external_id === 'rb_sled_pull').set_type, 'distance');
});

test('a movement removed here stays removed, and none is added twice', () => {
  db.prepare(`UPDATE exercises SET deleted_at = datetime('now') WHERE external_id = 'rb_wall_ball'`).run();
  tidyLibrary();
  const rows = db.prepare(`SELECT deleted_at FROM exercises WHERE external_id = 'rb_wall_ball'`).all();
  assert.equal(rows.length, 1);
  assert.ok(rows[0].deleted_at);
});

test('ids are found in workouts, favorites and per-exercise settings; junk is skipped', () => {
  const ids = referencedExerciseIds({ exerciseBlobs: ['[{"exercise_id":3},{"exercise_id":"4"},null]', 'not json', null], settingValues: ['[7]', '{"9":"bilateral"}', 'dark'] });
  assert.deepEqual([...ids].sort(), [3, 4, 7, 9]);
});

test('a search finds a lift by its gym name as well as its own', () => {
  for (const [name, q] of [['Barbell Squat', 'back squat'], ['Toes to Bar', 'T2B'], ['Romanian Deadlift', 'rdl'], ['Pullups', 'pull-up'], ['Fan Bike', 'echo bike'], ['Barbell Squat', 'squat'], ['Anything', '']]) {
    assert.ok(nameMatches(name, q), `${q} finds ${name}`);
  }
  assert.ok(!nameMatches('Barbell Squat', 'bench'));
});
