// Ride statistics (avg/max, normalized power, IF, TSS, kJ, distance) and ride assembly.

const valid = arr => arr.filter(v => v != null);
const avg = arr => { const v = valid(arr); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const max = arr => {
  let m = null;
  for (const v of arr) if (v != null && (m == null || v > m)) m = v;
  return m;
};

export function normalizedPower(power) {
  if (!power.some(v => v != null)) return null;
  const p = power.map(v => v ?? 0);
  if (p.length < 30) return avg(p);
  let sum = 0, acc4 = 0, n = 0;
  for (let i = 0; i < p.length; i++) {
    sum += p[i];
    if (i >= 30) sum -= p[i - 30];
    if (i >= 29) { acc4 += (sum / 30) ** 4; n++; }
  }
  return (acc4 / n) ** 0.25;
}

// Stats over sample index range [a, b).
export function computeStats(s, ftp, a = 0, b = s.t.length) {
  const slice = k => s[k].slice(a, b);
  const p = slice('p'), h = slice('h'), c = slice('c'), v = slice('v');
  const time = b - a;
  const np = normalizedPower(p);
  const IF = np && ftp ? np / ftp : null;
  const kj = p.reduce((acc, w) => acc + (w ?? 0), 0) / 1000;
  const distance = v.reduce((acc, kmh) => acc + (kmh ?? 0) / 3.6, 0); // meters
  return {
    time,
    avgPower: avg(p), maxPower: max(p), np, if: IF,
    tss: IF ? (time / 3600) * IF * IF * 100 : null,
    kj,
    avgHr: avg(h), maxHr: max(h),
    avgCadence: avg(c.map(x => (x ? x : null))), // exclude coasting zeros
    maxCadence: max(c),
    distance,
  };
}

export function buildRide(rec, meta) {
  const n = rec.count;
  const laps = rec.laps.map((l, k) => {
    const end = k + 1 < rec.laps.length ? rec.laps[k + 1].index : n;
    return { start: l.index, end, label: l.label, stats: computeStats(rec.s, meta.ftp, l.index, end) };
  }).filter(l => l.end > l.start);
  // A few seconds ridden after the workout ended (before pressing Finish) belong to the last lap.
  if (laps.length > 1 && laps.at(-1).end - laps.at(-1).start < 15) {
    const tail = laps.pop(), last = laps.at(-1);
    last.end = tail.end;
    last.stats = computeStats(rec.s, meta.ftp, last.start, last.end);
  }
  return {
    id: `${rec.startTime}`,
    startTime: rec.startTime,
    endTime: n ? rec.s.t[n - 1] : rec.startTime,
    name: meta.name,
    source: 'recorded',
    tssSource: 'power',
    workoutId: meta.workoutId ?? null,
    riderId: meta.riderId,
    riderName: meta.riderName,
    ftp: meta.ftp,
    stats: computeStats(rec.s, meta.ftp),
    laps,
    events: rec.events,
    samples: rec.s,
  };
}
