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
