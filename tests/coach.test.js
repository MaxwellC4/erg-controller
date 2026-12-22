import { describe, test, eq } from './harness.js';
import { suggest, outlook, completion, LADDERS } from '../js/analysis/coach.js';
import { berlinToUnix, dayNum, dayStr } from '../js/analysis/dates.js';
import { getWorkout } from '../js/workout/library.js';
import { expand, plannedMetrics, segValueAt } from '../js/workout/model.js';
import { DEFAULT_SETTINGS } from '../js/core/store.js';

const rider = { id: 'a', ftp: 240, lthr: 172 };
const TODAY = '2026-12-22'; // Tuesday
const ago = k => dayStr(dayNum(TODAY) - k);
// A ride of a built-in workout; `power` scales the work, `share` cuts the ride short.
function ride(id, daysAgo, { power = 1, share = 1, ftp = 240 } = {}) {
  const segs = expand(getWorkout({ state: { workouts: [] } }, id).steps);
  const pm = plannedMetrics(segs, ftp);
  const end = pm.duration * share;
  const laps = segs.filter(s => s.start < end).map(s => ({ start: s.start, end: Math.min(end, s.start + s.dur), label: s.label, stats: { avgPower: segValueAt(s, 0.5) / 100 * ftp * power } }));
  return { riderId: 'a', workoutId: id, startTime: berlinToUnix(ago(daysAgo), '18:00'), ftp, laps, stats: { tss: pm.tss * share, time: end, if: pm.if } };
}
const manual = (daysAgo, tss, time) => ({ riderId: 'a', workoutId: null, startTime: berlinToUnix(ago(daysAgo), '08:00'), laps: [], stats: { tss, time } });
const test0 = ride('b-ramp', 20, { share: 0.6 }); // a recent test, so no test is due
const go = (rides, o = {}) => suggest({ rides, rider, today: TODAY, ...o });

