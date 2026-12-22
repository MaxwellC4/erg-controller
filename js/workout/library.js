// Built-in workouts plus helpers that merge them with the user's own workouts.
import { parseWorkout } from './parser.js';

const BUILTIN = [
  {
    id: 'b-z2-60', name: 'Z2 Endurance 60', description: 'Steady aerobic base. Easy enough to talk.',
    source: `10m 45-65% "Warm-up"\n45m 68% "Endurance"\n5m 60-45% "Cool-down"`,
  },
  {
    id: 'b-z2-90', name: 'Z2 Endurance 90', description: 'Longer base ride with short cadence drills.',
    source: `10m 45-65% "Warm-up"\n3x [\n  20m 68% "Endurance"\n  2m 68% @100rpm "High cadence"\n]\n9m 68%\n5m 60-45% "Cool-down"`,
  },
  {
    id: 'b-recovery-30', name: 'Recovery 30', description: 'Very easy spin to flush the legs.',
    source: `5m 40-50%\n20m 50%\n5m 50-40%`,
  },
  {
    id: 'b-ss-3x12', name: 'Sweet Spot 3×12', description: 'Classic sweet spot: high training load, manageable fatigue.',
    source: `10m 45-70% "Warm-up"\n3x [\n  12m 90% "Sweet spot"\n  4m 55% "Recover"\n]\n6m 55-40% "Cool-down"`,
  },
  {
    id: 'b-ss-3x15', name: 'Sweet Spot 3×15', description: 'Next step after 3×12: 45 minutes of sweet spot.',
    source: `10m 45-70% "Warm-up"\n3x [\n  15m 90% "Sweet spot"\n  4m 55% "Recover"\n]\n5m 55-40% "Cool-down"`,
  },
  {
    id: 'b-ss-2x25', name: 'Sweet Spot 2×25', description: 'Long sweet spot blocks: 50 minutes with only one break.',
    source: `10m 45-70% "Warm-up"\n2x [\n  25m 90% "Sweet spot"\n  5m 55% "Recover"\n]\n5m 55-40% "Cool-down"`,
  },
  {
    id: 'b-thr-3x10', name: 'Threshold 3×10', description: 'Shorter threshold efforts, the step before 2×20.',
    source: `10m 45-70% "Warm-up"\n3m 95%\n4m 50%\n3x [\n  10m 98% "Threshold"\n  4m 55% "Recover"\n]\n5m 50-40% "Cool-down"`,
  },
  {
    id: 'b-thr-2x20', name: 'Threshold 2×20', description: 'Two long efforts just under FTP.',
    source: `10m 45-70% "Warm-up"\n3m 95%\n4m 50%\n2x [\n  20m 97% "Threshold"\n  5m 55% "Recover"\n]\n5m 50-40% "Cool-down"`,
  },
  {
    id: 'b-ou-3x9', name: 'Over-Unders 3×9', description: 'Alternate just over and under threshold to teach lactate clearance.',
    source: `10m 45-70% "Warm-up"\n3x [\n  3x [\n    2m 95% "Under"\n    1m 108% "Over"\n  ]\n  5m 55% "Recover"\n]\n5m 50-40% "Cool-down"`,
  },
  {
    id: 'b-vo2-5x4', name: 'VO2max 5×4', description: 'Hard 4-minute efforts with equal recovery.',
    source: `12m 45-70% "Warm-up"\n3x [ 30s 120%, 1m 55% ]\n3m 50%\n5x [\n  4m 115% @95rpm "VO2"\n  4m 50% "Recover"\n]\n8m 55-40% "Cool-down"`,
  },
  {
    id: 'b-40-20', name: '40/20s', description: 'Short micro-intervals: 40 s hard, 20 s easy.',
    source: `10m 45-70% "Warm-up"\n2x [\n  10x [ 40s 125% "On", 20s 50% "Off" ]\n  6m 50% "Recover"\n]\n6m 50-40% "Cool-down"`,
  },
  {
    id: 'b-30-15', name: '30/15s', description: 'Three sets of 13 × 30 s hard, 15 s easy. If your trainer reacts too slowly, use Slope mode.',
    source: `12m 45-70% "Warm-up"\n3x [ 30s 120%, 1m 55% ]\n3m 50%\n3x [\n  13x [ 30s 118% "On", 15s 55% "Off" ]\n  4m 50% "Recover"\n]\n6m 50-40% "Cool-down"`,
  },
  {
    id: 'b-sprints', name: 'Sprints 6×12 s', description: 'Easy ride with six all-out sprints. ERG is off during each sprint: shift to a harder gear just before it and go as hard as you can.',
    source: `12m 45-65% "Warm-up"\n6x [\n  12s free "Sprint"\n  4m48s 60% "Easy"\n]\n8m 60-40% "Cool-down"`,
  },
  {
    id: 'b-lthr', name: 'LTHR Test (30 min)',
    description: 'Finds your threshold heart rate. The 30-minute test starts at 95% FTP: in the first minutes press + / − to reach the hardest pace you can hold for the full 30 minutes, then keep it. Your LTHR (average HR over the last 20 minutes) is shown on the ride page afterwards. Wet your HR strap before starting.',
    source: `15m 45-75% "Warm-up"\n3m 100% "Opener"\n5m 50% "Easy"\n30m 95% "LTHR test"\n10m 55-40% "Cool-down"`,
  },
  {
    id: 'b-ramp', name: 'Ramp Test (to failure)', description: 'Continuous ramp. Stop when you can no longer hold the target. Estimated FTP ≈ 75% of your best 1-minute power.',
    source: `5m 40-50% "Warm-up"\n30m 50-170% "Ramp – go until failure"\n5m 40% "Cool-down"`,
  },
];

const cache = new Map();

function hydrate(w, builtin) {
  const key = w.id + '\u0000' + w.source;
  if (!cache.has(key)) cache.set(key, { ...w, builtin, ...parseWorkout(w.source) });
  return cache.get(key);
}

export function allWorkouts(store) {
  return [
    ...store.state.workouts.map(w => hydrate(w, false)),
    ...BUILTIN.map(w => hydrate(w, true)),
  ];
}

export function getWorkout(store, id) {
  return allWorkouts(store).find(w => w.id === id) ?? null;
}
