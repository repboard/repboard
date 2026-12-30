/**
 * Merging one exercise into another (server/lib/merge-exercise.js does the
 * workouts): which exercises to offer first, and the settings kept per
 * exercise, which live in the app.
 */
import { findExercises } from './exercise-aliases.js';
import { foldText } from './search-text.js';

const _words = (name) => new Set(foldText(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => (w.length > 2 ? w.replace(/s$/, '') : w)));

/** The ones most likely to be the same lift, best first: by gym name, then by the words they share. */
export function mergeSuggestions(from, library, max = 6) {
  const others = (library || []).filter(e => e && e.id !== from.id);
  const mine = _words(from.name);
  const shared = (e) => {
    const theirs = _words(e.name);
    const both = [...mine].filter(w => theirs.has(w)).length;
    return both / (mine.size + theirs.size - both || 1);
  };
  const alike = others.map(e => ({ e, s: shared(e) })).filter(x => x.s >= 0.5).sort((a, b) => b.s - a.s).map(x => x.e);
  const same = alike.filter(e => shared(e) === 1);
  return [...new Set([...same, ...findExercises(others, from.name), ...alike])].slice(0, max);
}

/** A per-exercise setting with `from`'s value handed to `into`, unless `into` has one. The same object when nothing changes. */
export function moveSetting(value, fromId, intoId) {
  if (Array.isArray(value)) {
    if (!value.some(id => Number(id) === fromId)) return value;
    const rest = value.filter(id => Number(id) !== fromId);
    return rest.some(id => Number(id) === intoId) ? rest : [...rest, intoId];
  }
  if (!value || typeof value !== 'object' || !(fromId in value)) return value;
  const { [fromId]: moved, ...rest } = value;
  return intoId in rest ? rest : { ...rest, [intoId]: moved };
}
