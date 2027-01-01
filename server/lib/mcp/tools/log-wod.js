/**
 * MCP tool: log_wod (write)
 *
 * Log a workout of the day (WOD) on a day's workout: its format, Rx or
 * scaled, and its score. A known benchmark (Fran, Cindy, …) needs only
 * its name and score — format, description and cap come with it. The WOD
 * goes on the day's workout that already has it, else the first with no
 * WOD, else the first, and a scored WOD is never replaced unless asked.
 * Rules are src/lib/wod.js; benchmarks are src/lib/wod-benchmarks.js.
 */
import { z } from 'zod';
import db from '../../../db.js';
import { DATE_RE, todayLocal, toolResult, toolError, validateDateRange } from '../_util.js';
import { WOD_FORMATS, SCALINGS, cleanWod, parseClock, fmtScore } from '../../../../src/lib/wod.js';
import { BENCHMARKS, ownWeights } from '../../../../src/lib/wod-benchmarks.js';
import { userGender } from './get-profile.js';
import { stampTimes } from '../../field-sync.js';
import { allLogged } from '../_workout-write.js';
import { toId } from '../../exercise-access.js';

const _sent = (v) => v !== undefined && v !== null;
const _sameName = (a, b) => typeof a === 'string' && typeof b === 'string'
  && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Core mutation, shared by the MCP tool below and the public REST API at
 * POST /api/v1/workouts/:date/wod. The REST route hands its body straight
 * in, so everything is validated here; throws a plain Error on bad input.
 */
