import { writable, get } from 'svelte/store';
import { restAlert, restAlertVibrate, restAlertTone, restAlertToneId, restPerExercise, notifLocalEnabled, notifRestTimer } from './settings.js';
import { getTone } from '../lib/restTones.js';
import { isNative } from '../lib/platform.js';
import { restLeftMs, pausedRest, resumedRest, extendedRest, REST_ADD_SEC } from '../lib/rest-state.js';
// CLAUDE.md note (LiftTrace + NutriTrace): LocalNotifications MUST be a static
// import. Dynamic `await import('@capacitor/local-notifications')` silently
// fails in the phone app with `.then() is not a function`, so the rest-timer
// finish notification never schedules. Do not change this to dynamic.
import { LocalNotifications } from '@capacitor/local-notifications';

/**
 * Persistent rest-timer state that survives page navigation AND backgrounded
 * tabs. Works off an absolute `endTime` timestamp rather than a fragile
 * setInterval countdown — so even if the browser throttles timers or the
 * user backgrounds the PWA for two minutes, we still know exactly how much
 * time is left when they come back.
 *
 * Countdown UX: three short beeps at the 3 / 2 / 1 second marks (each with
 * a small vibrate), plus a final higher-pitch alert + double vibrate at 0.
 * When the document is hidden we fire a Service Worker notification so the
 * OS can vibrate / sound in the background.
 *
 * A rest can be paused: it then holds what was left (`paused`, `leftMs`)
 * instead of a deadline, nothing counts or rings, and resuming counts on from
 * there (src/lib/rest-state.js). In the phone app, a rest that ends while
 * the app is in the background is said by a notification the phone holds.
 */

const LS_KEY = 'lt:rest-timer';

/** Current timer record, or null if no timer is running. */
export const restTimer = writable(null);
/** Remaining seconds (fractional). 0 when idle. */
export const restRemaining = writable(0);

let _tickInterval = null;
let _beepTimers = [];

// ── Persistence ────────────────────────────────────────────────────────────
function _persist(state) {
  try {
    if (state) localStorage.setItem(LS_KEY, JSON.stringify(state));
    else localStorage.removeItem(LS_KEY);
  } catch {}
}

function _load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (!state) return null;
    // A paused rest has no deadline to run past: it keeps what was left.
    if (state.paused) {
      if (Number(state.leftMs) > 0) return state;
      localStorage.removeItem(LS_KEY);
      return null;
    }
    if (!state.endTime) return null;
    if (state.endTime <= Date.now()) {
      localStorage.removeItem(LS_KEY);
      return null;
    }
    return state;
  } catch { return null; }
}

// ── Audio ──────────────────────────────────────────────────────────────────
let _audioCtx = null;
function _tone(frequency, durationMs, gainPeak = 0.28, oscType = 'sine') {
  try {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (!_audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      _audioCtx = new Ctx();
    }
    const ctx = _audioCtx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = oscType;
    osc.frequency.value = frequency;
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.linearRampToValueAtTime(0, now + (durationMs / 1000));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (durationMs / 1000) + 0.02);
  } catch {}
}

function _playPresetCountdown(n) {
  const preset = getTone(get(restAlertToneId));
  const cue = preset.countdown?.(n);
  if (!cue) return;
  _tone(cue.freq, cue.ms, cue.gain ?? 0.22, cue.type || 'sine');
}

function _playPresetFinale() {
  const preset = getTone(get(restAlertToneId));
  for (const step of (preset.finale || [])) {
    setTimeout(() => _tone(step.freq, step.ms, step.gain ?? 0.28, step.type || 'sine'), step.delayMs || 0);
  }
}

// Play a preset without going through the rest-timer state machine — used by
// the Settings preview button so users can sample each tone before picking.
export function previewRestTone(id) {
  const preset = getTone(id);
  // Short countdown taste + finale
  const c3 = preset.countdown?.(3);
  const c1 = preset.countdown?.(1);
  let t = 0;
  if (c3) { setTimeout(() => _tone(c3.freq, c3.ms, c3.gain ?? 0.22, c3.type || 'sine'), t); t += 200; }
  if (c1) { setTimeout(() => _tone(c1.freq, c1.ms, c1.gain ?? 0.22, c1.type || 'sine'), t); t += 200; }
  for (const step of (preset.finale || [])) {
    setTimeout(() => _tone(step.freq, step.ms, step.gain ?? 0.28, step.type || 'sine'), t + (step.delayMs || 0));
  }
}

