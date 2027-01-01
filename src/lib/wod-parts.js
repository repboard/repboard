/**
 * wod-parts.js: a Hyrox race or sim as the runs and stations it is made of,
 * each of which can have a time. Only these: a race reports them and a watch
 * laps them, where nobody knows their third round of deadlifts in DT. Read
 * from the description, so one typed by hand works the same way:
 *
 *   Run 1 km before each station
 *   1. SkiErg 1000 m
 *   2. Sled push 50 m
 */
import { parseClock } from './wod.js';

const BEFORE_EACH = /^(.+?)\s+before each station\b/i;
const NUMBERED = /^\d+[.)]\s+/;
// Every change between run and station, as a race adds it up: one time.
const ROXZONE = /^roxzone\b/i;

/**
 * { parts, notes }: the parts in the order done, and the lines that aren't
 * one. No parts for any other WOD, whose only time is its score.
 */
export function wodParts(wod) {
  const parts = [], notes = [];
  if (wod?.format !== 'for_time' || typeof wod.description !== 'string') return { parts, notes };
  let run = null;
  for (const raw of wod.description.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const before = line.match(BEFORE_EACH);
    if (before) { run = before[1]; notes.push(line); }
    else if (!run) notes.push(line);
    else if (ROXZONE.test(line)) parts.push(line);
    else parts.push(run, line.replace(NUMBERED, ''));
  }
  return parts.length ? { parts, notes } : { parts: [], notes: [] };
}

/**
 * Each part with its time in seconds, or null. Kept times go by place while
 * the number of parts is the same, so correcting a weight in the text loses
 * nothing; otherwise by name.
 */
export function partTimes(wod) {
  const { parts } = wodParts(wod);
  const kept = Array.isArray(wod?.splits) ? [...wod.splits] : [];
  const sameLength = kept.length === parts.length;
  return parts.map((name, i) => {
    let found = null;
    if (sameLength) found = kept[i];
    else {
      const at = kept.findIndex((s) => s?.name === name);
      if (at >= 0) [found] = kept.splice(at, 1);
    }
    return { name, time_sec: found?.time_sec ?? null };
  });
}

/** What the part times add up to, and how many there are. */
export function timesTotal(rows) {
  const times = rows.map((r) => r.time_sec).filter((t) => t > 0);
  return { count: times.length, sec: times.reduce((a, b) => a + b, 0) };
}

/**
 * A time as typed. The phone's number pad has no colon, so digits alone fill
 * from the right: "432" is 4:32, "10205" is 1:02:05, "90" is 1:30. A dot does
 * for a colon too. Null when it isn't a time.
 */
export function typedClock(text) {
  const t = String(text ?? '').trim().replace(/[.,]/g, ':');
  if (!/^\d{1,6}$/.test(t)) return parseClock(t);
  if (t.length <= 2) return Number(t) || null;
  const sec = t.slice(-2), min = t.slice(-4, -2), hour = t.slice(0, -4);
  return parseClock(hour ? `${hour}:${min}:${sec}` : `${min}:${sec}`);
}