export function logWodCore(userId, { name, format, description, time_cap, scaling, time, time_sec, capped, rounds, reps, date, workout_id, replace } = {}) {
  const day = date || todayLocal();
  if (typeof day !== 'string' || validateDateRange(day, null)) {
    throw new Error(`Invalid date '${day}'; expected YYYY-MM-DD.`);
  }

  let formatSent = null;
  if (_sent(format)) {
    if (typeof format !== 'string' || !WOD_FORMATS.includes(format.trim().toLowerCase())) {
      throw new Error(`Invalid format '${format}'; send one of ${WOD_FORMATS.join(', ')}.`);
    }
    formatSent = format.trim().toLowerCase();
  }

  let nameSent = null;
  if (_sent(name)) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('name must be text, for example "Fran" or "Tuesday".');
    }
    nameSent = name.trim();
    if (nameSent.length > 100) throw new Error('name can be 100 characters at most.');
  }

  let descriptionSent = false;
  if (_sent(description)) {
    if (typeof description !== 'string') throw new Error('description must be text.');
    if (description.trim().length > 2000) throw new Error('description can be 2,000 characters at most.');
    descriptionSent = true;
  }

  let scalingSent = null;
  if (_sent(scaling)) {
    if (typeof scaling !== 'string' || !SCALINGS.includes(scaling.trim().toLowerCase())) {
      throw new Error(`Invalid scaling '${scaling}'; send "rx" or "scaled", or leave it out.`);
    }
    scalingSent = scaling.trim().toLowerCase();
  }

  // Numbers are whole and not negative; time_sec is above zero.
  const whole = (value, field, min) => {
    if (!_sent(value)) return null;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
      throw new Error(`${field} must be a whole number of ${min} or more.`);
    }
    return value;
  };
  const timeSec = whole(time_sec, 'time_sec', 1);
  const roundsVal = whole(rounds, 'rounds', 0);
  const repsVal = whole(reps, 'reps', 0);

  let capSec = null;
  if (_sent(time_cap)) {
    if (typeof time_cap !== 'string' || (capSec = parseClock(time_cap)) == null) {
      throw new Error('time_cap must be clock text like "20:00".');
    }
  }
  let timeClock = null;
  if (_sent(time)) {
    if (typeof time !== 'string' || (timeClock = parseClock(time)) == null) {
      throw new Error('time must be clock text like "4:32" or "1:02:05".');
    }
  }
  if (_sent(capped) && typeof capped !== 'boolean') {
    throw new Error('capped must be true or false.');
  }
  const isCapped = capped === true;

  let workoutId = null;
  if (_sent(workout_id) && workout_id !== '') {
    workoutId = toId(workout_id);
    if (workoutId == null) {
      throw new Error('workout_id must be a workout id.');
    }
  }
  if (_sent(replace) && typeof replace !== 'boolean') {
    throw new Error('replace must be true or false.');
  }

  return db.transaction(() => {
    const live = db.prepare(
      'SELECT * FROM workout_log WHERE user_id = ? AND date = ? AND deleted_at IS NULL ORDER BY session_seq ASC, id ASC'
    ).all(userId, day);

    // The workout of the day: the one asked for, else the one with this
    // WOD planned, else the one with it already scored (so a repeat or a
    // correction finds it, rather than a second workout), else the first
    // with no WOD, else the first.
    let target = null;
    if (workoutId != null) {
      target = live.find(r => Number(r.id) === workoutId) || null;
      if (!target) throw new Error(`No workout ${workoutId} on ${day}. Send a workout_id from that date, or leave it out.`);
    } else {
      const holding = (test) => live.find(r => {
        const w = cleanWod(r.wod);
        return w && test(w) && (!formatSent || w.format === formatSent);
      }) || null;
      target = holding(w => !w.score && (!nameSent || _sameName(w.name, nameSent)));
      if (!target && nameSent) target = holding(w => _sameName(w.name, nameSent));
      if (!target) target = live.find(r => !cleanWod(r.wod)) || live[0] || null;
    }

    // The format, when not sent: the target's own WOD when this call is
    // about it, else the benchmark of that name.
    let format = formatSent;
    if (!format) {
      const tw = target ? cleanWod(target.wod) : null;
      if (tw && (!nameSent || _sameName(tw.name, nameSent))) {
        format = tw.format;
      } else if (nameSent) {
        const b = BENCHMARKS.find(x => _sameName(x.name, nameSent));
        if (b) format = b.format;
      }
      if (!format) {
        throw new Error(nameSent
          ? `Send a format for '${nameSent}': one of ${WOD_FORMATS.join(', ')}.`
          : `Send a format: one of ${WOD_FORMATS.join(', ')}.`);
      }
    }
    const known = nameSent ? (BENCHMARKS.find(x => _sameName(x.name, nameSent)) || null) : null;
    const useBenchmark = !!(known && known.format === format);
    // With the user's own weight of each men / women pair.
    const benchmark = useBenchmark ? { ...known, description: ownWeights(known.description, userGender(userId)) } : null;

    // Only what the format is scored in; a field it doesn't use is an
    // error. No score field at all means no score yet.
    const hasTime = timeClock != null, hasTimeSec = timeSec != null;
    const hasRounds = roundsVal != null, hasReps = repsVal != null;
    let score = null;
    if (format === 'for_time') {
      if (hasTime && hasTimeSec) throw new Error('Send time or time_sec, not both.');
      if (isCapped && (hasTime || hasTimeSec)) {
        throw new Error('A capped finish takes no time; send capped: true (and reps when you have them) instead of time or time_sec.');
      }
      if (hasRounds) throw new Error('for_time is scored by time, not rounds; send time, time_sec, or capped: true instead.');
      if (!isCapped && hasReps) throw new Error('for_time reps count only for a capped finish; send capped: true with reps, or a time.');
      if (isCapped) { score = { capped: true, reps: repsVal ?? 0 }; }
      else if (hasTime || hasTimeSec) { score = { time_sec: hasTime ? timeClock : timeSec }; }
    } else if (format === 'amrap' || format === 'emom') {
      if (hasTime || hasTimeSec) throw new Error(`${format} is scored by rounds and reps, not a time; send rounds and/or reps instead.`);
      if (isCapped) throw new Error(`${format} has no capped finish; send rounds and/or reps instead.`);
      if (hasRounds || hasReps) {
        if ((roundsVal ?? 0) === 0 && (repsVal ?? 0) === 0) {
          throw new Error(`${format} needs rounds and/or reps above zero.`);
        }
        score = { rounds: roundsVal ?? 0, reps: repsVal ?? 0 };
      }
    } else { // ladder
      if (hasTime || hasTimeSec) throw new Error('ladder is scored by reps, not a time; send reps instead.');
      if (isCapped) throw new Error('ladder has no capped finish; send reps instead.');
      if (hasRounds) throw new Error('ladder is scored by reps, not rounds; send reps instead.');
      if (hasReps) {
        if (repsVal === 0) throw new Error('ladder needs reps above zero.');
        score = { reps: repsVal };
      }
    }

    // What this call describes, fresh: a benchmark fills name as written
    // there, description and cap, when they are not sent.
    const fresh = cleanWod({
      format,
      name: useBenchmark ? benchmark.name : nameSent,
      description: descriptionSent ? description : (useBenchmark ? benchmark.description : null),
      cap_sec: capSec != null ? capSec : (useBenchmark ? (benchmark.cap_sec ?? null) : null),
      scaling: scalingSent,
      score,
    });

    if (!target) {
      // After every row of the date, deleted ones too, so the new one
      // never reuses a sequence a deleted row held.
      const seq = db.prepare(
        'SELECT COALESCE(MAX(session_seq), -1) + 1 AS n FROM workout_log WHERE user_id = ? AND date = ?'
      ).get(userId, day).n;
      const id = db.prepare(
        'INSERT INTO workout_log (user_id, date, exercises, wod, completed, session_seq, field_times) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(userId, day, '[]', JSON.stringify(fresh), fresh.score ? 1 : 0, seq,
        JSON.stringify({ _base: new Date().toISOString() })).lastInsertRowid;
      return { ok: true, date: day, workout_id: id, wod: fresh, score_text: fmtScore(fresh.format, fresh.score) };
    }

    const existing = cleanWod(target.wod);
    let candidate = fresh;
    if (existing) {
      // The same WOD: what is sent replaces, the rest stays, whether that
      // scores a planned one or corrects a scored one. Any other WOD is
      // built fresh. Over a score, or another WOD, only with replace.
      const same = existing.format === format && (!nameSent || _sameName(existing.name, nameSent));
      const fillable = same && !existing.score;
      if (same) {
        const extra = fillable && useBenchmark ? benchmark : {};
        candidate = cleanWod({
          format,
          name: existing.name,
          description: descriptionSent ? description : (existing.description ?? extra.description),
          cap_sec: capSec ?? existing.cap_sec ?? extra.cap_sec,
          scaling: scalingSent ?? existing.scaling,
          score: score ?? existing.score,
          splits: existing.splits,
        });
      }
      // The same WOD again is the same WOD once.
      if (JSON.stringify(candidate) === JSON.stringify(existing)) {
        return { ok: true, date: day, workout_id: target.id, wod: existing, score_text: fmtScore(existing.format, existing.score) };
      }
      if (!replace && !fillable) {
        const done = existing.score ? `, scored ${fmtScore(existing.format, existing.score)}` : '';
        throw new Error(`This workout on ${day} already has a WOD: ${existing.name || existing.format}${done}. ` +
          'Pass replace: true to replace it, or a workout_id for another workout.');
      }
    }

    // Only the WOD changes; the day's lifts, name and other field times
    // stay. Scored with nothing else left to do, the workout is finished.
    let lifts = [];
    try { lifts = JSON.parse(target.exercises || '[]') || []; } catch { /* unreadable: left as it is */ }
    const finished = !target.completed && allLogged(lifts, JSON.stringify(candidate));
    const times = stampTimes(target.field_times, finished ? ['wod', 'completed'] : ['wod'], Date.now());
    db.prepare('UPDATE workout_log SET wod = ?, completed = ?, field_times = ? WHERE id = ?')
      .run(JSON.stringify(candidate), finished || target.completed ? 1 : 0, JSON.stringify(times), target.id);
    return { ok: true, date: day, workout_id: target.id, wod: candidate, score_text: fmtScore(candidate.format, candidate.score) };
  })();
}

