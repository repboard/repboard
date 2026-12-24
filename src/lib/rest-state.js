/**
 * rest-state.js: the arithmetic of a rest between sets, kept apart from the
 * store so it can be tested on its own.
 *
 * A running rest is a deadline (`endTime`). A paused one is the time that was
 * left when it was paused (`leftMs`), because a deadline keeps moving closer
 * while nobody is resting and a paused rest must not. Resuming turns what was
 * left back into a deadline from now.
 */

/** What "+30s" adds, on the rest bar. */
export const REST_ADD_SEC = 30;

/** Milliseconds left, paused or not. Never negative. */
export function restLeftMs(state, now = Date.now()) {
  if (!state) return 0;
  if (state.paused) return Math.max(0, Number(state.leftMs) || 0);
  return Math.max(0, (Number(state.endTime) || 0) - now);
}

/** Still something to rest for: counting, or paused with time left. */
export function restIsLive(state, now = Date.now()) {
  return !!state && restLeftMs(state, now) > 0;
}

/** How far through the rest is, 0 to 1, as the rest bar fills. */
export function restProgress(state, now = Date.now()) {
  const total = Number(state?.total) || 0;
  if (!state || total <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - restLeftMs(state, now) / 1000 / total));
}

/** The rest held where it is. A paused rest is returned as it was. */
export function pausedRest(state, now = Date.now()) {
  if (!state || state.paused) return state;
  return { ...state, paused: true, leftMs: restLeftMs(state, now) };
}

/** Counting again from what was left. A running rest is returned as it was. */
export function resumedRest(state, now = Date.now()) {
  if (!state || !state.paused) return state;
  const left = restLeftMs(state, now);
  const { paused, leftMs, ...rest } = state;
  return { ...rest, endTime: now + left };
}

/** More rest, whether it is counting or paused. */
export function extendedRest(state, sec = REST_ADD_SEC, now = Date.now()) {
  if (!state) return state;
  const add = Math.max(0, Number(sec) || 0);
  const total = (Number(state.total) || 0) + add;
  if (state.paused) return { ...state, total, leftMs: restLeftMs(state, now) + add * 1000 };
  return { ...state, total, endTime: (Number(state.endTime) || now) + add * 1000 };
}
