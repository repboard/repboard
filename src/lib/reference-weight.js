export function selectReferenceWeight(tested1RM, recentSets) {
  if (typeof tested1RM === 'number' && Number.isFinite(tested1RM) && tested1RM > 0) {
    return { weight: tested1RM, source: 'tested' };
  }

  if (!Array.isArray(recentSets)) {
    return null;
  }

  let best = null;

  for (const entry of recentSets) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }

    const { weight, reps } = entry;

    if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) {
      continue;
    }
    if (typeof reps !== 'number' || !Number.isInteger(reps) || reps < 1 || reps > 10) {
      continue;
    }

    const estimate = reps === 1 ? weight : weight * (1 + reps / 30);

    if (!Number.isFinite(estimate) || estimate <= 0) {
      continue;
    }
    if (best === null || estimate > best) {
      best = estimate;
    }
  }

  return best === null ? null : { weight: best, source: 'estimated' };
}
