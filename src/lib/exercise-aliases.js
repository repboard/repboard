// What people at the gym call an exercise the library lists under another
// name, so a search for "back squat" or "T2B" finds it. Names as in the
// library, in lower case.
import { foldText } from './search-text.js';

const ALIASES = {
  'barbell squat': ['back squat'],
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

/** Whether a search finds an exercise: in its name, or in what it is also called. */
export function nameMatches(name, query) {
  const q = foldText(query).trim();
  return !q || foldText(name).includes(q) || gymNames(name).some((g) => g.includes(q));
}
