// Manually entered activities (commutes, outdoor rides without power). Stored in the same
// 'rides' store as recorded rides, without samples, so they count toward CTL/ATL.
import { berlinToUnix } from './dates.js';
import { hrTss } from './zones.js';

export function parseDurationInput(s) {
  const m = /^\s*(\d+)(?::(\d{1,2}))?\s*$/.exec(s ?? '');
  if (!m) return null;
  return m[2] != null ? (+m[1] * 60 + +m[2]) * 60 : +m[1] * 60; // "1:30" = 1 h 30 min, "45" = 45 min
}

export function buildManualActivity({ id, name, day, time, duration, tss, avgHr, rider }) {
  if (!day) throw new Error('Pick a date');
  if (!(duration > 0)) throw new Error('Enter a duration like 1:30 (h:mm) or 45 (minutes)');
  let tssSource = 'manual';
  if (!(tss > 0)) {
    if (!(avgHr > 0)) throw new Error('Enter either TSS or average heart rate');
    if (!rider.lthr) throw new Error('Set your LTHR in Settings to estimate TSS from heart rate');
    tss = hrTss(duration, avgHr, rider.lthr);
    tssSource = 'hr-estimate';
  }
  const startTime = berlinToUnix(day, time || '12:00');
  return {
    id: id || `m${startTime}-${Math.random().toString(36).slice(2, 6)}`,
    source: 'manual',
    tssSource,
    startTime,
    endTime: startTime + duration,
    name: name?.trim() || 'Manual activity',
    workoutId: null,
    riderId: rider.id,
    riderName: rider.name,
    ftp: rider.ftp,
    stats: { time: duration, tss: Math.round(tss * 10) / 10, avgHr: avgHr || null, lthr: tssSource === 'hr-estimate' ? rider.lthr : null },
    laps: [],
    events: [],
  };
}
