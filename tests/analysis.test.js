// Expected values were computed independently (Python) from the formulas in the spec.
import { describe, test, eq, near } from './harness.js';
import { localDay, berlinToUnix, localTime } from '../js/analysis/dates.js';
import { loadSeries, weeklyLoad, tssByDay } from '../js/analysis/load.js';
import { cleanHr, findSteadyBlock, decoupling, decouplingLabel } from '../js/analysis/decoupling.js';
import { powerZoneTimes, hrTss } from '../js/analysis/zones.js';
import { lthrFromTest } from '../js/analysis/lthr.js';

// Fixture: two rides on Mon 5 Jan 2026 (Berlin), one on Wed 7 Jan, one on Wed 14 Jan.
const ACTS = [
  { startTime: 1767596400, tss: 100, time: 3600 }, // 2026-01-05 08:00 CET
  { startTime: 1767628800, tss: 50, time: 1800 },  // 2026-01-05 17:00 CET
  { startTime: 1767767400, tss: 80, time: 3000 },  // 2026-01-07 07:30 CET
  { startTime: 1768410000, tss: 60, time: 2400 },  // 2026-01-14 18:00 CET
];
const UNTIL = '2026-01-18';

describe('dates', () => {
  test('assigns to Berlin day, not UTC (winter, DST start night)', () => eq(localDay(1774740600), '2026-03-29'));
  test('summer time after 22:00 UTC is next day', () => eq(localDay(1782945000), '2026-07-02'));
  test('summer time before 22:00 UTC is same day', () => eq(localDay(1782941400), '2026-07-01'));
  test('Berlin local → unix (summer)', () => eq(berlinToUnix('2026-07-02', '00:30'), 1782945000));
  test('Berlin local → unix (DST start night)', () => eq(berlinToUnix('2026-03-29', '00:30'), 1774740600));
  test('Berlin local → unix (winter)', () => eq(berlinToUnix('2026-01-05', '08:00'), 1767596400));
  test('localTime round trip', () => eq(localTime(berlinToUnix('2026-10-25', '18:45')), '18:45'));
});

describe('CTL / ATL / TSB', () => {
  const s = loadSeries(ACTS, { until: UNTIL });
  const at = d => s.find(x => x.day === d);
  test('one entry per day incl. rest days', () => eq(s.length, 14));
  test('sums multiple workouts per day', () => eq(at('2026-01-05').tss, 150));
  test('rest days have TSS 0', () => eq(at('2026-01-06').tss, 0));
  test('day 1', () => { const d = at('2026-01-05'); near(d.ctl, 3.571429); near(d.atl, 21.428571); near(d.tsb, 0); near(d.ramp, 3.571429); });
  test('day 2 (TSB uses yesterday)', () => { const d = at('2026-01-06'); near(d.ctl, 3.486395); near(d.atl, 18.367347); near(d.tsb, -17.857143); });
  test('day 3', () => { const d = at('2026-01-07'); near(d.ctl, 5.308147); near(d.atl, 27.172012); near(d.tsb, -14.880952); });
  test('ramp = CTL − CTL 7 days ago', () => near(at('2026-01-14').ramp, 0.604624));
  test('last day', () => { const d = at('2026-01-18'); near(d.ctl, 5.369444); near(d.atl, 9.612125); near(d.tsb, -5.713740); near(d.ramp, 0.549065); });
  test('initial CTL/ATL', () => {
    const s2 = loadSeries(ACTS, { until: UNTIL, initialCtl: 50, initialAtl: 60 });
    near(s2[0].ctl, 52.380952); near(s2[0].atl, 72.857143); near(s2[0].tsb, -10); near(s2[0].ramp, 2.380952);
    const last = s2.at(-1); near(last.ctl, 41.051834); near(last.atl, 16.544726); near(last.tsb, 22.750918); near(last.ramp, -6.007384);
  });
  test('no activities → empty', () => eq(loadSeries([], { until: UNTIL }).length, 0));
  test('zero/undefined TSS ignored', () => eq(tssByDay([{ startTime: 1767596400, tss: null }]).size, 0));
});

describe('weekly load', () => {
  const s = loadSeries(ACTS, { until: UNTIL });
  const w = weeklyLoad(ACTS, s, { until: UNTIL, weeks: 3 });
  test('Mon–Sun weeks', () => eq(w.map(x => x.weekStart).join(), '2025-12-29,2026-01-05,2026-01-12'));
  test('empty week before data', () => { eq(w[0].tss, 0); eq(w[0].count, 0); eq(w[0].ramp, null); });
  test('week totals', () => { eq(w[1].tss, 230); eq(w[1].time, 8400); eq(w[1].count, 3); near(w[1].ramp, 4.820379); });
  test('current week ramp at `until`', () => { eq(w[2].tss, 60); eq(w[2].count, 1); near(w[2].ramp, 0.549065); });
});

// 60 min: 10 min @120 W, 40 min @200 W, 10 min @100 W. HR 140 in first half of main block, 150 in second.
function steadyRide() {
  const p = [], h = [];
  for (let i = 0; i < 3600; i++) {
    p.push(i < 600 ? 120 : i < 3000 ? 200 : 100);
    h.push(i < 600 ? 120 : i < 1800 ? 140 : i < 3000 ? 150 : 130);
  }
  return { p, h };
}

describe('HR cleaning', () => {
  test('removes short dips and spikes', () => {
    const h = [140, 140, 140, 140, 121, 140, 140, 140, 140, 175, 140, 140];
    const c = cleanHr(h, { maxHr: 190 });
    eq(c[4], null, 'dip'); eq(c[9], null, 'spike'); eq(c[3], 140);
  });
  test('removes values above max HR', () => eq(cleanHr([150, 150, 205, 150, 150], { maxHr: 200 })[2], null));
  test('keeps gradual drift', () => eq(cleanHr([140, 142, 144, 146, 148, 150]).filter(v => v == null).length, 0));
});

