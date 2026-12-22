import { describe, test, eq, near } from './harness.js';
import { recurringRides, recurringTss, buildRecurring } from '../js/analysis/recurring.js';
import { suggest, outlook } from '../js/analysis/coach.js';
import { berlinToUnix, localDay } from '../js/analysis/dates.js';

const commute = { id: 'c', name: 'Commute', minutes: 35, intensity: 'steady', days: [1, 2, 3, 4, 5], since: '2026-12-01', until: null };
const rider = { id: 'a', ftp: 240, lthr: 172, recurring: [commute] };
const TODAY = '2026-12-22'; // Tuesday
const manual = (day, minutes) => ({ riderId: 'a', source: 'manual', startTime: berlinToUnix(day, '17:00'), stats: { time: minutes * 60, tss: 40 } });
const days = (r, rides = []) => recurringRides(r, rides, TODAY).map(x => localDay(x.startTime));
const ramp = { riderId: 'a', workoutId: 'b-ramp', startTime: berlinToUnix('2026-12-05', '18:00'), ftp: 240, simulated: true, laps: [], stats: { tss: 40, time: 1500, if: 0.9 } };

describe('regular rides', () => {
  test('35 min steady ≈ 25 TSS', () => near(recurringTss(commute), 24.6, '', 0.1));
  test('weekdays only, including today', () => { const d = days(rider); eq(d.length, 16); eq(d.includes('2026-12-05'), false); eq(d.at(-1), TODAY); });
  test('no rules → nothing', () => eq(days({ id: 'a' }).length, 0));
  test('end date', () => eq(days({ ...rider, recurring: [{ ...commute, until: '2026-12-04' }] }).length, 4));
  test('time off', () => eq(days({ ...rider, timeOff: [{ from: '2026-12-21', to: '2027-01-06' }] }).at(-1), '2026-12-18'));
  test('similar ride by hand replaces it', () => eq(days(rider, [manual('2026-12-21', 40)]).includes('2026-12-21'), false));
  test('long ride by hand is extra', () => eq(days(rider, [manual('2026-12-21', 120)]).includes('2026-12-21'), true));
  test('ride of another rider is ignored', () => eq(days(rider, [{ ...manual('2026-12-21', 35), riderId: 'b' }]).length, 16));
  test('invalid input is rejected', () => { let m = ''; try { buildRecurring({ ...commute, days: [] }); } catch (e) { m = e.message; } eq(m, 'Pick at least one day'); });
  test('commute does not block a workout', () => eq(suggest({ rides: [ramp], rider, today: TODAY }).type, 'workout'));
  test('hard commute does not block either', () => eq(suggest({ rides: [ramp], rider: { ...rider, recurring: [{ ...commute, intensity: 'hard' }] }, today: TODAY }).type, 'workout'));
  test('long regular ride is the training of the day', () => {
    const s = suggest({ rides: [ramp], rider: { ...rider, recurring: [{ ...commute, name: 'Club ride', minutes: 120, days: [2] }] }, today: TODAY });
    eq(s.type, 'done'); eq(s.title, 'Club ride');
  });
  test('26 weeks with a commute still contain training', () => {
    const plan = outlook({ rides: [], rider, today: TODAY }, 181);
    const n = plan.filter(d => d.type === 'workout').length;
    if (n < 30) throw new Error(`only ${n} workouts`);
  });
});
