import { describe, test, eq } from './harness.js';
import { migrate } from '../js/core/store.js';
import { normalizeRide } from '../js/core/db.js';

describe('migration', () => {
  const v1 = {
    schema: 1,
    riders: [{ id: 'a', name: 'Max', ftp: 240, maxHr: 190, weight: 75 }],
    activeRiderId: 'a',
    workouts: [{ id: 'w', name: 'Mine', source: '10m 60%' }],
    settings: { beeps: false },
  };
  const s = migrate(v1);
  test('schema bumped', () => eq(s.schema, 2));
  test('rider keeps existing values', () => { eq(s.riders[0].ftp, 240); eq(s.riders[0].name, 'Max'); });
  test('rider gains load fields', () => { eq(s.riders[0].lthr, null); eq(s.riders[0].initialCtl, 0); eq(s.riders[0].initialAtl, 0); eq(s.riders[0].weeklyTssTarget, null); });
  test('workouts and settings kept', () => { eq(s.workouts.length, 1); eq(s.settings.beeps, false); eq(s.settings.autoStart, true); });
  test('v2 values not overwritten', () => eq(migrate({ ...v1, schema: 2, riders: [{ ...v1.riders[0], lthr: 170 }] }).riders[0].lthr, 170));
  test('old ride gets defaults', () => { const r = normalizeRide({ id: '1', stats: {} }); eq(r.source, 'recorded'); eq(r.tssSource, 'power'); });
  test('manual ride keeps its source', () => eq(normalizeRide({ id: '2', source: 'manual', tssSource: 'hr-estimate' }).tssSource, 'hr-estimate'));
});
