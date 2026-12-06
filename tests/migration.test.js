import { describe, test, eq } from './harness.js';
import { migrate } from '../js/core/store.js';
import { normalizeRide } from '../js/core/db.js';
import { buildManualActivity, parseDurationInput } from '../js/analysis/manual.js';

describe('manual activities', () => {
  const rider = { id: 'a', name: 'Max', ftp: 240, lthr: 170 };
  test('duration input', () => { eq(parseDurationInput('1:30'), 5400); eq(parseDurationInput('45'), 2700); eq(parseDurationInput('x'), null); });
  test('TSS given → manual', () => {
    const a = buildManualActivity({ name: 'Commute', day: '2026-01-05', time: '08:00', duration: 1800, tss: 25, rider });
    eq(a.tssSource, 'manual'); eq(a.stats.tss, 25); eq(a.startTime, 1767596400); eq(a.source, 'manual');
  });
  test('only HR → hrTSS estimate', () => {
    const a = buildManualActivity({ day: '2026-01-05', duration: 3600, avgHr: 150, rider });
    eq(a.tssSource, 'hr-estimate'); eq(a.stats.tss, 77.9); // 1 h × (150/170)² × 100 = 77.85
  });
  test('HR without LTHR is rejected', () => {
    let msg = '';
    try { buildManualActivity({ day: '2026-01-05', duration: 3600, avgHr: 150, rider: { ...rider, lthr: null } }); } catch (e) { msg = e.message; }
    eq(msg.includes('LTHR'), true);
  });
  test('neither TSS nor HR is rejected', () => {
    let msg = ''; try { buildManualActivity({ day: '2026-01-05', duration: 3600, rider }); } catch (e) { msg = e.message; }
    eq(msg.includes('TSS'), true);
  });
});

describe('migration', () => {
  const v1 = {
    schema: 1,
    riders: [{ id: 'a', name: 'Max', ftp: 240, maxHr: 190, weight: 75 }],
    activeRiderId: 'a',
    workouts: [{ id: 'w', name: 'Mine', source: '10m 60%' }],
    settings: { beeps: false },
  };
  const s = migrate(v1);
  test('schema bumped', () => eq(s.schema, 3));
  test('resting HR added, weight/max HR kept', () => { eq(s.riders[0].hrRest, 55); eq(s.riders[0].weight, 75); eq(s.riders[0].maxHr, 190); });
  test('missing weight/max HR get VO2max defaults', () => { const m = migrate({ ...v1, riders: [{ id: 'b', name: 'X', ftp: 200 }] }); eq(m.riders[0].weight, 73); eq(m.riders[0].maxHr, 195); eq(m.riders[0].hrRest, 55); });
  test('rider keeps existing values', () => { eq(s.riders[0].ftp, 240); eq(s.riders[0].name, 'Max'); });
  test('rider gains load fields', () => { eq(s.riders[0].lthr, null); eq(s.riders[0].initialCtl, 0); eq(s.riders[0].initialAtl, 0); eq(s.riders[0].weeklyTssTarget, null); });
  test('workouts and settings kept', () => { eq(s.workouts.length, 1); eq(s.settings.beeps, false); eq(s.settings.autoStart, true); });
  test('v2 values not overwritten', () => eq(migrate({ ...v1, schema: 2, riders: [{ ...v1.riders[0], lthr: 170 }] }).riders[0].lthr, 170));
  test('old ride gets defaults', () => { const r = normalizeRide({ id: '1', stats: {} }); eq(r.source, 'recorded'); eq(r.tssSource, 'power'); });
  test('manual ride keeps its source', () => eq(normalizeRide({ id: '2', source: 'manual', tssSource: 'hr-estimate' }).tssSource, 'hr-estimate'));
});