describe('coach', () => {
  test('off by default', () => eq(DEFAULT_SETTINGS.coach, false));
  test('every ladder workout exists', () => Object.values(LADDERS).flat().forEach(id => eq(!!getWorkout({ state: { workouts: [] } }, id), true, id)));
  test('completion of a full ride', () => eq(completion(ride('b-ss-3x12', 1)), 1));
  test('completion counts only work at target', () => eq(completion(ride('b-ss-3x12', 1, { power: 0.85 })), 0));
  test('no history, no LTHR → LTHR test', () => eq(go([], { rider: { ...rider, lthr: null } }).id, 'b-lthr'));
  test('unsaved LTHR test is not suggested again', () => {
    const s = go([ride('b-lthr', 3)], { rider: { ...rider, lthr: null } });
    eq(s.id, 'b-ss-3x12'); eq(s.reasons.some(r => r.includes('History')), true);
  });
  test('test never done → ramp test', () => eq(go([ride('b-z2-60', 2)]).id, 'b-ramp'));
  test('recent test → first sweet spot', () => eq(go([test0, ride('b-z2-60', 2)]).id, 'b-ss-3x12'));
  test('FTP notice → ramp test', () => eq(go([test0, ride('b-z2-60', 2)], { ftpNotice: { estimate: 252 } }).id, 'b-ramp'));
  test('hard yesterday → day off', () => eq(go([test0, ride('b-ss-3x12', 1)]).type, 'rest'));
  test('hard yesterday, 5 days a week → easy', () => eq(go([test0, ride('b-ss-3x12', 1)], { daysPerWeek: 5 }).id, 'b-z2-60'));
  test('recovery ride done → done', () => eq(go([test0, ride('b-recovery-30', 0)]).type, 'done'));
  test('commute today still leaves room', () => eq(go([test0, ride('b-z2-60', 2), manual(0, 25, 2100)]).type, 'workout'));
  test('sweet spot is followed by threshold', () => eq(go([test0, ride('b-ss-3x12', 2)]).id, 'b-thr-3x10'));
  test('then sweet spot moves up', () => eq(go([test0, ride('b-ss-3x12', 9), ride('b-thr-3x10', 7)]).id, 'b-ss-3x15'));
  test('threshold and VO2max alternate', () => eq(go([test0, ride('b-thr-3x10', 9), ride('b-ss-3x12', 7)]).id, 'b-40-20'));
  test('missed workout is repeated', () => eq(go([test0, ride('b-ss-3x15', 9, { share: 0.5 }), ride('b-thr-3x10', 7)]).id, 'b-ss-3x15'));
  test('missed twice → step back', () => eq(go([ride('b-ramp', 25, { share: 0.6 }), ride('b-ss-3x15', 16, { share: 0.5 }), ride('b-ss-3x15', 9, { share: 0.5 }), ride('b-thr-3x10', 7)]).id, 'b-ss-3x12'));
  test('higher FTP → step back', () => eq(go([test0, ride('b-ss-3x15', 9), ride('b-thr-3x10', 7)], { rider: { ...rider, ftp: 250 } }).id, 'b-ss-3x12'));
  test('hard sessions used up → easy', () => eq(go([test0, ride('b-ss-3x12', 5), ride('b-thr-3x10', 2)]).type, 'easy'));
  test('enough training days → rest', () => eq(go([test0, ...[2, 3, 5, 6].map(d => ride('b-z2-60', d))]).type, 'rest'));
  test('commutes do not block training', () => eq(go([test0, ...[0, 1, 2, 3, 4, 5].map(d => manual(d, 22, 2100))]).type, 'workout'));
  test('trained today → done', () => eq(go([test0, ride('b-z2-60', 0)]).type, 'done'));
  test('other rider is ignored', () => eq(go([test0, { ...ride('b-ss-3x12', 1), riderId: 'b' }, ride('b-z2-60', 2)]).type, 'workout'));
  test('long break → easy restart', () => eq(go([ride('b-ss-3x12', 15)]).id, 'b-z2-60'));
  test('sick → rest', () => eq(go([test0], { feel: { day: TODAY, feel: 'sick', lastSick: TODAY } }).type, 'rest'));
  test('after illness → recovery ride', () => eq(go([test0], { feel: { day: ago(1), feel: 'sick', lastSick: ago(1) } }).id, 'b-recovery-30'));
  test('tired → recovery ride', () => eq(go([test0, ride('b-z2-60', 2)], { feel: { day: TODAY, feel: 'tired' } }).id, 'b-recovery-30'));
  test('yesterday\'s "tired" is forgotten', () => eq(go([test0, ride('b-z2-60', 2)], { feel: { day: ago(1), feel: 'tired' } }).type, 'workout'));
  test('hard manual ride counts as hard', () => eq(go([test0, manual(1, 80, 3600)], { daysPerWeek: 5 }).type, 'easy'));

  // Follow the coach for half a year with every combination of options.
  for (const daysPerWeek of [2, 3, 4, 5, 6]) for (const hardPerWeek of [1, 2, 3]) {
    test(`26 weeks, ${daysPerWeek} days / ${hardPerWeek} hard`, () => {
      const plan = outlook({ rides: [], rider: { ...rider, lthr: null }, today: TODAY, daysPerWeek, hardPerWeek }, 181);
      const hard = plan.map(d => d.type === 'workout' || d.type === 'test');
      hard.forEach((x, i) => { if (x && hard[i + 1]) throw new Error(`hard days in a row at ${plan[i].day}`); });
      for (let i = 0; i + 7 <= plan.length; i++) {
        const w = plan.slice(i, i + 7);
        if (w.filter((_, k) => hard[i + k]).length > hardPerWeek) throw new Error(`too many hard days from ${w[0].day}`);
        if (w.filter(d => d.id && d.id !== 'b-recovery-30').length > daysPerWeek) throw new Error(`too many days from ${w[0].day}`);
      }
      const tests = plan.filter(d => d.type === 'test').length;
      if (tests < 4 || tests > 8) throw new Error(`${tests} tests`);
      if (plan.filter(d => d.type === 'workout').length < 15) throw new Error('hardly any training');
    });
  }
});
