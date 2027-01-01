/**
 * tour.js: the welcome tour's cards, when it starts by itself, and where its
 * card sits. components/Tour.svelte draws it.
 */
import { writable } from 'svelte/store';

/** True while the tour is on screen. Settings > About sets it to play again. */
export const tourOpen = writable(false);

/**
 * Each card names the controls it can point at, best first: an empty day has
 * its own Add buttons and a day with lifts has the + button, and the menu is
 * the bottom bar or the sidebar. With none on screen the card stands alone.
 */
export const TOUR_STEPS = [
  { icon: 'waving_hand',    titleKey: 'tour.welcome.title', textKey: 'tour.welcome.text', targets: [] },
  { icon: 'add_circle',     titleKey: 'tour.log.title',     textKey: 'tour.log.text',     targets: ['add-empty', 'add'] },
  { icon: 'timer',          titleKey: 'tour.wod.title',     textKey: 'tour.wod.text',     targets: ['wod'] },
  { icon: 'calculate',      titleKey: 'tour.tools.title',   textKey: 'tour.tools.text',   targets: ['gym-tools'] },
  { icon: 'bar_chart',      titleKey: 'tour.stats.title',   textKey: 'tour.stats.text',   targets: ['nav-/statistics', 'menu'] },
];

/**
 * Whether to start the tour unasked. Only for someone with nothing logged:
 * anyone already using the app knows their way round, so they count as having
 * seen it. `firstDate` is undefined when the server couldn't say (offline):
 * 'unknown', to ask again on the next visit to the Diary.
 */
export function tourDecision({ seen, firstDate }) {
  if (seen) return 'none';
  if (firstDate === undefined) return 'unknown';
  return firstDate === null ? 'start' : 'mark-seen';
}

/**
 * Top of the card, in px: under the control it points at, else above it, else
 * the middle of the screen.
 */
export function cardTop({ target, cardHeight, viewHeight, gap = 16, margin = 16 }) {
  const middle = Math.max(margin, (viewHeight - cardHeight) / 2);
  if (!target) return middle;
  const below = target.bottom + gap;
  if (below + cardHeight + margin <= viewHeight) return below;
  const above = target.top - gap - cardHeight;
  return above >= margin ? above : middle;
}
