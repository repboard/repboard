// What people at the gym call an exercise the library lists under another
// name, so a search for "back squat" or "T2B" finds it. Names as in the
// library, in lower case.
import { foldText } from './search-text.js';

const ALIASES = {
  'barbell squat': ['back squat', 'squat'],
  'front barbell squat': ['front squat'],
  'standing military press': ['strict press', 'overhead press', 'shoulder to overhead'],
  'barbell deadlift': ['deadlift', 'dl'],
  'romanian deadlift': ['rdl'],
  'barbell bench press - medium grip': ['bench press', 'flat bench'],
  'pullups': ['pull-up', 'pull up', 'strict pull-up'],
  'pushups': ['push-up', 'push up'],
  'handstand push-ups': ['hspu'],
  'muscle up': ['ring muscle-up', 'strict muscle-up'],
  'kipping muscle up': ['ring muscle-up', 'kipping muscle-up'],
  'bodyweight squat': ['air squat'],
  'front box jump': ['box jump'],
  'rowing, stationary': ['row erg', 'rowerg', 'rower', 'indoor row', 'concept2'],
  'fan bike': ['assault bike', 'echo bike', 'air bike'],
  "farmer's walk": ['farmers carry', 'farmer carry'],
  'rope jumping': ['single-under', 'single under', 'skipping'],
  'kettlebell turkish get-up (squat style)': ['tgu'],
  'toes to bar': ['t2b', 'ttb'],
  'chest-to-bar pull-up': ['c2b', 'ctb', 'chest to bar'],
  'double-under': ['du', 'double unders'],
  'sumo deadlift high pull': ['sdhp'],
  'sandbag lunge': ['sandbag lunges'],
  'wall ball': ['wall balls'],
  'kettlebell swing': ['american swing', 'russian swing'],
  'box step-up': ['box step up', 'step-up', 'step up'],
  'skierg': ['ski erg'],
  'bikeerg': ['bike erg'],
};

/** What an exercise is also called at the gym. */
export const gymNames = (name) => ALIASES[foldText(name).trim()] || [];

const EQUIPMENT = { bb: 'barbell', db: 'dumbbell', kb: 'kettlebell', bw: 'bodyweight', 'smith machine': 'smith machine' };

/**
 * The library's own exercise for a name from another app, or null. Those apps
 * put the equipment last ("Deadlift (Barbell)"); the library puts it first
 * ("Barbell Deadlift") or leaves it out. `cleaned` is the name without it.
 */
export function libraryMatch(sourceName, cleaned, library) {
  const by = new Map();
  for (const e of library) { const k = foldText(e.name).trim(); if (!by.has(k)) by.set(k, e); }
  const raw = foldText(sourceName).trim();
  const bare = foldText(cleaned).trim();
  if (!bare) return null;
  const said = raw.match(/\(([^)]+)\)\s*$/)?.[1].replace(/\s+/g, ' ').trim();
  const equipment = EQUIPMENT[said] || said;
  const hit = by.get(raw) || (equipment && by.get(`${equipment} ${bare}`)) || by.get(bare);
  if (hit) return hit;
  // A gym name means the barbell or bodyweight lift, never the dumbbell one.
  if (equipment && equipment !== 'barbell' && equipment !== 'bodyweight') return null;
  return library.find((e) => gymNames(e.name).includes(bare)) || null;
}

/** Whether a search finds an exercise: in its name, or in what it is also called. */
export function nameMatches(name, query) {
  const q = foldText(query).trim();
  return !q || foldText(name).includes(q) || gymNames(name).some((g) => g.includes(q));
}

const _said = (query) => foldText(query).trim().replace(/\s+/g, ' ');

/**
 * How closely an exercise's name fits: 0 it is called exactly that, 1 the gym
 * calls it that, or it is but for a note in brackets, 2 a word of it starts
 * that way, 3 the letters are in it somewhere, null not at all. A plural
 * ("back squats") counts as its singular.
 */
function _fit(name, said) {
  const own = foldText(name).trim();
  const names = [own, ...gymNames(name)];
  let best = null;
  for (const q of new Set([said, said.replace(/s$/, '')])) {
    if (!q) continue;
    const fit = own === q ? 0
      : gymNames(name).includes(q) || own.replace(/\s*\([^)]*\)/g, '') === q ? 1
        : names.some((n) => n.split(/[^a-z0-9]+/).some((w, i, all) => all.slice(i).join(' ').startsWith(q.replace(/[^a-z0-9]+/g, ' ')))) ? 2
          : q === said && names.some((n) => n.includes(q)) ? 3 : null;
    if (fit !== null && (best === null || fit < best)) best = fit;
  }
  return best;
}

const _note = (e) => Number(/\(/.test(e.name));

/**
 * The exercises of `list` a name means, closest first, and of equals the one
 * logged last (`last`: id -> date), then one without a note in brackets. A match in the middle of a word ("run" in
 * "crunch") counts only when there is nothing better. With no match at all,
 * every word in any order, with KB, DB and BB spelled out ("KB swings").
 */
export function findExercises(list, query, last = new Map()) {
  const said = _said(query);
  if (!said) return [...list];
  const newest = (a, b) => (last.get(b.id) || '').localeCompare(last.get(a.id) || '');
  const hits = list.map((e) => ({ e, fit: _fit(e.name, said) })).filter((h) => h.fit !== null);
  if (hits.length) {
    const good = hits.filter((h) => h.fit < 3);
    return (good.length ? good : hits)
      .sort((a, b) => a.fit - b.fit || newest(a.e, b.e) || (a.fit === 1 ? _note(a.e) - _note(b.e) : 0)).map((h) => h.e);
  }
  const words = said.split(' ').map((w) => EQUIPMENT[w] || w.replace(/s$/, '')).filter(Boolean);
  return list.filter((e) => words.every((w) => nameMatches(e.name, w))).sort(newest);
}

/**
 * The one exercise a name means, or null when it could be several: the only
 * match, else the only one it fits exactly, or of those the one logged last.
 * `matches` is what findExercises returned for the same `query` and `last`.
 */
export function theExercise(matches, query, last = new Map()) {
  if (matches.length <= 1) return matches[0] || null;
  const said = _said(query);
  const fit = _fit(matches[0].name, said);
  if (fit === null || fit > 1) return null;
  const same = matches.filter((e) => _fit(e.name, said) === fit);
  return same.length === 1 || last.get(same[0].id) ? same[0] : null;
}
