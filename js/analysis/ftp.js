// FTP without a dedicated FTP test. Pure functions, unit-tested.
//
// 1. Ramp test result: FTP ≈ 75 % of the best 1-minute power.
// 2. HR-based FTP: the power at which heart rate would reach LTHR. Uses the per-ride VO2max
//    model (fraction of HR reserve ≈ fraction of VO2 reserve, VO2 from power by ACSM), so
//    it is a linear transform of the VO2max estimate for fixed weight / HR settings / LTHR.
// 3. Best-efforts eFTP: 2-parameter critical-power fit on hard 3–20 min efforts of the last
//    42 days. In ERG mode power follows the target, so only efforts that ended with heart
//    rate at or above threshold count as (near-)maximal.
// 4. Notice: compares those estimates with the rider's set FTP.
import { leastSquares } from './vo2max.js';
import { cleanHr } from './decoupling.js';

export const FTP_ALGO_VERSION = 2;
export const RAMP_TEST_LABEL = 'Ramp – go until failure';
export const EFFORT_DURATIONS = [180, 300, 480, 720, 1200]; // s
const EFFORT_WINDOW_DAYS = 42;
export const NOTICE_THRESHOLD = 0.03; // ±3 % from the set FTP
export const NOTICE_RIDES = 3;        // HR signal must hold for this many rides in a row

// Highest mean power over any `dur` seconds and the mean HR over the last 60 s of that window.
function bestWindow(p, h, dur) {
  if (p.length < dur) return null;
  let sum = 0, best = -1, at = 0;
  for (let i = 0; i < p.length; i++) {
    sum += p[i] ?? 0;
    if (i >= dur) sum -= p[i - dur] ?? 0;
    if (i >= dur - 1 && sum > best) { best = sum; at = i - dur + 1; }
  }
  let hrEnd = null;
  if (h) {
    const tail = h.slice(at + dur - 60, at + dur).filter(v => v != null && v > 0);
    if (tail.length >= 45) hrEnd = tail.reduce((s, v) => s + v, 0) / tail.length;
  }
  const m = best / dur;
  let v = 0;
  for (let i = at; i < at + dur; i++) v += ((p[i] ?? 0) - m) ** 2;
  return { power: m, hrEnd, start: at, cv: m > 0 ? Math.sqrt(v / dur) / m : 1 };
}

// ---- 1. ramp test ----
export function rampTestResult(samples, laps, { ftp } = {}) {
  const lap = laps?.find(l => l.label === RAMP_TEST_LABEL);
  if (!lap) return null; // not a ramp test ride
  const p = samples.p.slice(lap.start, lap.end);
  if (p.length < 300) return { reason: 'The ramp lasted less than 5 minutes, too short for a result.' };
  const best = bestWindow(p, null, 60);
  const newFtp = Math.round(best.power * 0.75);
  return {
    best1min: best.power,
    ftp: newFtp,
    rampMinutes: p.length / 60,
    // The ramp ends at 170 % of the FTP the ride used: reaching the end means no failure.
    reachedEnd: p.length >= 29.5 * 60,
    change: ftp ? (newFtp - ftp) / ftp : null,
  };
}

// ---- 2. HR-based FTP ----
// Power at which HR reaches LTHR for a given VO2max (ml/kg/min). Returns watts.
export function powerAtLthr(vo2max, { weight, hrRest, hrMax, lthr }) {
  if (!(hrMax > hrRest) || !(weight > 0)) return null;
  const f = (lthr - hrRest) / (hrMax - hrRest);
  return ((3.5 + f * (vo2max - 3.5)) - 7) * weight / 10.8;
}
// d(watts)/d(VO2max), to convert a VO2max standard error into watts.
export const wattsPerVo2 = ({ weight, hrRest, hrMax, lthr }) =>
  (!(hrMax > hrRest) || !(weight > 0)) ? 0 : ((lthr - hrRest) / (hrMax - hrRest)) * weight / 10.8;

// vo2Items: output of vo2History. Adds the HR-based FTP for each ride and its trend.
export function hrFtpSeries(vo2Items, params) {
  if (!params.lthr || !(params.hrMax > params.hrRest) || !(params.weight > 0)) return [];
  const k = wattsPerVo2(params);
  return vo2Items.map(it => ({
    rideId: it.rideId,
    time: it.time,
    ftp: it.est != null ? powerAtLthr(it.est, params) : null,
    se: it.est != null ? it.se * k : null,
    trend: it.trend != null ? powerAtLthr(it.trend, params) : null,
    trendSd: it.trendVar != null ? Math.sqrt(it.trendVar) * k : null,
  }));
}

