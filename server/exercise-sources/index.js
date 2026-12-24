import db from '../db.js';
import { logger } from '../logger.js';
import { seedFromFreeDb, addMissingMovements } from './free-db.js';
import { OLD_SOURCES, referencedExerciseIds } from '../../src/lib/exercise-sources/old-libraries.js';

/**
 * Catalog source registry. Each source is identified by `id` (also stored in
 * the exercises.source column) and exposes a seed function. Sources can be
 * imported, removed, and listed independently.
 */
export const SOURCES = [
  {
    id: 'free-db',
    name: 'Free Exercise DB',
    description: 'Public-domain catalog (~870 exercises) with start/end position images for every entry',
    seed: seedFromFreeDb,
  },
];

export function getSource(id) {
  return SOURCES.find(s => s.id === id);
}

/** Status: per-source counts in the database */
export function listSourceStatus() {
  const counts = db.prepare(
    // Live rows only — cleared catalogs are soft-deleted (#49) but shouldn't
    // count against the "already have exercises from this source" tally.
    `SELECT source, COUNT(*) as c FROM exercises WHERE deleted_at IS NULL GROUP BY source`
  ).all();
  const map = Object.fromEntries(counts.map(r => [r.source, r.c]));
  return SOURCES.map(s => ({
    id: s.id,
    name: s.name,
    description: s.description,
    count: map[s.id] || 0,
  }));
}

/** Run a single source's seeder. */
export async function importSource(id) {
  const src = getSource(id);
  if (!src) throw new Error(`Unknown source: ${id}`);
  logger.info(`[exercise-sources] Importing from ${id}…`);
  const count = await src.seed();
  clearOldLibraries();
  logger.info(`[exercise-sources] ${id}: imported ${count}`);
  return count;
}

/** Soft-delete every globally-seeded exercise tagged with this source.
 *  Hard-delete would orphan `exercise_id` references sitting in
 *  workout_log JSON blobs; Muscle Balance then buckets every affected set as `other` and per-
 *  exercise progress returns empty (issue #49). Soft-delete keeps the
 *  row (and its `id`) intact; the pre-checks in the seeders resurrect
 *  it on the next matching import instead of inserting a new row.
 *  Reads on the exercises table filter by `deleted_at IS NULL` so
 *  soft-deleted rows stay out of pickers, stats lookups, and exports. */
export function clearSource(id) {
  const result = db.prepare(
    `UPDATE exercises
       SET deleted_at = datetime('now'), updated_at = datetime('now')
     WHERE source = ? AND is_global = 1 AND deleted_at IS NULL`
  ).run(id);
  return result.changes;
}

/** One library: exercises an earlier version imported from another one go,
 *  unless a workout or a setting (a favorite, say) uses them or someone
 *  wrote tips on them, so nobody's history loses its exercise. Soft-deleted, as clearSource does. */
export function clearOldLibraries() {
  const marks = OLD_SOURCES.map(() => '?').join(',');
  const old = db.prepare(`SELECT id FROM exercises WHERE is_global = 1 AND deleted_at IS NULL AND COALESCE(tips, '') = '' AND load_type IS NULL AND source IN (${marks})`).all(...OLD_SOURCES);
  if (!old.length) return 0;
  const used = referencedExerciseIds({
    exerciseBlobs: db.prepare('SELECT exercises FROM workout_log').all().map(r => r.exercises),
    settingValues: db.prepare('SELECT value FROM user_settings').all().map(r => r.value),
  });
  const clear = db.prepare(`UPDATE exercises SET deleted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`);
  const gone = old.filter(r => !used.has(r.id));
  db.transaction(() => { for (const { id } of gone) clear.run(id); })();
  if (gone.length) logger.info(`[exercise-sources] cleared ${gone.length} unused exercises of libraries no longer included, kept ${old.length - gone.length} in use`);
  return gone.length;
}

/** At startup: an install with the library in place gets the movements it
 *  lacks and loses the other libraries. Without it, nothing changes: the
 *  exercises it has are all there is to pick from. */
export function tidyLibrary() {
  if (!db.prepare(`SELECT 1 FROM exercises WHERE source = 'free-db' AND is_global = 1 AND deleted_at IS NULL LIMIT 1`).get()) return;
  const added = addMissingMovements();
  if (added) logger.info(`[exercise-sources] added ${added} CrossFit and Hyrox movements`);
  clearOldLibraries();
}

/** Auto-seed on first boot. Reads EXERCISE_SOURCES env var.
 *
 *  Default is empty ('') — new installs land with an empty library and
 *  the first-run wizard prompts the user to pick what to import (with
 *  license terms surfaced). Self-hosters can still force auto-seed via
 *  EXERCISE_SOURCES='free-db' in their compose file. */
export async function autoSeed() {
  // Live rows only — a fresh install that has soft-deleted rows from a
  // previous clear should still see a bootstrap seed happen (#49).
  const total = db.prepare('SELECT COUNT(*) as c FROM exercises WHERE deleted_at IS NULL').get().c;
  if (total >= 10) return;

  const raw = process.env.EXERCISE_SOURCES || '';
  const enabled = raw.split(',').map(s => s.trim()).filter(Boolean);
  if (enabled.length === 0) {
    logger.info('[exercise-sources] Library is empty and no auto-seed sources configured. User will be prompted on first run.');
    return;
  }

  logger.info(`[exercise-sources] Library is empty — auto-seeding: ${enabled.join(', ')}`);
  for (const id of enabled) {
    try {
      await importSource(id);
    } catch(e) {
      logger.warn(`[exercise-sources] Auto-seed of ${id} failed: ${e.message}`);
    }
  }
}
