import { describe, test, eq, near } from './harness.js';
import { estimateRide, kalmanTrend, vo2History, weightedMedian, leastSquares, vo2FromPower } from '../js/analysis/vo2max.js';

// Deterministic noise: mulberry32 + Box–Muller.
function rng(seed) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}

// Synthetic ride: HR = HRrest + (VO2 − 3.5)/(VO2max − 3.5)·(HRmax − HRrest) + drift·t,
// smoothed with a 30 s moving average, plus noise.
function syntheticRide({ steps, weight = 75, hrRest = 55, hrMax = 193, vo2max = 53, drift = 0.1, pNoise = 8, hrNoise = 1, seed = 42 }) {
  const g = rng(seed);
  const target = steps.flatMap(([min, w]) => new Array(min * 60).fill(w));
  const hrIdeal = target.map((w, i) => hrRest + (vo2FromPower(w, weight) - 3.5) / (vo2max - 3.5) * (hrMax - hrRest) + drift * (i / 60));
  const t = [], p = [], h = [];
  for (let i = 0; i < target.length; i++) {
    const win = hrIdeal.slice(Math.max(0, i - 29), i + 1);
    t.push(1_800_000_000 + i);
    p.push(Math.round(target[i] + pNoise * g()));
    h.push(Math.round((win.reduce((s, v) => s + v, 0) / win.length + hrNoise * g()) * 10) / 10);
  }
  return { t, p, h };
}

const PARAMS = { weight: 75, hrRest: 55, hrMax: 193 };

describe('VO2max helpers', () => {
  test('ACSM cycling equation', () => near(vo2FromPower(200, 75), 35.8));
  test('weighted median', () => { eq(weightedMedian([1, 2, 3, 10], [1, 1, 1, 1]), 2); eq(weightedMedian([1, 2, 3, 10], [1, 1, 1, 5]), 10); });
  test('least squares recovers a plane', () => {
    const X = [], y = [];
    for (let i = 0; i < 10; i++) for (let j = 0; j < 5; j++) { X.push([1, i, j]); y.push(3 + 2 * i - 0.5 * j); }
    const c = leastSquares(X, y); near(c[0], 3); near(c[1], 2); near(c[2], -0.5);
  });
});

describe('VO2max per ride', () => {
  // Spec ride: 120 W 10 min → 160/200/240 W 20 min each → 180 W (20 min), 90 min total.
  const ride = syntheticRide({ steps: [[10, 120], [20, 160], [20, 200], [20, 240], [20, 180]] });
  const r = estimateRide(ride, PARAMS);
  test('estimate 52.8 ± 0.5', () => { if (!(Math.abs(r.est - 52.8) <= 0.5)) throw new Error(`estimate ${r.est}`); });
  test('drift ≈ 0.1', () => near(r.drift, 0.1, '', 0.02));
  test('uncertainty is small', () => { if (!(r.se > 0.5 && r.se < 1.5)) throw new Error(`se ${r.se}`); });
  test('enough windows', () => { if (r.n < 20) throw new Error(`only ${r.n} windows`); });
  test('step ride is not used to fit drift (power varies)', () => eq(r.driftSource, 'default'));

  const steady = syntheticRide({ steps: [[60, 200]], drift: 0.15, seed: 7 });
  const s = estimateRide(steady, PARAMS);
  test('steady ride fits drift', () => { eq(s.driftSource, 'fitted'); near(s.drift, 0.15, '', 0.02); });
  test('steady ride estimate', () => near(s.est, 53, '', 1));
  test('no secondary value without VO2 range', () => eq(s.secondary, null));

  test('fitted drift carries to later interval rides', () => {
    const hist = vo2History([
      { id: 'b', startTime: 200, samples: syntheticRide({ steps: [[10, 120], [20, 160], [20, 200], [20, 240], [20, 180]], drift: 0.15 }) },
      { id: 'a', startTime: 100, samples: steady },
    ], PARAMS);
    eq(hist[0].rideId, 'a'); eq(hist[1].driftSource, 'previous rides'); near(hist[1].drift, s.drift);
  });

  test('easy ride → no estimate with reason', () => {
    const easy = estimateRide(syntheticRide({ steps: [[40, 100]] }), PARAMS);
    eq(easy.est, null); eq(typeof easy.reason, 'string');
  });
  test('no HR → no estimate', () => {
    const noHr = estimateRide({ ...ride, h: ride.h.map(() => null) }, PARAMS);
    eq(noHr.est, null); eq(noHr.windows, 0);
  });
});

describe('VO2max trend (Kalman)', () => {
  const k = kalmanTrend([
    { time: 0, est: 50, se: 1 },
    { time: 86400 * 5, est: null },
    { time: 86400 * 10, est: 54, se: 1 },
  ]);
  test('starts at first estimate, variance 9', () => { eq(k[0].trend, 50); eq(k[0].trendVar, 9); });
  test('ride without estimate keeps trend', () => eq(k[1].trend, 50));
  test('update after 10 days', () => { near(k[2].trend, 52.58156); near(k[2].trendVar, 3.22695); eq(k[2].trendBefore, 50); });
});
