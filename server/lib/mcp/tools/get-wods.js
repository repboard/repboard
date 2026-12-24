/**
 * MCP tool: get_wods (read)
 *
 * The history of every named WOD done: one entry per name and format,
 * attempts newest first, and the best attempt for Rx and for scaled.
 * Same computation as the WOD card in the app (src/lib/wod.js).
 */
import { z } from 'zod';
import db from '../../../db.js';
import { toolResult, toolError } from '../_util.js';
import { fmtScore, wodHistory } from '../../../../src/lib/wod.js';
import { includesFolded } from '../../search-text.js';

/**
 * Core query, shared by the MCP tool below and the public REST API at
 * GET /api/v1/wods. Throws a plain Error on bad input.
 */
export function getWodsCore(userId, { name } = {}) {
  if (name != null && typeof name !== 'string') throw new Error('name must be text.');
  const rows = db.prepare(
    'SELECT * FROM workout_log WHERE user_id = ? AND deleted_at IS NULL'
  ).all(userId);
  let wods = wodHistory(rows);
  if (name) wods = wods.filter(w => includesFolded(w.name, name));
  for (const w of wods) {
    for (const attempt of w.attempts) attempt.score_text = fmtScore(w.format, attempt.score);
    for (const scaling of ['rx', 'scaled']) {
      if (w.best[scaling]) w.best[scaling].score_text = fmtScore(w.format, w.best[scaling].score);
    }
  }
  return { wods, count: wods.length };
}

export function registerGetWods(server, { userId }) {
  server.registerTool(
    'get_wods',
    {
      title: 'Get WOD History',
      description:
        'History of every named WOD done, one entry per name and format: ' +
        'attempts newest first (workout_id, date, scaling, score and ' +
        'score_text), and the best attempt for rx and for scaled (or null ' +
        'when none was done that way). name is an optional case-insensitive ' +
        'substring filter, e.g. "fran". Only WODs with a score count.',
      inputSchema: {
        name: z.string().max(200).optional(),
      },
    },
    async ({ name }) => {
      try {
        return toolResult(getWodsCore(userId, { name }));
      } catch (e) {
        return toolError(e.message);
      }
    }
  );
}
