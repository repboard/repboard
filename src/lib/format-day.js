import { get } from 'svelte/store';
import { dateFormat } from '../stores/settings.js';

/** A YYYY-MM-DD date in the app's date format (the Units setting). */
export function formatDay(d, fmt = get(dateFormat)) {
  if (!d) return '';
  const dt = new Date(d + 'T12:00:00');
  if (Number.isNaN(dt.getTime())) return d;
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const dy = String(dt.getDate()).padStart(2, '0');
  if (fmt === 'US') return `${m}/${dy}/${dt.getFullYear()}`;
  if (fmt === 'EU') return `${dy}/${m}/${dt.getFullYear()}`;
  return d;
}
