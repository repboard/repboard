/**
 * coaching-view.js: small shared helpers for the Coach and Coaching screens.
 */
import { formatDay } from './format-day.js';

export { formatDay };

/** A server timestamp ("YYYY-MM-DD HH:MM:SS", UTC) as a local YYYY-MM-DD. */
export function localDay(ts) {
  if (!ts) return null;
  const dt = new Date(String(ts).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? '' : 'Z'));
  if (Number.isNaN(dt.getTime())) return null;
  return dt.toLocaleDateString('sv-SE');
}

/** A server timestamp as a day in the app's date format. */
export const formatServerDay = (ts, fmt) => formatDay(localDay(ts), fmt);

/** The message for a failed coaching call: offline says so plainly. */
export function coachingErrorText(e, t) {
  if (e?.offline) return t('coaching.needs_connection');
  return e?.message || t('coaching.something_failed');
}
