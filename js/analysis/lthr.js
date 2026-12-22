// LTHR from the built-in LTHR test (Friel method): 30 min at the hardest steady effort you can
// hold; LTHR = average heart rate over the last 20 minutes of that effort.
import { cleanHr } from './decoupling.js';

export const LTHR_TEST_LABEL = 'LTHR test';
const LAST = 1200; // seconds
const TEST = 1800; // seconds
const MAX_STOPPED = 10; // seconds without pedaling that are still harmless

// Seconds without pedaling in samples [a, b): pauses (gaps in the timestamps, nothing is
// recorded while paused) plus recorded zero power (auto pause off, or its 3 s delay).
function stoppedSeconds({ t, p }, a, b) {
  let sec = 0;
  for (let i = a; i < b; i++) {
    if (p[i] === 0) sec++;
    if (t && i > a) sec += Math.max(0, t[i] - t[i - 1] - 1);
  }
  return sec;
}

export function lthrFromTest(samples, laps, { maxHr = 220, ftp } = {}) {
  const attempts = laps.filter(l => l.label === LTHR_TEST_LABEL);
  if (!attempts.length) return null; // not an LTHR test ride
  // The block can be started more than once: use the longest attempt, the later one if equal.
  const lap = attempts.reduce((best, l) => (l.end - l.start >= best.end - best.start ? l : best));
  if (lap.end - lap.start < 1500) return { reason: 'The 30-minute test block was not completed (at least 25 minutes are needed).' };
  // Restarting the running block keeps the same lap, so only its last 30 minutes are the test.
  const start = Math.max(lap.start, lap.end - TEST);
  const a = lap.end - LAST;
  const hr = cleanHr(samples.h.slice(a, lap.end), { maxHr });
  const valid = hr.filter(v => v != null);
  if (valid.length < LAST * 0.8) return { reason: 'Too little usable heart-rate data in the last 20 minutes. Check the strap and repeat the test.' };
  const p = samples.p.slice(start, lap.end).map(v => v ?? 0);
  const avgPower = p.reduce((s, v) => s + v, 0) / p.length;
  const stopped = stoppedSeconds(samples, start, lap.end);
  return {
    lthr: Math.round(valid.reduce((s, v) => s + v, 0) / valid.length),
    avgPower,
    tooEasy: ftp ? avgPower < ftp * 0.9 : false,
    stopped,
    interrupted: stopped >= MAX_STOPPED,
  };
}
