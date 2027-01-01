/**
 * wod.js: the rules of a WOD (CrossFit-style workout of the day): its
 * format, Rx or scaled, its score, and the history of a named one.
 *
 * Pure, with no imports, so the server can load it from here: it imports
 * ../../src/lib/wod.js, and the Dockerfile copies this file to that
 * place in the image.
 */

/** The formats a WOD can be in, in the order the app offers them. */
export const WOD_FORMATS = ['for_time', 'amrap', 'emom', 'ladder'];
/** Rx as written, or scaled down: the only two scalings kept. */
export const SCALINGS = ['rx', 'scaled'];

const SCORE_KINDS = { for_time: 'time', amrap: 'rounds', emom: 'rounds', ladder: 'reps' };

/** What a format is scored in, or null for a format that isn't known. */
export function scoreKind(format) {
  const key = typeof format === 'string' ? format.trim().toLowerCase() : null;
  return key && SCORE_KINDS[key] ? SCORE_KINDS[key] : null;
}

// The format and scaling arrive in any case or with padding; keep one form.
const _key = (value) => (typeof value === 'string' ? value.trim().toLowerCase() : null);

// Text is trimmed, and cut rather than rejected when it runs long.
const _text = (value, max) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
};

// A whole number from a number or numeric text. null means not given
// (null, undefined or ''), undefined means given but not a number, so a
// caller can tell a missing field apart from a bad one.
const _whole = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (value.trim() === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n) : undefined;
  }
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined;
};

// Only what the format is scored in, and only when it says something was
// done: a zero time, or no rounds and no reps, is no score at all. A
// missing rounds or reps is 0 alongside the other; a capped for_time
// needs no time, its reps (0 when not given) are the score instead.
const _score = (format, raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (format === 'for_time') {
    if (raw.capped === true) {
      const reps = _whole(raw.reps);
      return reps === undefined || reps < 0 ? null : { capped: true, reps: reps ?? 0 };
    }
    const time = _whole(raw.time_sec);
    return time === null || time === undefined || time <= 0 ? null : { time_sec: time };
  }
  if (format === 'amrap' || format === 'emom') {
    const rounds = _whole(raw.rounds);
    const reps = _whole(raw.reps);
    if (rounds === undefined || reps === undefined || rounds < 0 || reps < 0) return null;
    const out = { rounds: rounds ?? 0, reps: reps ?? 0 };
    return out.rounds === 0 && out.reps === 0 ? null : out;
  }
  if (format === 'ladder') {
    const reps = _whole(raw.reps);
    return reps === null || reps === undefined || reps <= 0 ? null : { reps };
  }
  return null;
}

// The times of a Hyrox's runs and stations (wod-parts.js), in order: a name, and
// seconds or null. Null for the whole list when no part has a time.
const MAX_SPLITS = 100;
const _splits = (format, raw) => {
  if (format !== 'for_time' || !Array.isArray(raw)) return null;
  const list = raw.slice(0, MAX_SPLITS).map((s) => {
    const time = _whole(s?.time_sec);
    return { name: _text(s?.name, 200), time_sec: time > 0 ? time : null };
  });
  return list.some((s) => s.time_sec) ? list : null;
};

/**
 * A WOD as kept on a workout: known fields only, always the same keys,
 * with `splits` beside them only when a part of it was timed.
 * Takes the object or its stored JSON text; null when the input is
 * unreadable or the format isn't known. Everything but the format may
 * be missing, and a bad optional field becomes null rather than
 * taking the WOD down with it.
 */