function _vibrate(pattern) {
  // Routed through haptics shim so Capacitor builds get native impact feedback
  // instead of relying on the WebView's flaky navigator.vibrate.
  import('../lib/haptics.js').then(m => m.haptic(pattern)).catch(() => {});
}

// ── Scheduled countdown cues (3s / 2s / 1s / 0s) ───────────────────────────
function _clearBeeps() {
  for (const t of _beepTimers) clearTimeout(t);
  _beepTimers = [];
}

function _scheduleBeeps(endTime) {
  _clearBeeps();
  const offsets = [
    { at: endTime - 3000, action: () => _countdownCue(3) },
    { at: endTime - 2000, action: () => _countdownCue(2) },
    { at: endTime - 1000, action: () => _countdownCue(1) },
    { at: endTime,        action: () => _finish()       },
  ];
  const now = Date.now();
  for (const { at, action } of offsets) {
    const delay = at - now;
    if (delay < -100) continue; // already passed, skip
    _beepTimers.push(setTimeout(action, Math.max(0, delay)));
  }
}

function _countdownCue(n) {
  // When the page is backgrounded (or the device screen is off), Web Audio
  // is suspended so the synthesized countdown beep never plays. Fall back
  // to a Service Worker notification so the OS provides a haptic cue.
  // The 0s "Rest complete" notification is still handled by _finish().
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  if (hidden) {
    _bgCountdownNotify(n);
    return;
  }
  if (get(restAlertTone))    _playPresetCountdown(n);
  if (get(restAlertVibrate)) _vibrate(40);
}

/**
 * Sound + vibration cue for the hold timer (issue #89), reusing the rest
 * timer's tone preset and honouring the same Tone and Vibrate settings, so a
 * user who silenced rest alerts is not surprised by beeps from a plank.
 * Foreground only: a hold is done looking at the phone, and the rest timer's
 * background notification path would say "rest" about a set.
 *
 * kind: 'count' (n = 3, 2 or 1) or 'go' (start of the hold, and the moment
 * the target time is reached).
 */
export function playTimerCue(kind, n = 1) {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (kind === 'count') {
    if (get(restAlertTone))    _playPresetCountdown(n);
    if (get(restAlertVibrate)) _vibrate(40);
    return;
  }
  if (get(restAlertTone))    _playPresetFinale();
  if (get(restAlertVibrate)) _vibrate([80, 60, 80]);
}

// ── The phone app's "Rest complete" notification ──────────────────────────
// Scheduled with the phone while the app is in the background, since its own
// timers stop there; in front, the app plays the countdown itself.
const REST_NOTICE_ID = 9001;

/**
 * Whether this device shows the rest's notifications: Device Notifications
 * and Rest Timer, in Settings, Notifications (#182). Off, the rest still
 * runs, rings and buzzes in the app (Settings, Workout).
 */
function _restNotices() {
  return !!get(notifLocalEnabled) && !!get(notifRestTimer);
}

let _askedNative = false;
async function _askNativePermission() {
  if (_askedNative || !isNative || !_restNotices()) return;
  _askedNative = true;
  try { await LocalNotifications.requestPermissions(); }
  catch (e) { console.warn('[restTimer] permission request failed:', e?.message || e); }
}

async function _scheduleNativeFinish(state) {
  if (!isNative || !state || !_restNotices()) return;
  try {
    await _askNativePermission();
    // Paused, skipped or moved while that was asked, or the app is back in
    // front: whoever moved the rest has scheduled its own, and in front the
    // app counts down itself.
    const cur = get(restTimer);
    if (document.visibilityState !== 'hidden' || !cur || cur.paused || cur.endTime !== state.endTime) return;
    // The same id replaces the one before it, so +30s needs no cancel first.
    await LocalNotifications.schedule({
      notifications: [{
        id:       REST_NOTICE_ID,
        title:    'Rest complete',
        body:     state.exerciseName ? `Ready for your next ${state.exerciseName} set` : 'Back to work!',
        schedule: { at: new Date(state.endTime), allowWhileIdle: true },
      }],
    });
  } catch (e) {
    console.warn('[restTimer] _scheduleNativeFinish failed:', e?.message || e);
  }
}

async function _cancelNativeFinish() {
  if (!isNative) return;
  try {
    await LocalNotifications.cancel({ notifications: [{ id: REST_NOTICE_ID }] });
  } catch (e) {
    console.warn('[restTimer] _cancelNativeFinish failed:', e?.message || e);
  }
}

