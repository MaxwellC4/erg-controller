// Workout helpers: flatten repeats into a timeline, compute targets, zones and
// planned stress (TSS / IF).

// Coggan power zones by % FTP.
export const ZONES = [
  { id: 1, name: 'Recovery',  max: 55 },
  { id: 2, name: 'Endurance', max: 75 },
  { id: 3, name: 'Tempo',     max: 90 },
  { id: 4, name: 'Threshold', max: 105 },
  { id: 5, name: 'VO2max',    max: 120 },
  { id: 6, name: 'Anaerobic', max: Infinity },
];

export const zoneOf = pct => (pct == null ? 0 : ZONES.find(z => pct < z.max + 0.5)?.id ?? 6);
export const zoneColor = pct => (pct == null ? 'var(--z0)' : `var(--z${zoneOf(pct)})`);

// Flatten nested repeats: [{ ...seg, start, index, rep: '2/5' | null }]
export function expand(steps) {
  const out = [];
  let t = 0;
  const walk = (list, rep) => {
    for (const s of list) {
      if (s.type === 'repeat') {
        for (let k = 0; k < s.count; k++) walk(s.steps, `${k + 1}/${s.count}`);
      } else {
        out.push({ ...s, start: t, index: out.length, rep });
        t += s.dur;
      }
    }
  };
  walk(steps || [], null);
  return out;
}

export const totalDuration = segs => (segs.length ? segs.at(-1).start + segs.at(-1).dur : 0);

// Segment value (in its own unit) at fraction 0..1 through it.
export const segValueAt = (seg, frac) => seg.from + (seg.to - seg.from) * Math.min(1, Math.max(0, frac));

// Express a segment value as % FTP (for charts / zones).
export function toPct(seg, value, ftp) {
  if (seg.unit === 'free') return null;
  return seg.unit === 'w' ? (value / ftp) * 100 : value;
}

export function toWatts(seg, value, ftp) {
  if (seg.unit === 'free') return null;
  return seg.unit === 'w' ? value : (value / 100) * ftp;
}

// Planned intensity factor and TSS from the target profile (free segments count as 50 %).
export function plannedMetrics(segs, ftp) {
  const dur = totalDuration(segs);
  if (!dur) return { duration: 0, if: 0, tss: 0, kj: 0 };
  let sum4 = 0, sumW = 0;
  for (const s of segs) {
    for (let k = 0; k < s.dur; k++) {
      const pct = s.unit === 'free' ? 50 : toPct(s, segValueAt(s, (k + 0.5) / s.dur), ftp);
      sum4 += (pct / 100) ** 4;
      sumW += (pct / 100) * ftp;
    }
  }
  const IF = (sum4 / dur) ** 0.25;
  return { duration: dur, if: IF, tss: (dur / 3600) * IF * IF * 100, kj: sumW / 1000 };
}

export function describeSeg(seg, ftp) {
  if (!seg) return '';
  if (seg.unit === 'free') return 'Free ride';
  const unit = seg.unit === 'w' ? 'W' : '%';
  const range = seg.from === seg.to ? `${seg.from}${unit}` : `${seg.from}→${seg.to}${unit}`;
  const watts = seg.unit === '%'
    ? ` · ${Math.round(toWatts(seg, seg.from, ftp))}${seg.from !== seg.to ? '→' + Math.round(toWatts(seg, seg.to, ftp)) : ''} W`
    : '';
  return range + watts + (seg.cad ? ` · ${seg.cad} rpm` : '');
}
