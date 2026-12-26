/**
 * MCP tool: search_exercises
 *
 * Search the exercise catalog by name or gym name. Simplified subset of
 * GET /api/exercises: same deleted_at / is_global / created_by
 * filtering, but skips the disabled-catalog-source exclusion the
 * picker UI applies — a niche display preference, not a correctness
 * concern for an agent trying to find an exercise_id to log against.
 */
import { z } from 'zod';
import db from '../../../db.js';
import { toolResult } from '../_util.js';
import { findExercises } from '../../../../src/lib/exercise-aliases.js';
import { lastLogged } from '../../exercise-names.js';

const MAX_LIMIT = 25;

/**
 * Core lookup, shared by the MCP tool below and the public REST API
 * (issue #77) at GET /api/v1/exercises.
 */
export function searchExercisesCore(userId, { query, limit } = {}) {
  const n = Math.min(Math.max(1, limit || 10), MAX_LIMIT);
  const rows = db.prepare(
    `SELECT id, name, category, equipment, load_type, set_type FROM exercises
      WHERE deleted_at IS NULL AND (is_global = 1 OR created_by = ?)
      ORDER BY name ASC`
  ).all(userId);
  const last = lastLogged(userId);
  const exercises = findExercises(rows, query, last).slice(0, n).map(r => ({
    exercise_id: r.id,
    name: r.name,
    category: r.category || null,
    equipment: r.equipment ? JSON.parse(r.equipment) : [],
    load_type: r.load_type || null,
    set_type: r.set_type || null,
    last_logged: last.get(r.id) || null,
  }));
  return { exercises, count: exercises.length };
}

export function registerSearchExercises(server, { userId }) {
  server.registerTool(
    'search_exercises',
    {
      title: 'Search Exercises',
      description:
        'Search the exercise catalog by name or by what the gym calls it ' +
        '("back squat", "T2B", "KB swings"), closest match first. Returns exercise_id, name, category, equipment, and ' +
        'load_type, last_logged (the date the user last did it, or null) and ' +
        'set_type for each match (set_type "time" means log ' +
        'duration_sec rather than reps, "distance" distance_m in meters, ' +
        '"calories" calories). exercise_id is what log_set expects.',
      inputSchema: {
        query: z.string().min(1).max(200),
        limit: z.number().int().positive().max(MAX_LIMIT).optional(),
      },
    },
    async ({ query, limit }) => toolResult(searchExercisesCore(userId, { query, limit }))
  );
}
