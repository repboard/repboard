/**
 * fold.js: where a foldable's fold is, when it matters.
 *
 * `fold` is null on ordinary screens and on a foldable opened flat. Half open,
 * it's { posture, start, end }:
 *   'book'     the fold runs top to bottom; start/end are x positions
 *   'tabletop' the fold runs side to side;  start/end are y positions
 *
 * From the browser's Viewport Segments API, where it has one.
 * The <html> element gets fold-book or fold-tabletop and --fold-start/--fold-end.
 */
import { writable } from 'svelte/store';

export const fold = writable(null);

import { foldFromSegments } from './fold-core.js';
export { foldFromSegments };

function apply(next) {
  const root = document.documentElement;
  root.classList.toggle('fold-book', next?.posture === 'book');
  root.classList.toggle('fold-tabletop', next?.posture === 'tabletop');
  // Open flat: no crease to avoid, but --fold-start/--fold-end still say where
  // the hinge is, so a layout can line its gutter up with it.
  root.classList.toggle('fold-flat', next?.posture === 'flat');
  root.style.setProperty('--fold-start', next ? `${next.start}px` : '0px');
  root.style.setProperty('--fold-end', next ? `${next.end}px` : '0px');
  fold.set(next);
}

let started = false;
export function initFold() {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (window.viewport && 'segments' in window.viewport) {
    const read = () => apply(foldFromSegments(window.viewport.segments));
    window.addEventListener('resize', read);
    window.matchMedia?.('(horizontal-viewport-segments: 2)').addEventListener?.('change', read);
    window.matchMedia?.('(vertical-viewport-segments: 2)').addEventListener?.('change', read);
    read();
  }
}
