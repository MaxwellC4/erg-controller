// Regular rides that aren't recorded (e.g. commuting by bike). They are stored as rules on the
// rider and turned into activities when load is calculated, so nothing is written to History.
//   rider.recurring: [{ id, name, minutes, intensity, days: [1..7] (1 = Monday), since, until }]
//   rider.timeOff:   [{ from, to }]  days without regular rides (holidays, sick days)
import { berlinToUnix, dayNum, dayStr, localDay } from './dates.js';

// Typical intensity factor per level; TSS = hours × IF² × 100.
export const INTENSITIES = {
  easy: { label: 'Easy', if: 0.55 },
  steady: { label: 'Steady (mostly Zone 2)', if: 0.65 },
  brisk: { label: 'Brisk', if: 0.75 },
  hard: { label: 'Hard', if: 0.85 },
};

export const recurringTss = r => (r.minutes / 60) * INTENSITIES[r.intensity].if ** 2 * 100;

const isoDay = n => ((((n + 3) % 7) + 7) % 7) + 1; // day number -> 1 = Monday … 7 = Sunday

export const isTimeOff = (rider, day) => (rider.timeOff ?? []).some(o => o.from <= day && day <= o.to);

// Ride-like summaries for every regular ride up to `until` (inclusive).
// A similar ride added by hand on the same day replaces the regular one.
export function recurringRides(rider, rides, until) {
  const rules = rider.recurring ?? [];
  if (!rules.length) return [];
  const byHand = new Map();
  for (const r of rides) {
    if (r.riderId !== rider.id || r.source !== 'manual') continue;
    const d = dayNum(localDay(r.startTime));
    byHand.set(d, [...(byHand.get(d) ?? []), r.stats?.time ?? 0]);
  }
  const out = [];
  for (const rule of rules) {
    const time = rule.minutes * 60;
    const last = Math.min(dayNum(until), rule.until ? dayNum(rule.until) : Infinity);
    for (let n = dayNum(rule.since); n <= last; n++) {
      const day = dayStr(n);
      if (!rule.days.includes(isoDay(n)) || isTimeOff(rider, day)) continue;
      if (byHand.get(n)?.some(t => t >= time * 0.4 && t <= time * 1.6)) continue;
      out.push({
        id: `r-${rule.id}-${day}`, recurring: true, name: rule.name, riderId: rider.id, workoutId: null, laps: [],
        startTime: berlinToUnix(day, '08:00'), stats: { time, tss: recurringTss(rule), if: INTENSITIES[rule.intensity].if },
      });
    }
  }
  return out;
}

// Validates form values and returns the rule to store; throws an Error with a message for the user.
export function buildRecurring({ id, name, minutes, intensity, days, since, until }) {
  if (!(minutes >= 5 && minutes <= 600)) throw new Error('Minutes per day must be between 5 and 600');
  if (!days.length) throw new Error('Pick at least one day');
  if (!since) throw new Error('Pick a start date');
  if (until && until < since) throw new Error('The end date must be after the start date');
  return { id, name: name.trim() || 'Regular ride', minutes: Math.round(minutes), intensity, days: [...days].sort(), since, until: until || null };
}
