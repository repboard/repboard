/**
 * Well-known benchmark WODs, offered as a starting point on the Diary's WOD
 * card. Picking one fills the format, name, description and time cap; from
 * then on it is a WOD like any other, tracked by its name. Weights are the
 * usual Rx, men / women. `cap_sec` is an AMRAP's length.
 */
export const BENCHMARKS = [
  { name: 'Annie', format: 'for_time', description: '50-40-30-20-10\nDouble-unders\nSit-ups' },
  { name: 'Cindy', format: 'amrap', cap_sec: 1200, description: 'AMRAP 20 min\n5 pull-ups\n10 push-ups\n15 air squats' },
  { name: 'Diane', format: 'for_time', description: '21-15-9\nDeadlifts 102/70 kg (225/155 lb)\nHandstand push-ups' },
  { name: 'DT', format: 'for_time', description: '5 rounds, 70/47.5 kg (155/105 lb)\n12 deadlifts\n9 hang power cleans\n6 push jerks' },
  { name: 'Elizabeth', format: 'for_time', description: '21-15-9\nCleans 61/43 kg (135/95 lb)\nRing dips' },
  { name: 'Fran', format: 'for_time', description: '21-15-9\nThrusters 43/30 kg (95/65 lb)\nPull-ups' },
  { name: 'Grace', format: 'for_time', description: '30 clean and jerks 61/43 kg (135/95 lb)' },
  { name: 'Helen', format: 'for_time', description: '3 rounds\n400 m run\n21 kettlebell swings 24/16 kg (53/35 lb)\n12 pull-ups' },
  { name: 'Isabel', format: 'for_time', description: '30 snatches 61/43 kg (135/95 lb)' },
  { name: 'Jackie', format: 'for_time', description: '1000 m row\n50 thrusters 20/15 kg (45/35 lb)\n30 pull-ups' },
  { name: 'Karen', format: 'for_time', description: '150 wall balls 9/6 kg (20/14 lb)' },
  { name: 'Murph', format: 'for_time', description: '1 mile run\n100 pull-ups\n200 push-ups\n300 air squats\n1 mile run\nWeighted vest 9/6 kg (20/14 lb)' },
  { name: 'Nancy', format: 'for_time', description: '5 rounds\n400 m run\n15 overhead squats 43/30 kg (95/65 lb)' },
];