async function _bgCountdownNotify(n) {
  try {
    if (!_restNotices()) return;
    if (!('serviceWorker' in navigator) || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg?.showNotification) return;
    // Tag + renotify=false so successive 3/2/1 replace each other instead
    // of stacking. Silent stays true — the OS just vibrates per the pattern.
    // Audible "Rest complete" comes at 0 via _finish().
    await reg.showNotification(`Rest: ${n}`, {
      tag: 'rest-timer-countdown',
      silent: true,
      vibrate: get(restAlertVibrate) ? [40] : [],
      renotify: false,
      requireInteraction: false,
    });
    // Auto-dismiss after a short while so a stale "Rest: 1" doesn't linger
    // on the lock screen after the rest finishes.
    setTimeout(() => {
      reg.getNotifications({ tag: 'rest-timer-countdown' })
        .then(ns => ns.forEach(nn => nn.close()))
        .catch(() => {});
    }, 1500);
  } catch {}
}

async function _finish() {
  const state = get(restTimer);
  // A paused rest has no zero to reach (its beeps were cleared on pausing).
  if (state?.paused) return;
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';

  if (hidden) {
    // PWA path: service worker notification (no-op on Capacitor since the
    // SW is unregistered there; the notification scheduled when the app
    // went to the background comes from the phone instead).
    try {
      if (!isNative && _restNotices() && 'serviceWorker' in navigator && 'Notification' in window) {
        if (Notification.permission === 'default') await Notification.requestPermission();
        if (Notification.permission === 'granted') {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg?.showNotification) {
            reg.showNotification('Rest complete', {
              body: state?.exerciseName ? `Ready for your next ${state.exerciseName} set` : 'Back to work!',
              icon: '/icons/icon-192.png',
              badge: '/icons/icon-192.png',
              tag: 'rest-timer',
              vibrate: get(restAlertVibrate) ? [180, 80, 180, 80, 220] : [],
              silent: !get(restAlertTone),
              renotify: true,
            });
          }
        }
      }
    } catch {}
  } else {
    // Foreground: cancel the scheduled OS notification (if any) so the
    // user doesn't get a duplicate cue, then play the in-app finale.
    _cancelNativeFinish();
    if (get(restAlertTone)) _playPresetFinale();
    if (get(restAlertVibrate)) _vibrate([180, 80, 180]);
  }

  // Linger briefly so 0:00 flashes, then clear in-app state. Pass
  // _keepNativeNotif so we don't cancel the OS notification that just
  // fired — when the app is backgrounded the WebView often resumes
  // briefly when the alarm fires (notification posted, sound + vibrate
  // playing), and an indiscriminate cancel here would dismiss the
  // notification before the user even sees it. Manual stop / skip-set
  // paths still cancel as normal.
  setTimeout(() => stopRest(false, { keepNativeNotif: true }), 700);
}

// ── Tick loop (for UI updates only, NOT authoritative) ─────────────────────
function _startTick() {
  _stopTick();
  _tickInterval = setInterval(_tick, 250);
  _tick();
}
function _stopTick() {
  if (_tickInterval) { clearInterval(_tickInterval); _tickInterval = null; }
}
function _tick() {
  const state = get(restTimer);
  if (!state) { restRemaining.set(0); return; }
  const remaining = restLeftMs(state) / 1000;
  restRemaining.set(remaining);
  // Paused: the number holds, so there is nothing to tick.
  if (state.paused || remaining <= 0) _stopTick();
}

// ── Public API ─────────────────────────────────────────────────────────────
/** Start a rest. Returns it, or null when none was started. */
export function startRest({ exerciseId, exerciseName, durationSec } = {}) {
  // Prefer per-exercise memory if caller didn't specify
  let total = durationSec;
  if (total == null && exerciseId != null) {
    const memory = get(restPerExercise) || {};
    if (memory[exerciseId]) total = memory[exerciseId];
  }
  if (total == null || total <= 0) return null;
  if (!get(restAlert)) return null;

  // startRest is called from a user gesture (set checkbox tap), the
  // ONLY context where browsers will actually show the Notification
  // permission prompt. Requesting it later from inside _finish's
  // setTimeout silently fails on Chrome / Safari because that callback
  // isn't a user gesture, which is why backgrounded rest cues never
  // alerted on the PWA. Fire-and-forget; the result drives _finish's
  // showNotification gate next time the timer hits zero.
  _ensureNotifyPermission();
  // The phone app's needs the same, and now, with the app in front, is when
  // asking can be answered.
  _askNativePermission();

  const now = Date.now();
  const state = {
    startedAt: now,
    endTime:   now + total * 1000,
    total,
    exerciseId: exerciseId ?? null,
    exerciseName: exerciseName || '',
  };
  restTimer.set(state);
  _persist(state);
  _scheduleBeeps(state.endTime);
  // Only arm the OS notification if the user is already backgrounded,
  // otherwise the in-app Web Audio path handles cues and an OS schedule
  // would double up at -3s. The visibilitychange handler at the bottom of
  // this file re-arms the OS schedule if the user backgrounds mid-timer.
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    _scheduleNativeFinish(state);
  }
  _startTick();
  return state;
}

