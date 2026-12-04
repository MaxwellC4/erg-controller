// HR cleaning and aerobic decoupling (Pw:HR).

const median = arr => {
  const v = arr.filter(x => x != null).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

// Removes implausible HR samples (set to null):
// - above max HR or below 30 bpm
// - more than `maxDev` bpm away from the 5-second centered median (strap dropouts/spikes)
export function cleanHr(hr, { maxHr = 220, maxDev = 10 } = {}) {
  const valid = hr.map(v => (v != null && v >= 30 && v <= maxHr ? v : null));
  return valid.map((v, i) => {
    if (v == null) return null;
    const med = median(valid.slice(Math.max(0, i - 2), i + 3));
    return Math.abs(v - med) > maxDev ? null : v;
  });
}

const CHUNK = 60;

function chunkMeans(power) {
  const out = [];
  for (let i = 0; i + CHUNK <= power.length; i += CHUNK) {
    let s = 0;
    for (let k = i; k < i + CHUNK; k++) s += power[k] ?? 0;
    out.push(s / CHUNK);
  }
  return out;
}

const steady = (means, tol) => {
  if (!means.length) return false;
  const med = median(means);
  return med > 0 && Math.max(...means) <= med * (1 + tol) && Math.min(...means) >= med * (1 - tol);
};

// Longest steady block [start, end) in samples: every 1-minute mean within ±tol of the block median.
// Workout laps are tried first (in ERG they are the exact steady segments); otherwise a scan over 1-min chunks.
export function findSteadyBlock(power, laps = [], { tol = 0.05, minSeconds = 1200 } = {}) {
  let best = null;
  const consider = (start, end) => {
    if (end - start >= minSeconds && (!best || end - start > best.end - best.start)) best = { start, end };
  };
  for (const l of laps) {
    const means = chunkMeans(power.slice(l.start, l.end));
    if (steady(means, tol)) consider(l.start, l.start + means.length * CHUNK);
  }
  if (best) return best;

  const means = chunkMeans(power);
  for (let i = 0; i < means.length; i++) {
    if (means[i] <= 0) continue;
    const sorted = [];
    let lo = Infinity, hi = -Infinity, j = i;
    for (; j < means.length; j++) {
      const v = means[j];
      const pos = sorted.findIndex(x => x > v);
      sorted.splice(pos < 0 ? sorted.length : pos, 0, v);
      lo = Math.min(lo, v); hi = Math.max(hi, v);
      const n = sorted.length, med = n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
      if (hi > med * (1 + tol) || lo < med * (1 - tol)) break;
    }
    consider(i * CHUNK, j * CHUNK);
    if (j >= means.length) break;
  }
  return best;
}

export function decouplingLabel(pct) {
  if (pct < 5) return 'good';
  if (pct <= 8) return 'moderate';
  return 'high';
}

// Pw:HR decoupling of the main steady block. Returns null when not applicable.
// samples: { p: [], h: [] } at 1 Hz.
export function decoupling(samples, laps, { maxHr = 220, minRideSeconds = 2700 } = {}) {
  const { p, h } = samples;
  if (p.length < minRideSeconds) return { reason: 'Ride shorter than 45 min' };
  const hr = cleanHr(h, { maxHr });
  if (hr.filter(v => v != null).length < p.length * 0.5) return { reason: 'Not enough heart-rate data' };
  const block = findSteadyBlock(p, laps);
  if (!block) return { reason: 'No steady block of 20+ min found' };
  const mid = block.start + Math.floor((block.end - block.start) / 2);
  const ratio = (a, b) => {
    let ps = 0, hs = 0;
    for (let i = a; i < b; i++) if (hr[i] != null && p[i] > 0) { ps += p[i]; hs += hr[i]; }
    return hs ? ps / hs : null;
  };
  const r1 = ratio(block.start, mid), r2 = ratio(mid, block.end);
  if (!r1 || !r2) return { reason: 'Not enough heart-rate data in the steady block' };
  const pct = ((r1 - r2) / r1) * 100;
  return { pct, label: decouplingLabel(pct), start: block.start, end: block.end, r1, r2 };
}
