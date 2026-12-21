# Percentage-weight calculation

`src/lib/percentage-weight.js` works out a percentage of a reference weight and rounds it to a loadable step. It is a **foundation for [issue #1](https://github.com/repboard/repboard/issues/1), not its completion**: there is no parsing, UI or API wiring yet, and nothing in the app calls it.

## Usage

```js
import { calculatePercentageWeight } from './lib/percentage-weight.js';

calculatePercentageWeight(100, 72.5, 5);
// → { targetWeight: 72.5, roundedWeight: 70 }   (half-way tie rounds down)

calculatePercentageWeight(102.5, 85, 1.25);
// → { targetWeight: 87.125, roundedWeight: 87.5 }

calculatePercentageWeight(10, 7, 0.1);
// → { targetWeight: 0.7, roundedWeight: 0.7 }   (no 0.7000000000000001)
```

- `referenceWeight`: the base weight, a finite number > 0. The caller chooses it (tested 1RM, estimated 1RM or anything else); the function never picks one.
- `percentage`: > 0 and ≤ 100.
- `increment`: the step of the **total load**, a finite number > 0. Not a per-side plate weight.

It returns `targetWeight` (`referenceWeight × percentage / 100`, unrounded) and `roundedWeight` (the nearest multiple of `increment`, never negative; an exact half-way tie rounds **down**).

## Errors

- `TypeError`: an argument is not a number primitive (strings, `null`, `undefined`, booleans, BigInts and `Number` objects are all rejected).
- `RangeError`: `NaN`, ±`Infinity`, zero or negative values, `percentage` above 100, or a result that can't be represented faithfully: a target that underflows to 0, a rounded weight that would be `Infinity`, or more than `Number.MAX_SAFE_INTEGER` steps of the increment.

## How it rounds

Each input is read as the decimal it prints as (`String(0.1)` is `"0.1"`), and the multiplication, division and rounding are done exactly on those decimals using `BigInt`. Each result is then converted to the nearest `Number`. This means decimal increments such as 0.1, 0.5 or 1.25 give clean results, and ties such as 0.35 to a 0.1 step are real ties, not values nudged either way by binary floating-point error. It also means `Number.MAX_VALUE × 100` never overflows along the way.

## Limitations

- **Unit agnostic.** The reference weight and increment must be in the same unit. There's no kg/lb conversion.
- **No equipment model.** No plate inventory, bar weight, collars or per-side loading. A small target can round to `0` (e.g. 10% of 20 to a 5 step). The caller has to apply the real minimum load, such as an empty bar.
- **Rounding is nearest-with-ties-down only.** Always rounding down or up is not offered.
- **The return values are Numbers.** They are the closest doubles to the exact decimal answer, so they display cleanly, but arithmetic the caller does on them afterwards is ordinary floating point.
- **Extreme ratios are rejected.** A tiny increment against a huge target (beyond 2^53 − 1 steps) throws instead of returning an approximate multiple. Realistic gym values are nowhere near this.