// ---- 3. best efforts / eFTP ----
// Per ride: best power for each effort duration and the HR at the end of that effort.
// Only steady efforts count (power CV < 15 %): a window spanning intervals and recoveries,
// or a ramp, is not a maximal effort for its duration. Ramp tests have their own result.
export const MAX_EFFORT_CV = 0.15;
export function bestEfforts(samples, laps = []) {
  if (laps.some(l => l.label === RAMP_TEST_LABEL)) return [];
  const h = samples.h ? cleanHr(samples.h) : null;
  return EFFORT_DURATIONS.map(dur => {
    const b = bestWindow(samples.p, h, dur);
    return b && b.cv < MAX_EFFORT_CV ? { dur, power: b.power, hrEnd: b.hrEnd } : null;
  }).filter(Boolean);
}

// An effort is treated as near-maximal when HR at its end reached threshold.
export const isHard = (e, { lthr, hrMax }) =>
  e.hrEnd != null && (lthr ? e.hrEnd >= lthr - 2 : e.hrEnd >= 0.9 * hrMax);

// Critical power from best (duration, power) points: work = CP·t + W'.
export function cpFit(points) {
  if (points.length < 2) return null;
  const ts = points.map(p => p.dur);
  if (Math.max(...ts) / Math.min(...ts) < 2.5 || Math.max(...ts) < 300) return null;
  const c = leastSquares(points.map(p => [1, p.dur]), points.map(p => p.power * p.dur));
  if (!c) return null;
  const [wPrime, cp] = c;
  if (!(cp > 0) || wPrime < 2000 || wPrime > 40000) return null;
  return { cp, wPrime };
}

// eFTP from hard efforts in rides up to and including `time` (42-day window).
// rides: [{ time, efforts }] ; returns { eftp, method, points } or null.
export function eftpAt(rides, time, params) {
  const from = time - EFFORT_WINDOW_DAYS * 86400;
  const best = new Map();
  for (const r of rides) {
    if (r.time > time || r.time < from) continue;
    for (const e of r.efforts) {
      if (!isHard(e, params) || (params.ftp && e.power < 0.7 * params.ftp)) continue;
      if (!best.has(e.dur) || best.get(e.dur).power < e.power) best.set(e.dur, { ...e, time: r.time });
    }
  }
  const points = [...best.values()].sort((a, b) => a.dur - b.dur);
  const fit = cpFit(points);
  // 2-parameter CP from 3–20 min efforts runs a few % above 1-hour power.
  if (fit) return { eftp: 0.95 * fit.cp, method: 'critical power', points, cp: fit.cp, wPrime: fit.wPrime };
  const p20 = best.get(1200);
  if (p20) return { eftp: 0.95 * p20.power, method: '95 % of 20-min power', points: [p20] };
  return null;
}

// ---- 4. notice ----
// hrSeries: hrFtpSeries output (date order). eftp: current eftpAt result or null.
// Returns null or { dir: 'up'|'down', estimate, hr, eftp, change }.
export function ftpNotice({ ftp, hrSeries = [], eftp = null }) {
  if (!ftp) return null;
  const withEst = hrSeries.filter(s => s.ftp != null);
  const last = withEst.slice(-NOTICE_RIDES);
  const rel = v => (v - ftp) / ftp;
  let hrDir = null;
  if (last.length === NOTICE_RIDES) {
    if (last.every(s => rel(s.trend) >= NOTICE_THRESHOLD)) hrDir = 'up';
    else if (last.every(s => rel(s.trend) <= -NOTICE_THRESHOLD)) hrDir = 'down';
  }
  // A hard effort above the set FTP is strong evidence; missing hard efforts say nothing.
  const effDir = eftp && rel(eftp.eftp) >= NOTICE_THRESHOLD ? 'up' : null;
  const hr = hrDir ? last.at(-1).trend : null;
  if (hrDir === 'down' && effDir === 'up') return null; // conflicting signals
  const dir = hrDir ?? effDir;
  if (!dir) return null;
  const values = [dir === hrDir ? hr : null, effDir ? eftp.eftp : null].filter(v => v != null);
  const estimate = values.reduce((s, v) => s + v, 0) / values.length;
  return { dir, estimate, hr, eftp: effDir ? eftp.eftp : null, change: rel(estimate) };
}