export function registerLogWod(server, { userId }) {
  server.registerTool(
    'log_wod',
    {
      title: 'Log WOD',
      description:
        'Log a workout of the day (WOD) on a workout: its format (for_time, ' +
        'amrap, emom or ladder), scaling (rx or scaled) and score. A known ' +
        'benchmark (Fran, Cindy, Grace, Murph, …) needs only its name and ' +
        'score: its format, description and time cap come with it. Pass ' +
        'times as written, "4:32" or "1:02:05", not converted to seconds ' +
        '(time_sec is seconds when you have them). Score by format: ' +
        'for_time takes time or time_sec, or capped: true with optional ' +
        'reps when the cap was hit; amrap and emom take rounds and/or reps; ' +
        'ladder takes reps. Send no score field to plan the WOD and score ' +
        'it later. Only say rx or scaled when the user did — leave scaling ' +
        'out otherwise. It goes on the day\'s workout that has the WOD, ' +
        'else the first with no WOD, else the first. A repeated call is ' +
        'safe. A scored WOD, or a different one, is never changed without ' +
        'replace: true — only pass it after the user agrees. ' +
        'Date defaults to today in the server\'s timezone.',
      inputSchema: {
        name: z.string().min(1).max(100).optional(),
        format: z.enum(WOD_FORMATS).optional(),
        description: z.string().max(2000).optional(),
        time_cap: z.string().optional(),
        scaling: z.enum(SCALINGS).optional(),
        time: z.string().optional(),
        time_sec: z.number().int().min(1).optional(),
        capped: z.boolean().optional(),
        rounds: z.number().int().min(0).optional(),
        reps: z.number().int().min(0).optional(),
        date: z.string().regex(DATE_RE, 'YYYY-MM-DD').optional(),
        workout_id: z.number().int().positive().optional(),
        replace: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        return toolResult(logWodCore(userId, args));
      } catch (e) {
        return toolError(e.message);
      }
    }
  );
}