describe('decoupling', () => {
  const r = steadyRide();
  test('scan finds main block', () => { const b = findSteadyBlock(r.p, []); eq(b.start, 600); eq(b.end, 3000); });
  test('lap-based block', () => {
    const laps = [{ start: 0, end: 600 }, { start: 600, end: 3000 }, { start: 3000, end: 3600 }];
    const b = findSteadyBlock(r.p, laps); eq(b.start, 600); eq(b.end, 3000);
  });
  test('value and label', () => { const d = decoupling(r, []); near(d.pct, 6.666667); eq(d.label, 'moderate'); });
  test('labels', () => { eq(decouplingLabel(4.9), 'good'); eq(decouplingLabel(-2), 'good'); eq(decouplingLabel(8), 'moderate'); eq(decouplingLabel(8.1), 'high'); });
  test('needs ≥45 min', () => eq(decoupling({ p: r.p.slice(0, 2000), h: r.h.slice(0, 2000) }, []).pct, undefined));
  test('needs HR', () => eq(decoupling({ p: r.p, h: r.p.map(() => null) }, []).pct, undefined));
  test('ignores HR dropouts', () => {
    const h = r.h.slice(); for (let i = 700; i < 3000; i += 97) h[i] = 90;
    near(decoupling({ p: r.p, h }, []).pct, 6.666667, '', 1e-3);
  });
});

describe('LTHR test', () => {
  // 10 min warm-up, 30 min test (HR 150 for 10 min, then 168 for 20 min), 5 min cool-down
  const p = [], hArr = [];
  for (let i = 0; i < 2700; i++) {
    p.push(i < 600 ? 150 : i < 2400 ? 235 : 120);
    hArr.push(i < 600 ? 120 : i < 1200 ? 150 : i < 2400 ? 168 : 130);
  }
  const laps = [{ start: 0, end: 600, label: 'Warm-up' }, { start: 600, end: 2400, label: 'LTHR test' }, { start: 2400, end: 2700, label: 'Cool-down' }];
  test('average HR of last 20 min of the test block', () => eq(lthrFromTest({ p, h: hArr }, laps, { ftp: 250 }).lthr, 168));
  test('test power check', () => { const r = lthrFromTest({ p, h: hArr }, laps, { ftp: 250 }); near(r.avgPower, 235); eq(r.tooEasy, false); });
  test('flags a too-easy test', () => eq(lthrFromTest({ p, h: hArr }, laps, { ftp: 300 }).tooEasy, true));
  test('not a test ride → null', () => eq(lthrFromTest({ p, h: hArr }, [laps[0]], {}), null));
  test('incomplete test block', () => eq(lthrFromTest({ p, h: hArr }, [{ start: 600, end: 1800, label: 'LTHR test' }], {}).lthr, undefined));
  test('missing HR', () => eq(lthrFromTest({ p, h: hArr.map(() => null) }, laps, {}).lthr, undefined));
  const times = (at, gap) => p.map((_, i) => 1000 + i + (i >= at ? gap : 0));
  test('no pause → not flagged', () => { const r = lthrFromTest({ t: times(0, 0), p, h: hArr }, laps, {}); eq(r.stopped, 0); eq(r.interrupted, false); });
  test('flags a pause in the test', () => { const r = lthrFromTest({ t: times(1800, 180), p, h: hArr }, laps, {}); eq(r.stopped, 180); eq(r.interrupted, true); });
  test('ignores a pause before the test', () => eq(lthrFromTest({ t: times(300, 180), p, h: hArr }, laps, {}).interrupted, false));
  test('ignores a pause right before the test block', () => eq(lthrFromTest({ t: times(600, 180), p, h: hArr }, laps, {}).interrupted, false));
  test('flags coasting without auto pause', () => eq(lthrFromTest({ p: p.map((w, i) => (i >= 1500 && i < 1530 ? 0 : w)), h: hArr }, laps, {}).stopped, 30));
  // An abandoned 5 min attempt at 100 W in front of the full test
  const p2 = [...Array(300).fill(100), ...p.slice(600, 2400)], h2 = [...Array(300).fill(140), ...hArr.slice(600, 2400)];
  test('uses the longest attempt', () => {
    const r = lthrFromTest({ p: p2, h: h2 }, [{ start: 0, end: 300, label: 'LTHR test' }, { start: 300, end: 2100, label: 'LTHR test' }], {});
    eq(r.lthr, 168); near(r.avgPower, 235);
  });
  test('longest attempt first, short retry after', () => eq(lthrFromTest({ p, h: hArr }, [laps[1], { start: 2400, end: 2700, label: 'LTHR test' }], {}).lthr, 168));
  test('restart within the same lap', () => { const r = lthrFromTest({ p: p2, h: h2 }, [{ start: 0, end: 2100, label: 'LTHR test' }], {}); eq(r.lthr, 168); near(r.avgPower, 235); });
});

describe('zones', () => {
  test('power zones (Coggan 7)', () => {
    const z = powerZoneTimes([100, 150, 200, 250, 280, 320, 400, null], 250);
    // 40 %, 60 %, 80 %, 100 %, 112 %, 128 %, 160 % of FTP → one sample in each zone
    eq(z.map(x => x.seconds).join(), '1,1,1,1,1,1,1');
  });
  test('hrTSS', () => near(hrTss(3600, 150, 170), 77.854671));
});
