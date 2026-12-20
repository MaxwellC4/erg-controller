// VO2max estimate from steady submaximal segments of a ride (power + HR at 1 Hz), and a
// Kalman-filtered trend over rides. Dependency-free and pure, so it can be unit-tested.
//
// Idea: in steady state, the fraction of heart-rate reserve used,
//   f = (HR − HRrest − drift·t) / (HRmax − HRrest),
// tracks the fraction of VO2 reserve used, so  VO2max ≈ 3.5 + (VO2 − 3.5) / f,
// with VO2 from power by the ACSM cycling equation.

export const VO2_ALGO_VERSION = 1;

const WIN = 180, STEP = 30, SKIP = 300, HR_TAIL = 120;
const DEFAULT_DRIFT = 0.1;

const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
export function median(a) {
  const v = [...a].sort((x, y) => x - y), n = v.length;
  if (!n) return null;
  return n % 2 ? v[n >> 1] : (v[n / 2 - 1] + v[n / 2]) / 2;
}
export function weightedMedian(values, weights) {
  const idx = values.map((v, i) => i).sort((a, b) => values[a] - values[b]);
  const total = weights.reduce((s, w) => s + w, 0);
  let acc = 0;
  for (const i of idx) { acc += weights[i]; if (acc >= total / 2) return values[i]; }
  return values[idx.at(-1)];
}

// ACSM leg-cycling equation, ml/kg/min.
export const vo2FromPower = (watts, weight) => (10.8 * watts) / weight + 7;

// Step 1–3: steady 180 s windows (30 s steps, first 5 min skipped).
export function steadyWindows(samples, { weight }) {
  const { t, p, h } = samples;
  const out = [];
  for (let i = SKIP; i + WIN <= p.length; i += STEP) {
    if (t && t[i + WIN - 1] - t[i] !== WIN - 1) continue; // must be continuous in time (no pause inside)
    const pw = p.slice(i, i + WIN);
    if (pw.some(v => v == null)) continue;
    const mp = mean(pw);
    if (mp < 50 || sd(pw) / mp >= 0.10) continue;
    const hr = h.slice(i + WIN - HR_TAIL, i + WIN);
    if (hr.some(v => v == null || v <= 0)) continue;
    if (sd(hr) >= 3) continue;
    out.push({
      start: i,
      t: (t ? t[i] - t[0] : i) / 60, // minutes since ride start
      power: mp,
      vo2: vo2FromPower(mp, weight),
      hr: mean(hr),
    });
  }
  return out;
}

// Least squares via normal equations (Gaussian elimination). X: rows of predictors incl. 1.
export function leastSquares(X, y) {
  const k = X[0].length;
  const A = Array.from({ length: k }, () => new Array(k + 1).fill(0));
  X.forEach((row, r) => {
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < k; j++) A[i][j] += row[i] * row[j];
      A[i][k] += row[i] * y[r];
    }
  });
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-9) return null; // singular
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j];
    }
  }
  return A.map((row, i) => row[k] / row[i]);
}

// Step 4: fit HR = c0 + c1·VO2 + d·t on rides that qualify (≥45 min, ≥20 windows, steady power).
export function fitDrift(windows, rideSeconds) {
  if (rideSeconds < 2700 || windows.length < 20) return null;
  const pm = windows.map(w => w.power);
  if (sd(pm) / mean(pm) >= 0.10) return null;
  const y = windows.map(w => w.hr);
  // With almost no VO2 spread the VO2 term is not identifiable; fall back to HR = c0 + d·t.
  const full = sd(windows.map(w => w.vo2)) > 0.3 ? leastSquares(windows.map(w => [1, w.vo2, w.t]), y) : null;
  const coef = full ?? leastSquares(windows.map(w => [1, w.t]), y);
  if (!coef) return null;
  const d = full ? full[2] : coef[1];
  return { d: Math.min(0.3, Math.max(0, d)), c0: full?.[0] ?? null, c1: full?.[1] ?? null };
}

// Steps 5–8 for one ride. priorDrifts: fitted d of earlier qualifying rides (date order).
export function estimateRide(samples, { weight, hrMax, hrRest }, priorDrifts = []) {
  const fallbackDrift = priorDrifts.length ? median(priorDrifts) : DEFAULT_DRIFT;
  const fallbackSource = priorDrifts.length ? 'previous rides' : 'default';
  if (!(hrMax > hrRest) || !(weight > 0)) {
    return { drift: fallbackDrift, driftSource: fallbackSource, driftFitted: null, windows: 0, n: 0, est: null, reason: 'Invalid weight or heart-rate settings.' };
  }
  const windows = steadyWindows(samples, { weight });
  const rideSeconds = samples.p.length;
  const fit = fitDrift(windows, rideSeconds);
  const drift = fit ? fit.d : fallbackDrift;
  const driftSource = fit ? 'fitted' : fallbackSource;

  const hrr = hrMax - hrRest;
  const valid = [];
  for (const w of windows) {
    const f = (w.hr - hrRest - drift * w.t) / hrr;
    if (f >= 0.5 && f <= 0.9) valid.push({ ...w, f, est: 3.5 + (w.vo2 - 3.5) / f });
  }
  const base = { drift, driftSource, driftFitted: fit ? fit.d : null, windows: windows.length, n: valid.length };
  if (valid.length < 4) {
    const reason = windows.length < 4
      ? 'Too few steady segments (need 3-minute stretches of even power with stable heart rate).'
      : 'Too few steady segments in the useful intensity range (50–90% of heart-rate reserve).';
    return { ...base, est: null, reason };
  }
  const ests = valid.map(v => v.est);
  const est = weightedMedian(ests, valid.map(v => v.f ** 2));
  const mad = median(ests.map(e => Math.abs(e - est)));
  const se = (1.4826 * mad) / Math.sqrt(valid.length) + 0.5;

  // Optional secondary value: extrapolate the HR–VO2 line to HRmax.
  let secondary = null;
  const vo2s = valid.map(v => v.vo2);
  if (fit && Math.max(...vo2s) - Math.min(...vo2s) >= 5) {
    const c = leastSquares(valid.map(v => [1, v.vo2]), valid.map(v => v.hr - drift * v.t));
    if (c && c[1] > 0) secondary = (hrMax - c[0]) / c[1];
  }
  return { ...base, est, se, secondary };
}

// Kalman filter over ride estimates in date order.
// items: [{ day (unix s), est|null, se }] -> adds { trend, trendVar, trendBefore }
export function kalmanTrend(items) {
  let x = null, P = null, lastT = null;
  return items.map(it => {
    const before = x;
    if (it.est != null) {
      if (x == null) { x = it.est; P = 9; }
      else {
        P += 0.01 * Math.max(0, (it.time - lastT) / 86400);
        const R = it.se ** 2 + 4; // + (2 ml/kg/min)² day-to-day model error
        const K = P / (P + R);
        x += K * (it.est - x);
        P *= 1 - K;
      }
      lastT = it.time;
    }
    return { ...it, trend: x, trendVar: P, trendBefore: before };
  });
}

// Whole history for one rider: rides = [{ id, startTime, samples }] in any order.
export function vo2History(rides, params) {
  const sorted = [...rides].sort((a, b) => a.startTime - b.startTime);
  const drifts = [];
  const perRide = sorted.map(r => {
    const e = estimateRide(r.samples, params, drifts);
    if (e.driftFitted != null) drifts.push(e.driftFitted);
    return { rideId: r.id, time: r.startTime, ...e };
  });
  return kalmanTrend(perRide);
}
