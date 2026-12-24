/**
 * updates.js: the update check.
 *
 * In a browser this asks the instance, which asks GitHub (and only when an
 * admin has said it may), so a page load never reaches GitHub from the
 * visitor's own address. The new app bundle itself comes with the service
 * worker (lib/pwa-update.js); this says when the server is behind a release.
 * The phone app doesn't check: its store updates it.
 *
 * Channels, which release the server is compared against:
 * - stable: /releases/latest
 * - dev:    the newest numbered pre-release, v<M>.<m>.<p>-dev.<n>
 */
import { writable } from 'svelte/store';
import { APP_VERSION } from './version.js';
import { isNative } from './platform.js';
import { DB } from './db.js';

const CSRF_KEY = 'lt:csrf';   // this app's CSRF token in localStorage
const CACHE_KEY_LAST_CHECK   = 'wl_updates_last_check';   // ISO string
const CACHE_KEY_LATEST       = 'wl_updates_latest';       // JSON blob
const CACHE_KEY_SKIP_VERSION = 'wl_updates_skip_version'; // version string user chose to skip
const CACHE_KEY_CHANNEL      = 'wl_updates_channel';      // 'stable' | 'dev'
const CACHE_KEY_AUTO_CHECK   = 'wl_updates_auto_check';   // '1' | '0'

// Cadence in HOURS the user can pick in Settings → Updates. 0 = manual
// only (turns off every auto-check path — mount, visibility change, and
// the once-per-24h refresh below). Anything else is the throttle
// between real GitHub API calls; a check attempted inside the window
// resolves from the cached blob instead of hitting the network.
function _throttleMs() {
  const hours = Number(DB.getSetting('updateCheckInterval', 4)) || 0;
  if (!hours || hours < 0) return Infinity;         // manual only
  return Math.max(1, hours) * 60 * 60 * 1000;
}

// Shared reactive store for "there is an update available that the
// user hasn't already dismissed". Drives the top banner AND the dot
// on the Settings nav icon so both surfaces stay in sync with a single
// source of truth. Also holds the latest release blob so callers can
// render the version number without re-checking.
export const updateAvailable = writable({ available: false, latest: null });

/**
 * Parse a semver-like tag into { base:[M,m,p], pre:[…] }.
 * `pre` is the pre-release identifier chain (semver §9): each hyphen-
 * separated segment after the base version, split into dot-separated
 * identifiers. Numeric identifiers become numbers so `dev.10 > dev.9`.
 * Returns null for unparseable input.
 *
 * Examples:
 *   v1.0.4          → { base:[1,0,4], pre:[] }
 *   v1.1.0-dev.1    → { base:[1,1,0], pre:['dev', 1] }
 *   v1.1.0-dev.10   → { base:[1,1,0], pre:['dev', 10] }
 *   v1.1.0-rc.2     → { base:[1,1,0], pre:['rc', 2] }
 */
function _parseSemver(tag) {
  if (!tag) return null;
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(tag);
  if (!m) return null;
  const base = [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
  const pre = m[4]
    ? m[4].split('.').map(s => /^\d+$/.test(s) ? parseInt(s, 10) : s)
    : [];
  return { base, pre };
}

/**
 * Compare two semver-like tags. Returns 1 if a > b, -1 if a < b, 0 if equal
 * or unparseable. Follows the semver §11 precedence rules for pre-release
 * identifiers: numeric identifiers have lower precedence than
 * non-numeric; longer identifier chains outrank shorter identical
 * prefixes; a version with a pre-release identifier is LOWER precedence
 * than the same base without one (so `1.1.0 > 1.1.0-dev.1`, matching
 * "final release beats any pre-release for that version").
 */
export function compareSemver(a, b) {
  const pa = _parseSemver(a);
  const pb = _parseSemver(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa.base[i] > pb.base[i]) return 1;
    if (pa.base[i] < pb.base[i]) return -1;
  }
  // Base versions equal → pre-release comparison.
  // Empty pre-release (final release) outranks any pre-release.
  if (pa.pre.length === 0 && pb.pre.length === 0) return 0;
  if (pa.pre.length === 0) return 1;
  if (pb.pre.length === 0) return -1;
  const n = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < n; i++) {
    const ai = pa.pre[i], bi = pb.pre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (typeof ai === 'number' && typeof bi === 'number') {
      if (ai > bi) return 1;
      if (ai < bi) return -1;
      continue;
    }
    if (typeof ai === 'number') return -1;
    if (typeof bi === 'number') return 1;
    if (ai > bi) return 1;
    if (ai < bi) return -1;
  }
  return 0;
}

export function getChannel() {
  try {
    return localStorage.getItem(CACHE_KEY_CHANNEL) || 'stable';
  } catch { return 'stable'; }
}

export function setChannel(channel) {
  try { localStorage.setItem(CACHE_KEY_CHANNEL, channel); } catch {}
}

/**
 * Whether this device may check for updates.
 *
 * Off until answered: setup asks, and an unanswered install checks nothing.
 * A device that was already using the app keeps checking, through
 * migrateAutoCheck() below.
 */
export function getAutoCheck() {
  try {
    return localStorage.getItem(CACHE_KEY_AUTO_CHECK) === '1';
  } catch { return false; }
}

/** True when nobody has answered yet (setup should ask). */
export function autoCheckAnswered() {
  try { return localStorage.getItem(CACHE_KEY_AUTO_CHECK) !== null; } catch { return true; }
}

/**
 * An install that predates the question was checking every 4 hours, so it
 * carries on. Only a device with no history starts unanswered, which is the
 * one the wizard is about to ask. Runs once at startup.
 */
