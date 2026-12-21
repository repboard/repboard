/**
 * percentage-weight.js — a percentage of a reference weight, rounded to a
 * loadable step. Foundation for issue #1; nothing calls it yet.
 *
 * The caller passes the reference weight (a tested or estimated 1RM, or any
 * other base); this module never picks one. All weights and the increment are
 * in one unit, whichever it is. The increment is the step of the total load,
 * not a per-side plate. A small target can round to 0: bar minimums, plate
 * inventory and unit conversion are the caller's business.
 *
 * Inputs are read as the decimals they print as (String(0.1) is "0.1"), and
 * the arithmetic is done exactly on those decimals with BigInt, so
 * 10 × 7% to a 0.1 step gives 0.7, not 0.7000000000000001, and a half-way tie
 * is a true tie rather than one nudged either side by binary error. Each
 * result is the Number nearest the exact decimal answer.
 */

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/;
const MAX_SAFE_STEPS = BigInt(Number.MAX_SAFE_INTEGER);

function checkPositive(name, value) {
  if (typeof value !== 'number') {
    throw new TypeError(`${name} must be a number`);
  }
  if (!Number.isFinite(value) || !(value > 0)) {
    throw new RangeError(`${name} must be a finite number greater than 0`);
  }
}

// A positive finite Number as an exact decimal, coef × 10^exp, from its
// shortest round-trip string ("72.5", "1e-7", "1.7976931348623157e+308").
function toDecimal(value) {
  const m = DECIMAL_RE.exec(String(value));
  if (!m) throw new RangeError(`cannot read ${value} as a decimal`);
  const frac = m[2] || '';
  return { coef: BigInt(m[1] + frac), exp: Number(m[3] || 0) - frac.length };
}

function toNumber({ coef, exp }) {
  return Number(`${coef}e${exp}`);
}

const pow10 = (n) => 10n ** BigInt(n);

/**
 * @param {number} referenceWeight  base weight, > 0, finite
 * @param {number} percentage       > 0 and <= 100
 * @param {number} increment        total-load step, > 0, finite
 * @returns {{ targetWeight: number, roundedWeight: number }}
 *   targetWeight is referenceWeight × percentage / 100, unrounded.
 *   roundedWeight is the nearest multiple of increment (>= 0); an exact
 *   half-way tie rounds down.
 * @throws {TypeError}  an argument is not a number primitive
 * @throws {RangeError} an argument is out of range, or a result cannot be
 *   represented (target underflows to 0, rounded weight overflows, or the
 *   step count exceeds Number.MAX_SAFE_INTEGER)
 */
export function calculatePercentageWeight(referenceWeight, percentage, increment) {
  checkPositive('referenceWeight', referenceWeight);
  checkPositive('percentage', percentage);
  if (percentage > 100) {
    throw new RangeError('percentage must not exceed 100');
  }
  checkPositive('increment', increment);

  const ref = toDecimal(referenceWeight);
  const pct = toDecimal(percentage);
  const step = toDecimal(increment);

  // Exact: ref × pct / 100.
  const target = { coef: ref.coef * pct.coef, exp: ref.exp + pct.exp - 2 };
  const targetWeight = toNumber(target);
  if (!Number.isFinite(targetWeight) || targetWeight === 0) {
    throw new RangeError('targetWeight cannot be represented as a number');
  }

  // Whole steps in the target, on a shared scale, then nearest with ties down.
  const scale = Math.min(target.exp, step.exp);
  const a = target.coef * pow10(target.exp - scale);
  const b = step.coef * pow10(step.exp - scale);
  let steps = a / b;
  if ((a - steps * b) * 2n > b) steps += 1n;
  if (steps > MAX_SAFE_STEPS) {
    throw new RangeError('increment is too small for this target (step count is not a safe integer)');
  }

  const roundedWeight = toNumber({ coef: steps * step.coef, exp: step.exp });
  if (!Number.isFinite(roundedWeight)) {
    throw new RangeError('roundedWeight cannot be represented as a number');
  }

  return { targetWeight, roundedWeight };
}
