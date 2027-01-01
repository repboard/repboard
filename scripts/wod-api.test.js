/**
 * Logging a WOD and reading its history over MCP (log_wod, get_wods) and the
 * REST API, through the shared cores against a real database.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

let db = null, dir = null, log = null, wods = null, profile = null;
try {
  createRequire(new URL('../server/package.json', import.meta.url))('better-sqlite3');
  dir = mkdtempSync(join(tmpdir(), 'wod-api-'));
  process.env.DB_PATH = join(dir, 'test.db');
  db = (await import('../server/db.js')).default;
} catch { /* better-sqlite3 not built for this Node: the cases skip */ }
if (db) {
  log = (await import('../server/lib/mcp/tools/log-wod.js')).logWodCore;
  profile = (await import('../server/lib/mcp/tools/get-profile.js')).getProfileCore;
  wods = (await import('../server/lib/mcp/tools/get-wods.js')).getWodsCore;
}
test.after(() => { try { db?.close(); } catch {} if (dir) rmSync(dir, { recursive: true, force: true }); });

const D = '2026-12-01';
let me = 0;
const user = () => Number(db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(`u${Math.random()}`, 'x').lastInsertRowid);
const run = (name, fn) => test(name, (t) => {
  if (!db) return t.skip('better-sqlite3 is not built for this Node');
  me = user();
  return fn(t);
});
const rows = (u = me) => db.prepare('SELECT * FROM workout_log WHERE user_id = ? ORDER BY session_seq, id').all(u);
const add = (o = {}) => Number(db.prepare('INSERT INTO workout_log (user_id, date, exercises, wod, session_seq, deleted_at, field_times, name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  .run(o.user ?? me, o.date ?? D, o.exercises ?? '[]', o.wod ? JSON.stringify(o.wod) : null, o.seq ?? 0, o.deleted ?? null, o.times ?? null, o.name ?? null).lastInsertRowid);

run('a benchmark by name alone: its format, description and cap come with it', () => {
  const r = log(me, { name: ' fran ', time: '4:32', scaling: 'rx', date: D });
  assert.equal(r.ok, true);
  assert.equal(r.date, D);
  assert.equal(r.score_text, '4:32');
  assert.equal(r.wod.name, 'Fran', 'as the benchmark is written');
  assert.equal(r.wod.format, 'for_time');
  assert.match(r.wod.description, /Thrusters/);
  assert.deepEqual([r.wod.scaling, r.wod.score], ['rx', { time_sec: 272 }]);
  assert.equal(rows().length, 1);
  assert.equal(r.workout_id, rows()[0].id);
  assert.deepEqual(JSON.parse(rows()[0].wod), r.wod);
  const cindy = log(me, { name: 'Cindy', rounds: 15, reps: 4, date: '2026-12-02' });
  assert.deepEqual([cindy.wod.format, cindy.wod.cap_sec, cindy.wod.score], ['amrap', 1200, { rounds: 15, reps: 4 }]);
});

run('a benchmark comes with the weights of the profile it is logged for', () => {
  const fran = (gender) => {
    const id = user();
    db.prepare('UPDATE users SET gender = ? WHERE id = ?').run(gender, id);
    const first = log(id, { name: 'Fran', time: '4:32', date: D });
    assert.deepEqual(log(id, { name: 'Fran', time: '4:32', date: D }).wod, first.wod, 'a repeat changes nothing');
    assert.equal(rows(id).length, 1);
    return [first.wod.description.split('\n')[1], profile(id)];
  };
  assert.deepEqual(fran('male'), ['Thrusters 43 kg (95 lb)', { gender: 'male', rx_weight: 'first' }]);
  assert.deepEqual(fran('female'), ['Thrusters 30 kg (65 lb)', { gender: 'female', rx_weight: 'second' }]);
  for (const g of ['other', '', null]) assert.deepEqual(fran(g), ['Thrusters 43/30 kg (95/65 lb)', { gender: null, rx_weight: null }]);
});

run('what is sent wins over the benchmark; a benchmark name in another format is not the benchmark', () => {
  assert.equal(log(me, { name: 'Fran', description: 'my own', time: '5:00', date: D }).wod.description, 'my own');
  const other = log(me, { name: 'Fran', format: 'amrap', rounds: 3, date: '2026-12-02' }).wod;
  assert.deepEqual([other.format, other.description], ['amrap', null]);
});

run('any other WOD needs a format; the score can come later', () => {
  assert.throws(() => log(me, { name: 'Tuesday', time: '9:00', date: D }), /format/);
  assert.throws(() => log(me, { format: 'tabata', date: D }), /format/);
  const r = log(me, { format: 'ladder', name: 'Tuesday', date: D });
  assert.deepEqual([r.wod.score, r.score_text], [null, '']);
});

run('a score in the wrong terms, or unreadable, is refused and nothing is saved', () => {
  for (const bad of [
    { format: 'amrap', time: '9:00' }, { format: 'for_time', rounds: 5 }, { format: 'for_time', reps: 50 },
    { format: 'ladder', rounds: 2, reps: 3 }, { format: 'for_time', time: '4:75' }, { format: 'for_time', time: '272' },
    { format: 'for_time', time: '4:32', time_sec: 272 }, { format: 'for_time', time: '4:32', capped: true },
    { format: 'amrap', rounds: -1 }, { format: 'amrap', capped: true }, { format: 'amrap', scaling: 'rx+' },
    { format: 'amrap', time_cap: '0' }, { format: 'amrap', rounds: 'many' },
    { format: 'amrap', rounds: 2.5 }, { format: 'for_time', time_sec: 0 },
  ]) assert.throws(() => log(me, { ...bad, date: D }), Error, JSON.stringify(bad));
  assert.throws(() => log(me, { format: 'amrap', date: '2026-02-30' }), /date/i);
  assert.equal(rows().length, 0);
});

run('scoring a WOD keeps the times already put on its parts', () => {
  const splits = [{ name: 'Run 1 km', time_sec: 300 }, { name: 'Row 1000 m', time_sec: 240 }];
  add({ wod: { format: 'for_time', name: 'Tuesday', description: 'Run 1 km before each station\nRow 1000 m', splits } });
  const r = log(me, { name: 'Tuesday', time: '9:10', date: D });
  assert.deepEqual([r.wod.score, r.wod.splits], [{ time_sec: 550 }, splits]);
  assert.deepEqual(JSON.parse(rows()[0].wod).splits, splits);
});

run('time_sec, time_cap as clock text, and a capped finish', () => {
  assert.deepEqual(log(me, { format: 'for_time', time_sec: 601, date: D }).wod.score, { time_sec: 601 });
  const c = log(me, { format: 'for_time', capped: true, reps: 75, time_cap: '10:00', date: '2026-12-02' });
  assert.deepEqual([c.wod.cap_sec, c.wod.score, c.score_text], [600, { capped: true, reps: 75 }, 'CAP + 75']);
});

run('it goes on the workout of the day, whose lifts, name and other times stay', () => {
  const ex = JSON.stringify([{ uuid: 'a', exercise_id: 1, sets: [] }]);
  const id = add({ exercises: ex, name: 'Class', times: JSON.stringify({ notes: '2026-12-01T08:00:00.000Z' }) });
  assert.equal(log(me, { name: 'Fran', time: '4:32', date: D }).workout_id, id);
  const [row, ...more] = rows();
  assert.equal(more.length, 0);
  assert.deepEqual([row.exercises, row.name], [ex, 'Class']);
  const times = JSON.parse(row.field_times);
  assert.equal(times.notes, '2026-12-01T08:00:00.000Z');
  assert.ok(Date.now() - Date.parse(times.wod) < 60000, 'stamped, so an older offline edit cannot undo it');
  assert.equal(times.exercises, undefined, 'the lifts did not change');
});

run('a WOD planned without a score is filled in, keeping what is not sent', () => {
  const planned = { format: 'for_time', name: 'Tuesday', description: '5 rounds', cap_sec: 900, scaling: null, score: null };
  add({ wod: planned });
  const r = log(me, { name: 'tuesday', time: '12:10', scaling: 'scaled', date: D });
  assert.deepEqual(r.wod, { ...planned, scaling: 'scaled', score: { time_sec: 730 } });
  assert.equal(rows().length, 1);
});

run('a scored WOD, or another one, is never replaced unless asked', () => {
  log(me, { name: 'Fran', time: '4:32', scaling: 'rx', date: D });
  const before = rows()[0].wod;
  assert.throws(() => log(me, { name: 'Fran', time: '4:10', date: D }), /replace/);
  assert.throws(() => log(me, { name: 'Grace', time: '3:00', date: D }), /replace/);
  assert.equal(rows()[0].wod, before);
  const r = log(me, { name: 'Grace', time: '3:00', replace: true, date: D });
  assert.deepEqual([r.wod.name, r.wod.scaling, rows().length], ['Grace', null, 1], 'a whole new WOD, nothing left of the old');
  add({ date: '2026-12-03', wod: { format: 'amrap', name: 'Planned', score: null } });
  assert.throws(() => log(me, { name: 'Grace', time: '3:00', date: '2026-12-03' }), /replace/, 'a different planned WOD too');
});

run('the same call twice is the same WOD once', () => {
  const a = log(me, { name: 'Fran', time: '4:32', scaling: 'rx', date: D });
  const b = log(me, { name: 'Fran', time: '4:32', scaling: 'rx', date: D });
  assert.deepEqual([b.ok, b.workout_id, b.wod], [true, a.workout_id, a.wod]);
  assert.equal(rows().length, 1);
});

run('several workouts that day: the one named, else the one with it planned, else the first without a WOD', () => {
  const first = add({ wod: { format: 'amrap', name: 'Morning', scaling: 'rx', score: { rounds: 5, reps: 0 } } });
  const second = add({ seq: 1 });
  const third = add({ seq: 2, wod: { format: 'ladder', name: 'Evening', score: null } });
  assert.equal(log(me, { name: 'Evening', reps: 40, format: 'ladder', date: D }).workout_id, third);
  assert.equal(log(me, { name: 'Fran', time: '4:32', date: D }).workout_id, second);
  assert.equal(log(me, { name: 'Morning', format: 'amrap', rounds: 6, workout_id: first, replace: true, date: D }).workout_id, first);
  assert.throws(() => log(me, { name: 'Fran', time: '4:32', workout_id: 999999, date: D }), /workout/i);
});

run('a second empty workout never takes a repeat or a correction of the first one\'s WOD', () => {
  const first = add();
  const second = add({ seq: 1 });
  const call = { name: 'Fran', time: '4:32', scaling: 'rx', date: D };
  assert.equal(log(me, call).workout_id, first);
  assert.equal(log(me, call).workout_id, first);
  assert.throws(() => log(me, { name: 'Fran', time: '4:10', date: D }), /replace/);
  assert.equal(log(me, { name: 'Fran', time: '4:10', replace: true, date: D }).workout_id, first);
  assert.equal(rows().find(r => r.id === second).wod, null);
});

run('filling in a planned WOD twice is safe, and correcting its score keeps the rest', () => {
  const planned = { format: 'for_time', name: 'Tuesday', description: '5 rounds', cap_sec: 900, scaling: 'rx', score: null };
  add({ wod: planned });
  const call = { name: 'Tuesday', time: '12:10', date: D };
  const a = log(me, call);
  const stamp = rows()[0].field_times;
  assert.deepEqual(log(me, call).wod, a.wod);
  assert.equal(rows()[0].field_times, stamp, 'nothing written the second time');
  assert.deepEqual(log(me, { ...call, time: '12:00', replace: true }).wod, { ...planned, score: { time_sec: 720 } });
});

run('a score with no name goes to the WOD planned that day', () => {
  add();
  const planned = add({ seq: 1, wod: { format: 'amrap', name: 'Tuesday', score: null } });
  const r = log(me, { rounds: 7, reps: 3, date: D });
  assert.deepEqual([r.workout_id, r.wod.name, r.score_text], [planned, 'Tuesday', '7 + 3']);
});

run('text too long to keep whole is refused, not cut', () => {
  assert.throws(() => log(me, { name: 'x'.repeat(101), format: 'amrap', date: D }), /name/);
  assert.throws(() => log(me, { description: 'x'.repeat(2001), format: 'amrap', date: D }), /description/);
});

run('deleted workouts and other accounts are left alone', () => {
  add({ deleted: '2026-12-01 10:00:00' });
  const other = user();
  const theirs = add({ user: other });
  assert.throws(() => log(me, { name: 'Fran', time: '4:32', workout_id: theirs, date: D }), /workout/i);
  log(me, { name: 'Fran', time: '4:32', date: D });
  const mine = rows();
  assert.deepEqual([mine.length, mine[0].wod, mine[1].session_seq], [2, null, 1]);
  assert.equal(rows(other)[0].wod, null);
});

run('get_wods: history with scores as text, filtered by name, own account only', () => {
  log(me, { name: 'Fran', time: '5:00', scaling: 'rx', date: '2026-11-01' });
  log(me, { name: 'Fran', time: '4:32', scaling: 'rx', date: D });
  log(me, { name: 'Cindy', rounds: 15, reps: 4, scaling: 'scaled', date: '2026-12-02' });
  const all = wods(me);
  assert.equal(all.count, 2);
  const { wods: [fran], count } = wods(me, { name: 'FRA' });
  assert.equal(count, 1);
  assert.deepEqual(fran.attempts.map(a => a.score_text), ['4:32', '5:00']);
  assert.deepEqual([fran.best.rx.score_text, fran.best.rx.date, fran.best.scaled], ['4:32', D, null]);
  assert.deepEqual(wods(user()), { wods: [], count: 0 });
});

test('wired: MCP tools, REST routes, image, docs', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const index = read('../server/lib/mcp/tools/index.js');
  const part = (name) => index.slice(index.indexOf(`export function ${name}`)).split('\n}')[0];
  assert.match(part('registerReadTools'), /registerGetWods\(server, ctx\)/);
  assert.match(part('registerWriteTools'), /registerLogWod\(server, ctx\)/);
  const route = read('../server/routes/public-api.js');
  assert.match(route, /router\.get\('\/wods', requireScope\('mcp:read'\), core\(/);
  assert.match(route, /router\.post\('\/workouts\/:date\/wod', requireWriteEnabled, requireScope\('mcp:write'\), core\(/);
  assert.match(read('../Dockerfile'), /COPY src\/lib\/wod-benchmarks\.js \/src\/lib\/wod-benchmarks\.js/);
  const docs = read('../docs/public-api.md');
  assert.match(docs, /`\/api\/v1\/wods/);
  assert.match(docs, /`\/api\/v1\/workouts\/:date\/wod`/);
  assert.match(read('../DEPLOY.md'), /`log_cardio`, `log_wod`/);
});
