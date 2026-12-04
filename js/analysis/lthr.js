// LTHR from the built-in LTHR test (Friel method): 30 min at the hardest steady effort you can
// hold; LTHR = average heart rate over the last 20 minutes of that effort.
import { cleanHr } from './decoupling.js';

export const LTHR_TEST_LABEL = 'LTHR test';
const LAST = 1200; // seconds

export function lthrFromTest(samples, laps, { maxHr = 220, ftp } = {}) {
  const lap = laps.find(l => l.label === LTHR_TEST_LABEL);
  if (!lap) return null; // not an LTHR test ride
  if (lap.end - lap.start < 1500) return { reason: 'The 30-minute test block was not completed (at least 25 minutes are needed).' };
  const a = lap.end - LAST;
  const hr = cleanHr(samples.h.slice(a, lap.end), { maxHr });
  const valid = hr.filter(v => v != null);
  if (valid.length < LAST * 0.8) return { reason: 'Too little usable heart-rate data in the last 20 minutes. Check the strap and repeat the test.' };
  const p = samples.p.slice(lap.start, lap.end).map(v => v ?? 0);
  const avgPower = p.reduce((s, v) => s + v, 0) / p.length;
  return {
    lthr: Math.round(valid.reduce((s, v) => s + v, 0) / valid.length),
    avgPower,
    tooEasy: ftp ? avgPower < ftp * 0.9 : false,
  };
}