function _ensureNotifyPermission() {
  try {
    if (!_restNotices()) return;
    if (typeof Notification === 'undefined') return;
    if (Notification.permission !== 'default') return;
    Notification.requestPermission().catch(() => {});
  } catch {}
}

export function addRestTime(extraSec = REST_ADD_SEC) {
  const state = get(restTimer);
  if (!state) return;
  const next = extendedRest(state, extraSec);
  restTimer.set(next);
  _persist(next);
  if (next.paused) {
    restRemaining.set(restLeftMs(next) / 1000);
    return;
  }
  _scheduleBeeps(next.endTime);
  // As at the start: the OS cues only while the app is in the background,
  // or they play over the app's own countdown.
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    _scheduleNativeFinish(next);
  }
  _tick();
}

/** Hold the rest where it is. Nothing counts or rings until it is resumed. */
export function pauseRest() {
  const state = get(restTimer);
  if (!state || state.paused) return;
  const next = pausedRest(state);
  if (restLeftMs(next) <= 0) return;
  restTimer.set(next);
  _persist(next);
  _clearBeeps();
  _stopTick();
  restRemaining.set(restLeftMs(next) / 1000);
  // The OS cues are for a deadline that no longer exists.
  _cancelNativeFinish();
}

/** Count on from what was left. */
export function resumeRest() {
  const state = get(restTimer);
  if (!state || !state.paused) return;
  const next = resumedRest(state);
  if (next.endTime <= Date.now()) { stopRest(false); return; }
  restTimer.set(next);
  _persist(next);
  _scheduleBeeps(next.endTime);
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    _scheduleNativeFinish(next);
  }
  _startTick();
}

export function stopRest(rememberIfFull = true, opts = {}) {
  const { keepNativeNotif = false } = opts;
  const state = get(restTimer);
  // Write back per-exercise memory on natural finish (or skip > 0 remaining)
  if (rememberIfFull && state && state.exerciseId != null && state.total > 0) {
    const memory = get(restPerExercise) || {};
    if (memory[state.exerciseId] !== state.total) {
      restPerExercise.set({ ...memory, [state.exerciseId]: state.total });
    }
  }
  restTimer.set(null);
  restRemaining.set(0);
  _persist(null);
  _clearBeeps();
  if (!keepNativeNotif) _cancelNativeFinish();
  _stopTick();
}

// ── Boot: rehydrate a running timer on page load ───────────────────────────
if (typeof window !== 'undefined') {
  const resumed = _load();
  if (resumed) {
    restTimer.set(resumed);
    if (resumed.paused) restRemaining.set(restLeftMs(resumed) / 1000);
    else {
      _scheduleBeeps(resumed.endTime);
      _startTick();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      const state = get(restTimer);
      if (!state) return;
      _tick();
      if (state.paused) return;
      // Foregrounded: catch up on missed ticks, re-issue any beeps the
      // browser dropped while throttled, and cancel the OS notification:
      // the in-app Web Audio path will fire the countdown + finale now
      // that the WebView is awake again.
      _scheduleBeeps(state.endTime);
      _cancelNativeFinish();
    } else {
      const state = get(restTimer);
      if (!state || state.paused) return;
      // Backgrounded: the app's own timers stop, so the phone holds the
      // notification for the end of the rest.
      _scheduleNativeFinish(state);
    }
  });
}

// Rest notifications turned off mid-rest (#182): the scheduled one goes.
if (isNative) {
  for (const setting of [notifLocalEnabled, notifRestTimer]) {
    setting.subscribe(() => { if (!_restNotices()) _cancelNativeFinish(); });
  }
}
