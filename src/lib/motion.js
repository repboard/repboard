/**
 * motion.js: Svelte's transitions, skipped when motion is turned off.
 *
 * App.svelte puts `no-animations` on <html> when Settings > Reduce Motion is
 * on or the device asks for reduced motion. That class stops CSS animations,
 * but not Svelte's transitions, which run outside CSS. Components import
 * theirs from here, so one switch covers both.
 */
import * as base from 'svelte/transition';

export function motionOff() {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('no-animations');
}

const quietly = (name) => (node, params) => motionOff() ? { delay: 0, duration: 0 } : base[name](node, params);

export const fade = quietly('fade');
export const fly = quietly('fly');
export const scale = quietly('scale');
export const slide = quietly('slide');