export function migrateAutoCheck() {
  try {
    if (localStorage.getItem(CACHE_KEY_AUTO_CHECK) !== null) return;
    const used = !!DB.getSetting('setupComplete', false) || !!localStorage.getItem(CACHE_KEY_CHANNEL)
      || !!localStorage.getItem(CACHE_KEY_LATEST) || !!localStorage.getItem('nt_token');
    if (used) localStorage.setItem(CACHE_KEY_AUTO_CHECK, '1');
  } catch { /* storage unavailable: treated as unanswered */ }
}

export function setAutoCheck(on) {
  try { localStorage.setItem(CACHE_KEY_AUTO_CHECK, on ? '1' : '0'); } catch {}
}

export function getLastChecked() {
  try {
    const v = localStorage.getItem(CACHE_KEY_LAST_CHECK);
    return v ? new Date(v) : null;
  } catch { return null; }
}

export function getSkippedVersion() {
  try { return localStorage.getItem(CACHE_KEY_SKIP_VERSION) || ''; }
  catch { return ''; }
}

export function skipVersion(v) {
  try { localStorage.setItem(CACHE_KEY_SKIP_VERSION, v); } catch {}
}

/** Return the cached latest-release blob if within throttle window, else null. */
function _getCachedLatest() {
  try {
    const last = localStorage.getItem(CACHE_KEY_LAST_CHECK);
    if (!last) return null;
    if (Date.now() - new Date(last).getTime() > _throttleMs()) return null;
    const raw = localStorage.getItem(CACHE_KEY_LATEST);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

/** Refresh the shared reactive store from the latest cached blob +
 *  current skip-version. Idempotent, safe to call any time. */
export function refreshUpdateAvailableStore() {
  try {
    const raw = localStorage.getItem(CACHE_KEY_LATEST);
    const latest = raw ? JSON.parse(raw) : null;
    const skipped = getSkippedVersion();
    const available = !!(latest && isUpdateAvailable(latest) && skipped !== latest.version);
    updateAvailable.set({ available, latest: available ? latest : null });
  } catch {
    updateAvailable.set({ available: false, latest: null });
  }
}

/** Mark a version as skipped/dismissed. Clears both the banner and
 *  the Settings-nav dot in one call by refreshing the shared store. */
export function dismissForVersion(version) {
  if (version) skipVersion(version);
  refreshUpdateAvailableStore();
}

/**
 * The browser's path: ask this instance, which asks GitHub (and caches the
 * answer for a day). Returns null when the instance has update checks off,
 * or when the person isn't an admin, so no banner appears for someone who
 * couldn't act on it anyway.
 */
async function _latestViaServer({ force = false } = {}) {
  const status = await checkServerUpdate({ force });
  if (!status || status.disabled || !status.latest) return null;
  const result = {
    version:     status.latest,
    name:        status.latest,
    notes:       status.notes || '',
    notesUrl:    status.notesUrl || '',
    publishedAt: status.publishedAt || '',
  };
  try {
    localStorage.setItem(CACHE_KEY_LAST_CHECK, new Date().toISOString());
    localStorage.setItem(CACHE_KEY_LATEST, JSON.stringify(result));
  } catch {}
  refreshUpdateAvailableStore();
  return result;
}

/** The latest release, from the last answer while it's fresh unless `force`. */
export async function checkForUpdate({ force = false } = {}) {
  if (isNative) return null;
  if (!force) {
    const cached = _getCachedLatest();
    if (cached) return cached;
  }
  return await _latestViaServer({ force });
}

/** True when `latest.version` is strictly greater than the running APP_VERSION. */
export function isUpdateAvailable(latest) {
  if (!latest || !latest.version) return false;
  return compareSemver(latest.version, APP_VERSION) > 0;
}

/** Format an ISO date for the "Last checked: X ago" label. */
export function formatAgo(dateOrIso) {
  if (!dateOrIso) return '';
  const d = dateOrIso instanceof Date ? dateOrIso : new Date(dateOrIso);
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  return `${days}d ago`;
}

/**
 * Fetch server-update status (PWA + admin only path). Passes the user's
 * current channel to the server so a Dev-channel PWA admin sees
 * whether the running server is behind the latest -dev.N release
 * (not the stable one). Server caches per-channel for 24h; pass
 * force=true to bypass that cache (used by the manual "Check Now"
 * button so a newly-published -dev.N is picked up immediately).
 *
 * Returns { current, latest, channel, available, notes_url, checked_at }
 * or null on failure / non-admin / native app (not applicable).
 */
/**
 * Tell the instance whether it may ask GitHub. Admin only; for anyone else
 * the call is refused and only this device's own answer applies.
 */
export async function setServerUpdateCheck(enabled) {
  try {
    const { apiUrl } = await import('./platform.js');
    const csrf = !isNative ? localStorage.getItem(CSRF_KEY) : null;
    const res = await fetch(apiUrl('/api/updates/config'), {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
      body: JSON.stringify({ enabled: !!enabled }),
    });
    return res.ok;
  } catch { return false; }
}

export async function checkServerUpdate({ force = false } = {}) {
  if (isNative) return null; // Server-update banner is PWA-only.
  try {
    const { apiUrl } = await import('./platform.js');
    const channel = (getChannel() === 'dev' || getChannel() === 'beta') ? 'dev' : 'stable';
    const qs = `?channel=${channel}${force ? '&force=1' : ''}`;
    const res = await fetch(apiUrl(`/api/updates/server-status${qs}`), {
      credentials: 'include',
    });
    if (res.status === 403) return null; // Non-admin — no banner.
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}
