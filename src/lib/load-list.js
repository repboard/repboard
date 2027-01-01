/**
 * load-list.js: what the Load Workout picker offers — the benchmarks with
 * how the user has done them, and the user's own named workouts to do
 * again. Pure, so the rules can be tested without a sheet or a server.
 */
import { cleanWod, fmtScore } from './wod.js';
import { BENCHMARKS, ownWeights } from './wod-benchmarks.js';

// Name matching ignores case and repeated spaces, as wodHistory does.
const _foldName = (name) => (typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toLowerCase() : '');

const _byNewest = (a, b) => {
  const da = String(a?.date ?? '');
  const db = String(b?.date ?? '');
  if (da !== db) return da > db ? -1 : 1;
  const ia = a?.id;
  const ib = b?.id;
  if (typeof ia === 'number' && typeof ib === 'number') return ib - ia;
  const sa = String(ia ?? '');
  const sb = String(ib ?? '');
  return sa === sb ? 0 : sa > sb ? -1 : 1;
};

/** Exercises as an array, whether stored as JSON text or already read. */
function _exercises(row) {
  const raw = row?.exercises;
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function _bestText(format, attempt) {
  if (!attempt || typeof attempt !== 'object') return null;
  const text = fmtScore(format, attempt.score);
  return text ? text : null;
}

/**
 * Every benchmark of `group`, with how the user has done it. `history` is
 * what `wodHistory` returns, or null before it (or if it failed) arrives —
 * then every benchmark shows as not done yet. Sorted by name, except
 * Hyrox, which keeps the order written in wod-benchmarks.js. `gender` is
 * the profile's, for the weights shown and loaded.
 */
export function benchmarkList(history, group, gender = null) {
  const entries = Array.isArray(history) ? history : [];
  const byKey = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const key = `${_foldName(entry.name)}\n${typeof entry.format === 'string' ? entry.format.trim().toLowerCase() : ''}`;
    if (!byKey.has(key)) byKey.set(key, entry);
  }

  const list = BENCHMARKS.filter((b) => b.group === group).map((benchmark) => {
    const entry = byKey.get(`${_foldName(benchmark.name)}\n${benchmark.format.trim().toLowerCase()}`);
    const attempts = Array.isArray(entry?.attempts) ? entry.attempts : [];
    let last_date = null;
    for (const attempt of attempts) {
      if (attempt?.date && (last_date === null || attempt.date > last_date)) last_date = attempt.date;
    }
    return {
      ...benchmark,
      description: ownWeights(benchmark.description, gender),
      count: attempts.length,
      last_date,
      best: {
        rx: _bestText(benchmark.format, entry?.best?.rx),
        scaled: _bestText(benchmark.format, entry?.best?.scaled),
      },
    };
  });

  if (group !== 'hyrox') list.sort((a, b) => a.name.localeCompare(b.name));
  return list;
}

// A WOD that is a benchmark, matched by name and format as above.
const _benchmarkKeys = new Set(
  BENCHMARKS.map((b) => `${_foldName(b.name)}\n${b.format.trim().toLowerCase()}`),
);

function _isBenchmark(wod) {
  return !!wod?.name && _benchmarkKeys.has(`${_foldName(wod.name)}\n${wod.format.trim().toLowerCase()}`);
}

/**
 * The user's past workouts, newest of each name first, to do again. A
 * workout's name is its own, else its WOD's; with no name, or nothing in
 * it (no exercises and no WOD), it is left out, as is one with no
 * exercises whose WOD is a benchmark — those have their own list.
 * `times` counts every workout under the same name (case and repeated
 * spaces ignored), and `workout` is the newest row itself, to load.
 */
export function ownWorkouts(rows) {
  if (!Array.isArray(rows)) return [];
  const byName = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || row.deleted_at) continue;
    const wod = cleanWod(row.wod);
    const ownName = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : null;
    const name = ownName || wod?.name || null;
    if (!name) continue;
    const exercises = _exercises(row);
    if (!exercises.length && !wod) continue;
    if (!exercises.length && _isBenchmark(wod)) continue;
    const entry = {
      id: row.id,
      name,
      date: row.date,
      exercise_count: exercises.length,
      wod_name: wod?.name ?? null,
      times: 0,
      workout: row,
    };
    const key = _foldName(name);
    const group = byName.get(key);
    if (!group) {
      byName.set(key, [entry]);
    } else {
      group.push(entry);
    }
  }

  const list = [];
  for (const group of byName.values()) {
    group.sort(_byNewest);
    list.push({ ...group[0], times: group.length });
  }
  list.sort(_byNewest);
  return list;
}

/**
 * The WOD to do again: cleaned, with its score, scaling and times cleared, so
 * doing it again starts fresh. Null when there is no readable WOD.
 */
export function plannedCopy(wod) {
  const cleaned = cleanWod(wod);
  if (!cleaned) return null;
  const { splits, ...rest } = cleaned;
  return { ...rest, scaling: null, score: null };
}
