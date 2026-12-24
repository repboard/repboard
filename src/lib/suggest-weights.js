/**
 * suggest-weights.js — weight suggestions from a written strength line.
 * Pure: a parsed line and the user's own records in, a weight per set (or a
 * reason) out. The reference is the record's e1rm, as it stands.
 */
import { parseStrengthLine } from './strength-line.js';
import { calculatePercentageWeight } from './percentage-weight.js';
import { foldText } from './search-text.js';
import { gymNames } from './exercise-aliases.js';

export function weightStep(setting, unit) {
  let n;
  try { n = Number(setting); } catch { n = NaN; }
  if (Number.isFinite(n) && n > 0) return n;
  return unit === 'kg' ? 2.5 : 5;
}

const SHORT_FORMS = {
  bb: ['barbell'],
  db: ['dumbbell'],
  kb: ['kettlebell'],
  rdl: ['romanian', 'deadlift'],
  dl: ['deadlift'],
  ohp: ['overhead', 'press'],
  bp: ['bench', 'press'],
};

function singular(word) {
  return word.length > 2 && word.endsWith('s') && !word.endsWith('ss')
    ? word.slice(0, -1) : word;
}

// Words for comparing names: folded, `&` as "and", punctuation and hyphens
// as spaces, short forms expanded, plurals dropped, and "barbell" ignored
// unless it is the only word.
function nameWords(name) {
  if (typeof name !== 'string') return [];
  let folded = foldText(name);
  folded = folded.replace(/\bc\s*&\s*j\b/g, ' clean and jerk ');
  folded = folded.replace(/\bc\s+and\s+j\b/g, ' clean and jerk ');
  folded = folded.replace(/&/g, ' and ');
  const words = [];
  for (const token of folded.replace(/[^\p{L}\p{N}]+/gu, ' ').split(/\s+/)) {
    if (!token) continue;
    for (const word of SHORT_FORMS[token] || [token]) words.push(singular(word));
  }
  return words.length > 1 ? words.filter(word => word !== 'barbell') : words;
}

// Every way a lift's name can be written in full: as it is, without a
// variant in brackets ("Front Squat (Clean Grip)"), and by its gym names.
function namings(name) {
  return [name, name.replace(/\([^)]*\)/g, ' '), ...gymNames(name)]
    .map(nameWords).filter(words => words.length);
}

function isCertain(written, liftWords) {
  if (!written.length || !liftWords.length) return false;
  if (written.length === liftWords.length
    && written.every((word, i) => word === liftWords[i])) return true;
  return written.join('') === liftWords.join('');
}

function isId(value) {
  return (typeof value === 'string' && value !== '')
    || typeof value === 'number';
}

function buildLifts(exercises, records) {
  const lifts = [];
  const byId = new Map();
  for (const ex of Array.isArray(exercises) ? exercises : []) {
    if (!ex || typeof ex !== 'object' || !isId(ex.id)
      || typeof ex.name !== 'string' || !ex.name.trim()) continue;
    const lift = { id: ex.id, name: ex.name, e1rm: 0, hasRecord: false, words: nameWords(ex.name), names: namings(ex.name) };
    lifts.push(lift);
    const key = String(ex.id);
    if (!byId.has(key)) byId.set(key, lift);
  }
  for (const rec of Array.isArray(records) ? records : []) {
    if (!rec || typeof rec !== 'object' || !isId(rec.exerciseId)) continue;
    const key = String(rec.exerciseId);
    const e1rm = Number(rec.e1rm);
    const has = Number.isFinite(e1rm) && e1rm > 0;
    const known = byId.get(key);
    if (known) {
      if (has && e1rm > known.e1rm) { known.e1rm = e1rm; known.hasRecord = true; }
      continue;
    }
    if (typeof rec.name !== 'string' || !rec.name.trim()) continue;
    const lift = {
      id: rec.exerciseId, name: rec.name,
      e1rm: has ? e1rm : 0, hasRecord: has, words: nameWords(rec.name), names: namings(rec.name),
    };
    lifts.push(lift);
    byId.set(key, lift);
  }
  return { lifts, byId };
}

function success(parsed, lift, step) {
  return {
    ok: true,
    exercise: parsed.exercise,
    match: { id: lift.id, name: lift.name },
    reference: { weight: lift.e1rm, source: 'estimated' },
    step,
    sets: parsed.sets.map(set => ({
      reps: set.reps,
      percent: set.percent,
      weight: calculatePercentageWeight(lift.e1rm, set.percent, step).roundedWeight,
    })),
  };
}

export function suggestStrengthWeights(text, opts) {
  const { records, exercises, step = 2.5, exerciseId = null }
    = opts && typeof opts === 'object' ? opts : {};
  const parsed = parseStrengthLine(text);
  if (!parsed) return { ok: false, reason: 'not_understood' };

  let n;
  try { n = Number(step); } catch { n = NaN; }
  const effectiveStep = Number.isFinite(n) && n > 0 ? n : 2.5;

  const { lifts, byId } = buildLifts(exercises, records);

  if (exerciseId !== null && exerciseId !== undefined && exerciseId !== '') {
    const lift = isId(exerciseId) ? byId.get(String(exerciseId)) : undefined;
    if (!lift) return { ok: false, reason: 'no_match', exercise: parsed.exercise };
    if (!lift.hasRecord) {
      return { ok: false, reason: 'no_records', exercise: parsed.exercise, match: { id: lift.id, name: lift.name } };
    }
    return success(parsed, lift, effectiveStep);
  }

  const written = nameWords(parsed.exercise);
  const certain = lifts.filter(lift => lift.names.some(words => isCertain(written, words)));
  // The lift actually done, where several go by the name.
  const best = certain.reduce((a, b) => (a && a.e1rm >= b.e1rm ? a : b), null);
  if (best?.hasRecord) return success(parsed, best, effectiveStep);

  const loose = written.length
    ? lifts.filter(lift => written.every(word => lift.words.includes(word)))
    : [];
  const candidates = loose.filter(lift => lift.hasRecord)
    .map(lift => ({ id: lift.id, name: lift.name }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  if (candidates.length) {
    return { ok: false, reason: 'unclear', exercise: parsed.exercise, candidates };
  }
  if (best) {
    return { ok: false, reason: 'no_records', exercise: parsed.exercise, match: { id: best.id, name: best.name } };
  }
  if (loose.length) return { ok: false, reason: 'no_records', exercise: parsed.exercise };
  return { ok: false, reason: 'no_match', exercise: parsed.exercise };
}