export function cleanWod(input) {
  let raw = input;
  if (typeof raw === 'string') {
    if (!raw.trim()) return null;
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const format = _key(raw.format);
  if (!format || !WOD_FORMATS.includes(format)) return null;
  const scaling = _key(raw.scaling);
  const cap = _whole(raw.cap_sec);
  const splits = _splits(format, raw.splits);
  return {
    format,
    name: _text(raw.name, 100),
    description: _text(raw.description, 2000),
    cap_sec: cap === null || cap === undefined || cap <= 0 ? null : cap,
    scaling: scaling && SCALINGS.includes(scaling) ? scaling : null,
    score: _score(format, raw.score),
    ...(splits ? { splits } : {}),
  };
}

// "4:32" or "1:02:05" to seconds. The last two fields are minutes and
// seconds, so two digits and under sixty; a leading field is minutes
// (unbounded) or hours, and ":45" is just seconds. Zero is no time.
export function parseClock(text) {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split(':');
  if (parts.length !== 2 && parts.length !== 3) return null;
  const underMinute = (p) => /^\d{2}$/.test(p) && Number(p) < 60;
  if (parts.length === 2) {
    if (!underMinute(parts[1]) || (parts[0] !== '' && !/^\d+$/.test(parts[0]))) return null;
    const total = (parts[0] === '' ? 0 : Number(parts[0])) * 60 + Number(parts[1]);
    return total > 0 ? total : null;
  }
  if (!/^\d+$/.test(parts[0]) || !underMinute(parts[1]) || !underMinute(parts[2])) return null;
  const total = Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  return total > 0 ? total : null;
}

/** Seconds back to clock text: "0:45", "12:00", or "1:02:05" past an hour. */
export function fmtClock(sec) {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '';
  const total = Math.round(sec);
  const ss = String(total % 60).padStart(2, '0');
  const minutes = Math.floor(total / 60);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${ss}`
    : `${minutes}:${ss}`;
}

/** A score as it is shown, or '' when there is none to show. */
export function fmtScore(format, score) {
  const kind = _key(format);
  if (!kind || !score || typeof score !== 'object' || Array.isArray(score)) return '';
  if (kind === 'for_time') {
    if (score.capped === true) {
      return typeof score.reps === 'number' && score.reps > 0 ? `CAP + ${score.reps}` : 'CAP';
    }
    return fmtClock(score.time_sec);
  }
  if (kind === 'amrap' || kind === 'emom') {
    if (typeof score.rounds !== 'number' || !Number.isFinite(score.rounds)) return '';
    const reps = typeof score.reps === 'number' && Number.isFinite(score.reps) ? score.reps : 0;
    return reps > 0 ? `${score.rounds} + ${reps}` : `${score.rounds}`;
  }
  if (kind === 'ladder') {
    return typeof score.reps === 'number' && Number.isFinite(score.reps) ? `${score.reps}` : '';
  }
  return '';
}

/**
 * Is `a` strictly better than `b`? Any score beats none, and for a
 * for_time any finished time beats a capped one, whatever the reps.
 * Rounds count first, reps break the tie; a for_time's lower time wins.
 */
export function betterScore(format, a, b) {
  const kind = _key(format);
  if (!kind || !WOD_FORMATS.includes(kind)) return false;
  const ca = _score(kind, a);
  if (!ca) return false;
  const cb = _score(kind, b);
  if (!cb) return true;
  if (kind === 'for_time') {
    if (!ca.capped && cb.capped) return true;
    if (ca.capped && !cb.capped) return false;
    return ca.capped ? ca.reps > cb.reps : ca.time_sec < cb.time_sec;
  }
  if (kind === 'ladder') return ca.reps > cb.reps;
  return ca.rounds > cb.rounds || (ca.rounds === cb.rounds && ca.reps > cb.reps);
}

/** A workout row has a WOD score only when a valid one was entered. */
export function hasWodScore(row) {
  return !!cleanWod(row?.wod)?.score;
}

// Newest first: later date, then higher workout id on the same date.
const _byNewest = (a, b) => {
  const da = String(a.date ?? ''), db = String(b.date ?? '');
  if (da !== db) return da > db ? -1 : 1;
  if (typeof a.workout_id === 'number' && typeof b.workout_id === 'number') return b.workout_id - a.workout_id;
  const ia = String(a.workout_id ?? ''), ib = String(b.workout_id ?? '');
  return ia === ib ? 0 : ia > ib ? -1 : 1;
};

/**
 * The history of every named WOD done: one entry per name (trimmed,
 * inner spaces collapsed, case ignored) and format, newest group
 * first, attempts newest first. The name is as written in the newest
 * attempt. `best.rx` and `best.scaled` are the best attempt for each
 * scaling, or null; on a tie the earliest attempt holds the best, so
 * an attempt with no scaling is listed but holds no best.
 */
export function wodHistory(rows) {
  if (!Array.isArray(rows)) return [];
  const groups = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || row.deleted_at) continue;
    const wod = cleanWod(row.wod);
    if (!wod || !wod.name || !wod.score) continue;
    const key = `${wod.format}\n${wod.name.replace(/\s+/g, ' ').toLowerCase()}`;
    let group = groups.get(key);
    if (!group) { group = { format: wod.format, entries: [] }; groups.set(key, group); }
    group.entries.push({
      name: wod.name,
      attempt: { workout_id: row.id, date: row.date, scaling: wod.scaling, score: wod.score },
    });
  }
  const out = [];
  for (const group of groups.values()) {
    group.entries.sort((a, b) => _byNewest(a.attempt, b.attempt));
    const attempts = group.entries.map((e) => e.attempt);
    const best = { rx: null, scaled: null };
    // Oldest first, and only a strictly better score takes the place,
    // so a tie keeps the attempt that first reached it.
    for (const attempt of [...attempts].sort((a, b) => _byNewest(b, a))) {
      if (!SCALINGS.includes(attempt.scaling)) continue;
      const current = best[attempt.scaling];
      if (!current || betterScore(group.format, attempt.score, current.score)) {
        best[attempt.scaling] = attempt;
      }
    }
    out.push({ name: group.entries[0].name, format: group.format, attempts, best });
  }
  out.sort((a, b) => _byNewest(a.attempts[0], b.attempts[0]));
  return out;
}
