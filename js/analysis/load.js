// Training load: daily TSS, CTL (fitness), ATL (fatigue), TSB (form), ramp rate, weekly totals.
// activities: [{ startTime (unix s), tss, time (s) }]
import { localDay, dayNum, dayStr, weekStart } from './dates.js';

export const CTL_DAYS = 42;
export const ATL_DAYS = 7;

// Map day number -> summed TSS (multiple activities per day add up).
export function tssByDay(activities) {
  const m = new Map();
  for (const a of activities) {
    if (!(a.tss > 0)) continue;
    const n = dayNum(localDay(a.startTime));
    m.set(n, (m.get(n) ?? 0) + a.tss);
  }
  return m;
}

// One entry per calendar day from the first activity to `until` (inclusive), rest days included.
// CTL/ATL start from the initial values on the day before the first activity.
// TSB uses yesterday's CTL and ATL (form at the start of the day).
// Ramp = CTL today - CTL 7 days ago.
export function loadSeries(activities, { until, initialCtl = 0, initialAtl = 0 } = {}) {
  const byDay = tssByDay(activities);
  if (!byDay.size) return [];
  const first = Math.min(...byDay.keys());
  const last = Math.max(until != null ? dayNum(until) : -Infinity, ...byDay.keys());
  const out = [];
  let ctl = initialCtl, atl = initialAtl;
  for (let n = first; n <= last; n++) {
    const tss = byDay.get(n) ?? 0;
    const tsb = ctl - atl;
    ctl += (tss - ctl) / CTL_DAYS;
    atl += (tss - atl) / ATL_DAYS;
    const i = n - first;
    const ctl7 = i >= 7 ? out[i - 7].ctl : initialCtl;
    out.push({ day: dayStr(n), n, tss, ctl, atl, tsb, ramp: ctl - ctl7 });
  }
  return out;
}

// Weekly (Mon–Sun) totals for the `weeks` weeks ending with the week containing `until`.
export function weeklyLoad(activities, series, { until, weeks = 12 } = {}) {
  const end = dayNum(until);
  const lastWeek = weekStart(end);
  const byN = new Map(series.map(s => [s.n, s]));
  const rows = [];
  for (let k = weeks - 1; k >= 0; k--) {
    const ws = lastWeek - 7 * k;
    rows.push({ weekStart: dayStr(ws), n: ws, tss: 0, time: 0, count: 0, ramp: byN.get(Math.min(ws + 6, end))?.ramp ?? null });
  }
  const first = rows[0].n;
  for (const a of activities) {
    const n = dayNum(localDay(a.startTime));
    if (n < first || n > end) continue;
    const row = rows[Math.floor((weekStart(n) - first) / 7)];
    row.tss += a.tss ?? 0;
    row.time += a.time ?? 0;
    row.count += 1;
  }
  return rows;
}
