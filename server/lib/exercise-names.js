/**
 * Exercises saved by name only read as the library exercise of that
 * name, wherever a workout is read: history, statistics, records and the
 * weekly summary. LiftTrace's starter programs logged them that way.
 * The rule is planned-workout.js's nameIndex, over the library as the
 * account sees it.
 */
import db from '../db.js';
import { SOURCES } from '../exercise-sources/index.js';
import { foldText } from './search-text.js';
import { nameIndex, withNameIds } from './planned-workout.js';

/**
 * The SQL that keeps an account's library to what GET /api/exercises lists:
 * global or its own, no catalog it turned off. Appended to a WHERE.
 */
export function visibleExercisesSql(userId) {
  let sql = '';
  const params = [];
  if (userId != null) {
    sql += ' AND (is_global = 1 OR created_by = ?)';
    params.push(userId);
  }
  const disabledRows = userId
    ? db.prepare("SELECT key FROM user_settings WHERE user_id = ? AND key LIKE 'catalog_disabled_%' AND value = 'true'").all(userId)
    : [];
  if (disabledRows.length > 0) {
    const sourceIds = new Set(SOURCES.map(s => s.id));
    const disabledSources = disabledRows.map(r => {
      const name = r.key.replace('catalog_disabled_', '');
      // Online sources use their id directly (free-db); anything else is
      // a custom XLSX import using
      // 'import:<name>' for the source column.
      return sourceIds.has(name) ? name : 'import:' + name;
    });
    sql += ` AND source NOT IN (${disabledSources.map(() => '?').join(',')})`;
    params.push(...disabledSources);
  }
  return { sql, params };
}

/** The account's name index (nameIndex). */
export function libraryNameIndex(userId) {
  const { sql, params } = visibleExercisesSql(userId);
  return nameIndex(db.prepare(`SELECT id, name, is_global FROM exercises WHERE deleted_at IS NULL${sql}`).all(...params), foldText);
}

const _nameOnly = (ex) => ex && typeof ex === 'object' && (ex.exercise_id == null || ex.exercise_id === '') && ex.exercise_name;

/**
 * Workout rows with their exercises already parsed, the name-only ones given
 * their ids, in place. The library is read only when a row has one.
 */
export function linkRowNames(rows, userId) {
  let index = null;
  for (const r of rows || []) {
    if (!Array.isArray(r?.exercises) || !r.exercises.some(_nameOnly)) continue;
    index = index || libraryNameIndex(userId);
    r.exercises = withNameIds(r.exercises, index, foldText);
  }
  return rows;
}

/** When the account last did each exercise: library id -> date. */
export function lastLogged(userId) {
  const rows = db.prepare('SELECT date, exercises FROM workout_log WHERE user_id = ? AND deleted_at IS NULL ORDER BY date ASC').all(userId);
  for (const r of rows) { try { r.exercises = JSON.parse(r.exercises || '[]'); } catch { r.exercises = []; } }
  linkRowNames(rows, userId);
  const last = new Map();
  for (const r of rows) {
    for (const ex of Array.isArray(r.exercises) ? r.exercises : []) {
      if (ex?.exercise_id != null && (ex.sets || []).some((s) => s?.completed)) last.set(Number(ex.exercise_id), r.date);
    }
  }
  return last;
}
