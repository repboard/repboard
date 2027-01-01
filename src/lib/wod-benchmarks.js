/**
 * Well-known benchmark WODs, offered as a starting point on the Diary's WOD
 * card. Picking one fills the format, name, description and time cap; from
 * then on it is a WOD like any other, tracked by its name. Weights are the
 * usual Rx, men / women; `ownWeights` keeps the user's. `cap_sec` is an AMRAP's length. `group` is where
 * Load Workout lists it. The heroes are as crossfit.com has them, the Hyrox
 * stations as on hyrox.com; a half is every run and station halved. A race is
 * its own WOD, so its times never mix with a sim's, and has the Roxzone.
 */
export const BENCHMARK_GROUPS = ['girls', 'heroes', 'hyrox'];
const HYROX = 'Run 1 km before each station, Open weights\n1. SkiErg 1000 m\n2. Sled push 50 m, 152/102 kg with the sled\n3. Sled pull 50 m, 103/78 kg with the sled\n4. Burpee broad jumps 80 m\n5. Row 1000 m\n6. Farmers carry 200 m, 2 x 24/16 kg\n7. Sandbag lunges 100 m, 20/10 kg\n8. 100 wall balls 6/4 kg';
const HYROX_HALF = 'Run 500 m before each station, Open weights\n1. SkiErg 500 m\n2. Sled push 25 m, 152/102 kg with the sled\n3. Sled pull 25 m, 103/78 kg with the sled\n4. Burpee broad jumps 40 m\n5. Row 500 m\n6. Farmers carry 100 m, 2 x 24/16 kg\n7. Sandbag lunges 50 m, 20/10 kg\n8. 50 wall balls 6/4 kg';
export const BENCHMARKS = [
  { name: 'Annie', group: 'girls', format: 'for_time', description: '50-40-30-20-10\nDouble-unders\nSit-ups' },
  { name: 'Cindy', group: 'girls', format: 'amrap', cap_sec: 1200, description: 'AMRAP 20 min\n5 pull-ups\n10 push-ups\n15 air squats' },
  { name: 'Diane', group: 'girls', format: 'for_time', description: '21-15-9\nDeadlifts 102/70 kg (225/155 lb)\nHandstand push-ups' },
  { name: 'DT', group: 'heroes', format: 'for_time', description: '5 rounds, 70/47.5 kg (155/105 lb)\n12 deadlifts\n9 hang power cleans\n6 push jerks' },
  { name: 'Elizabeth', group: 'girls', format: 'for_time', description: '21-15-9\nCleans 61/43 kg (135/95 lb)\nRing dips' },
  { name: 'Fran', group: 'girls', format: 'for_time', description: '21-15-9\nThrusters 43/30 kg (95/65 lb)\nPull-ups' },
  { name: 'Grace', group: 'girls', format: 'for_time', description: '30 clean and jerks 61/43 kg (135/95 lb)' },
  { name: 'Helen', group: 'girls', format: 'for_time', description: '3 rounds\n400 m run\n21 kettlebell swings 24/16 kg (53/35 lb)\n12 pull-ups' },
  { name: 'Isabel', group: 'girls', format: 'for_time', description: '30 snatches 61/43 kg (135/95 lb)' },
  { name: 'Jackie', group: 'girls', format: 'for_time', description: '1000 m row\n50 thrusters 20/15 kg (45/35 lb)\n30 pull-ups' },
  { name: 'Karen', group: 'girls', format: 'for_time', description: '150 wall balls 9/6 kg (20/14 lb)' },
  { name: 'Murph', group: 'heroes', format: 'for_time', description: '1 mile run\n100 pull-ups\n200 push-ups\n300 air squats\n1 mile run\nWeighted vest 9/6 kg (20/14 lb)' },
  { name: 'Nancy', group: 'girls', format: 'for_time', description: '5 rounds\n400 m run\n15 overhead squats 43/30 kg (95/65 lb)' },
  { name: 'Badger', group: 'heroes', format: 'for_time', description: '3 rounds\n30 squat cleans 43/30 kg (95/65 lb)\n30 pull-ups\n800 m run' },
  { name: 'Chad', group: 'heroes', format: 'for_time', description: '1000 box step-ups, 50 cm (20 in)\nRuck 20/16 kg (45/35 lb)' },
  { name: 'Daniel', group: 'heroes', format: 'for_time', description: '50 pull-ups\n400 m run\n21 thrusters 43/30 kg (95/65 lb)\n800 m run\n21 thrusters\n400 m run\n50 pull-ups' },
  { name: 'Griff', group: 'heroes', format: 'for_time', description: '800 m run\n400 m run backwards\n800 m run\n400 m run backwards' },
  { name: 'Holleyman', group: 'heroes', format: 'for_time', description: '30 rounds\n5 wall balls 9/6 kg (20/14 lb)\n3 handstand push-ups\n1 power clean 102/70 kg (225/155 lb)' },
  { name: 'Jason', group: 'heroes', format: 'for_time', description: '100 air squats\n5 muscle-ups\n75 air squats\n10 muscle-ups\n50 air squats\n15 muscle-ups\n25 air squats\n20 muscle-ups' },
  { name: 'Josh', group: 'heroes', format: 'for_time', description: '21 overhead squats 43/30 kg (95/65 lb)\n42 pull-ups\n15 overhead squats\n30 pull-ups\n9 overhead squats\n18 pull-ups' },
  { name: 'JT', group: 'heroes', format: 'for_time', description: '21-15-9\nHandstand push-ups\nRing dips\nPush-ups' },
  { name: 'Loredo', group: 'heroes', format: 'for_time', description: '6 rounds\n24 air squats\n24 push-ups\n24 walking lunge steps\n400 m run' },
  { name: 'Manion', group: 'heroes', format: 'for_time', description: '7 rounds\n400 m run\n29 back squats 61/43 kg (135/95 lb)' },
  { name: 'McGhee', group: 'heroes', format: 'amrap', cap_sec: 1800, description: 'AMRAP 30 min\n5 deadlifts 125/84 kg (275/185 lb)\n13 push-ups\n9 box jumps 60/50 cm (24/20 in)' },
  { name: 'Michael', group: 'heroes', format: 'for_time', description: '3 rounds\n800 m run\n50 back extensions\n50 sit-ups' },
  { name: 'Nate', group: 'heroes', format: 'amrap', cap_sec: 1200, description: 'AMRAP 20 min\n2 muscle-ups\n4 handstand push-ups\n8 kettlebell swings 32/24 kg (70/53 lb)' },
  { name: 'Randy', group: 'heroes', format: 'for_time', description: '75 power snatches 34/25 kg (75/55 lb)' },
  { name: 'Ryan', group: 'heroes', format: 'for_time', description: '5 rounds\n7 muscle-ups\n21 burpees' },
  { name: 'Tommy V', group: 'heroes', format: 'for_time', description: '21 thrusters 52/34 kg (115/75 lb)\n12 rope climbs, 4.5 m (15 ft)\n15 thrusters\n9 rope climbs\n9 thrusters\n6 rope climbs' },
  { name: 'Wittman', group: 'heroes', format: 'for_time', description: '7 rounds\n15 kettlebell swings 24/16 kg (53/35 lb)\n15 power cleans 43/30 kg (95/65 lb)\n15 box jumps 60/50 cm (24/20 in)' },
  { name: 'Hyrox Race', group: 'hyrox', format: 'for_time', description: `${HYROX}\nRoxzone` },
  { name: 'Hyrox Sim', group: 'hyrox', format: 'for_time', description: HYROX },
  { name: 'Hyrox Half Race', group: 'hyrox', format: 'for_time', description: `${HYROX_HALF}\nRoxzone` },
  { name: 'Hyrox Half Sim', group: 'hyrox', format: 'for_time', description: HYROX_HALF },
];

/**
 * A benchmark's description with one weight of each men / women pair:
 * "43/30 kg (95/65 lb)" is "43 kg (95 lb)" for 'male', "30 kg (65 lb)" for
 * 'female'. Any other gender, or none, keeps both. Only for the text above,
 * where the order is known: never for what someone typed.
 */
export function ownWeights(description, gender) {
  if (typeof description !== 'string' || (gender !== 'male' && gender !== 'female')) return description;
  return description.replace(/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)(?= (?:kg|lb|cm|in)\b)/g, gender === 'male' ? '$1' : '$2');
}
