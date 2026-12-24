/**
 * Parse one written strength line into planned sets, or null when the line
 * is not in a form understood here. Pure: no imports, no I/O.
 *
 * Supported forms (case-insensitive; spaces around `x`, `@` and `%` optional;
 * `x` may be `×`, `@` may be the word `at`, a colon or dash after the exercise
 * name is allowed and is not part of the name, a trailing full stop is
 * dropped, and a percentage may be written as `% 1RM`, `% of 1RM` or
 * `% of your 1 rep max`):
 *   1. `Back squat 5x3 @ 75%` — sets x reps at one percentage. `5 sets of 3 reps`
 *      and `5x3 reps` are the same, and the sets may come first:
 *      `5x3 Back squat @ 75%`.
 *   2. `Snatch 2@70%, 2@75%, 1@80%` — a list of reps@percent.
 *   3. `Clean: build to 80% over 5 sets` — climbing in 5-point steps ending
 *      at the stated percentage, reps null unless `of R` is given.
 * At most 50 sets.
 */

const PCT = String.raw`(\d+(?:\.\d)?)\s*%`;
const AT = String.raw`(?:@|\bat\b)`;
const SEP = String.raw`\s*[-:]?\s*`;

const BUILD_RE = new RegExp(
  String.raw`^(.+?)${SEP}build\s+to\s+${PCT}\s+over\s+(\d+)\s+sets(?:\s+of\s+(\d+))?\s*$`,
  'i',
);
const SETS_REPS_RE = new RegExp(
  String.raw`^(.+?)${SEP}(\d+)\s*[x×]\s*(\d+)\s*${AT}\s*${PCT}\s*$`,
  'i',
);
const LEADING_RE = new RegExp(
  String.raw`^(\d+)\s*[x×]\s*(\d+)${SEP}(.+?)\s*${AT}\s*${PCT}\s*$`,
  'i',
);
const LIST_ITEM_RE = new RegExp(String.raw`^\s*(\d+)\s*${AT}\s*${PCT}\s*$`, 'i');

const MAX_SETS = 50;

function validPercent(value) {
  return value > 0 && value <= 100;
}

function cleanExercise(raw) {
  const exercise = raw.trim().replace(/[:\-]+$/, '').trim();
  // An exercise name has a letter in it, and never @ or % (those belong to
  // the sets part).
  if (!/\p{L}/u.test(exercise) || /[@%]/.test(exercise)) return null;
  return exercise;
}

function normalise(text) {
  let line = text.trim();
  if (line.endsWith('.')) line = line.slice(0, -1).trim();
  // A 1RM wording after a percentage is just `%`; other bases stay and fail.
  line = line.replace(/%\s*(?:of\s+)?(?:your\s+)?1\s*(?:rm|rep\s*max)\b/gi, '%');
  // "5 sets of 3 reps" is "5x3", except in a build, where "over N sets of R"
  // is a count of sets with R reps, not sets x reps.
  // No lookbehind: Safari before 16.4 can't load a file that has one.
  line = line.replace(/(\bover\s+)?\b(\d+)\s+sets?\s+of\s+(\d+)(?:\s+reps?)?\b/gi,
    (all, over, sets, reps) => (over ? `${over}${sets} sets of ${reps}` : `${sets}x${reps}`));
  line = line.replace(/(\d+)\s*[x×]\s*(\d+)\s+reps?\b/gi, '$1x$2');
  return line;
}

export function parseStrengthLine(text) {
  if (typeof text !== 'string') return null;
  if (/[\r\n]/.test(text)) return null;
  const line = normalise(text);
  if (!line) return null;

  // 3. Build to a percentage.
  let m = BUILD_RE.exec(line);
  if (m) {
    const exercise = cleanExercise(m[1]);
    const target = Number(m[2]);
    const count = Number(m[3]);
    const reps = m[4] === undefined ? null : Number(m[4]);
    if (!exercise || !validPercent(target) || count < 1 || count > MAX_SETS || (reps !== null && reps < 1)) {
      return null;
    }
    // Work in tenths of a percent so 5-point steps stay exact.
    const startTenths = Math.round(target * 10) - 50 * (count - 1);
    if (startTenths <= 0) return null;
    return {
      exercise,
      sets: Array.from({ length: count }, (_, i) => ({
        reps,
        percent: (startTenths + 50 * i) / 10,
      })),
    };
  }

  // 1. Sets x reps at one percentage, exercise first.
  m = SETS_REPS_RE.exec(line);
  if (m) {
    const exercise = cleanExercise(m[1]);
    const sets = Number(m[2]);
    const reps = Number(m[3]);
    const percent = Number(m[4]);
    if (!exercise || sets < 1 || sets > MAX_SETS || reps < 1 || !validPercent(percent)) return null;
    return {
      exercise,
      sets: Array.from({ length: sets }, () => ({ reps, percent })),
    };
  }

  // 1b. Sets x reps at one percentage, sets first.
  m = LEADING_RE.exec(line);
  if (m) {
    const sets = Number(m[1]);
    const reps = Number(m[2]);
    const exercise = cleanExercise(m[3]);
    const percent = Number(m[4]);
    if (!exercise || sets < 1 || sets > MAX_SETS || reps < 1 || !validPercent(percent)) return null;
    return {
      exercise,
      sets: Array.from({ length: sets }, () => ({ reps, percent })),
    };
  }

  // 2. A list of reps@percent. The exercise name may itself contain
  // digits, so try each digit as the start of the list (earliest first)
  // and accept the first split whose remainder is a complete list.
  for (let i = 0; i < line.length; i++) {
    if (!/\d/.test(line[i])) continue;
    const exercise = cleanExercise(line.slice(0, i));
    if (!exercise) continue;
    const sets = [];
    let ok = true;
    for (const part of line.slice(i).split(',')) {
      const item = LIST_ITEM_RE.exec(part);
      if (!item) { ok = false; break; }
      const reps = Number(item[1]);
      const percent = Number(item[2]);
      if (reps < 1 || !validPercent(percent) || sets.length >= MAX_SETS) { ok = false; break; }
      sets.push({ reps, percent });
    }
    if (ok && sets.length) return { exercise, sets };
  }

  return null;
}
