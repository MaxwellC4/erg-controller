import { describe, test, eq } from './harness.js';
import { makeBackup, parseBackup } from '../js/core/backup.js';

describe('backup', () => {
  const part = { app: 'erg-controller', schema: 2, riders: [{ id: 'a' }], workouts: [], settings: {} };
  const ride = { id: '100', startTime: 100, stats: { tss: 50 }, samples: { t: [100], p: [200] } };
  test('round trip keeps rides and samples', () => {
    const back = parseBackup(JSON.parse(JSON.stringify(makeBackup(part, [ride]))));
    eq(back.rides.length, 1); eq(back.rides[0].samples.p[0], 200); eq(back.settings.riders[0].id, 'a');
    eq(back.settings.rides, undefined);
  });
  test('old settings-only backup still imports', () => eq(parseBackup(part).rides.length, 0));
  test('rejects foreign files', () => { let m = ''; try { parseBackup({ foo: 1 }); } catch (e) { m = e.message; } eq(m.includes('Not an ERG'), true); });
  test('rejects damaged rides before writing', () => { let m = ''; try { parseBackup({ ...part, rides: [{ id: 5 }] }); } catch (e) { m = e.message; } eq(m.includes('ride #1'), true); });
});
