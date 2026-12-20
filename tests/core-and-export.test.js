import { describe, test, eq, near } from './harness.js';
import { encodeFit, fitCrc } from '../js/export/fit.js';
import { parseIndoorBikeData } from '../js/devices/ftms.js';
import { normalizedPower, computeStats } from '../js/ride/stats.js';
import { parseWorkout, formatDuration } from '../js/workout/parser.js';
import { importWorkoutFile } from '../js/workout/importers.js';
import { estimateRide } from '../js/analysis/vo2max.js';
import { powerAtLthr, hrFtpSeries } from '../js/analysis/ftp.js';

describe('fit export', () => {
  const start = 1700000000;
  const ride = {
    id: String(start),
    startTime: start,
    ftp: 250,
    stats: { time: 2, avgPower: 200, maxPower: 210, np: 200, if: 0.8, tss: 0.04, avgHr: 140, maxHr: 140, avgCadence: 90, distance: 18 },
    laps: [{ start: 0, end: 2, label: 'Lap 1', stats: { time: 2, avgPower: 200, maxPower: 210, avgHr: 140, maxHr: 140, avgCadence: 90 } }],
    events: [{ t: start, type: 'start' }, { t: start + 1, type: 'stop' }],
    samples: { t: [start, start + 1], p: [190, 210], c: [88, 92], h: [0, 140], v: [32.4, 32.4], tg: [200, 200] },
  };

  test('writes valid FIT header, CRCs, and non-zero uint32z serial_number', () => {
    const bytes = encodeFit(ride);
    // Header magic ".FIT"
    eq(String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]), '.FIT');
    // Header CRC at bytes 12..13
    const hcrc = bytes[12] | (bytes[13] << 8);
    eq(fitCrc(bytes.slice(0, 12)), hcrc);
    // Trailing file CRC
    const fcrc = bytes[bytes.length - 2] | (bytes[bytes.length - 1] << 8);
    eq(fitCrc(bytes.slice(0, bytes.length - 2)), fcrc);
    // file_id definition is 6 + 5*3 = 21 bytes at offset 14..34; data record starts at 35:
    // [local(1), type(1), mfr(2), prod(2), serial(4), time_created(4)] -> serial at offset 35 + 6 = 41
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const serial = dv.getUint32(41, true);
    eq(serial, (start % 0xfffffffe) + 1);
  });

  test('encodes 0 bpm HR as FIT invalid (255) and skips duplicate stop_all event', () => {
    const bytes = encodeFit(ride);
    // Count event data records (local id = 1, preceded by definition 0x41)
    // Simpler check: verify 0 bpm record HR isn't 0 by checking record data bytes.
    // Find record definition (0x42, 0x00, 0x00, 0x14, 0x00, 0x06)
    let recDef = -1;
    for (let i = 14; i < bytes.length - 6; i++) {
      if (bytes[i] === 0x42 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 20 && bytes[i + 4] === 0 && bytes[i + 5] === 6) {
        recDef = i;
        break;
      }
    }
    eq(recDef > 0, true);
    // First record starts right after definition (6 + 6*3 = 24 bytes): [local(1), ts(4), p(2), hr(1), cad(1), dist(4), spd(2)]
    const rec0 = recDef + 24;
    eq(bytes[rec0], 2);
    eq(bytes[rec0 + 1 + 4 + 2], 0xff); // 0 bpm -> FIT uint8 invalid (255)
    // Second record immediately after (if no event interleaved between t0 and t1) or after stop event:
    // Last event was 'stop' at start+1, so there should be only 2 event records total (start + stop), not 3.
    let eventDataCount = 0;
    let evDef = -1;
    for (let i = 14; i < bytes.length - 6; i++) {
      if (bytes[i] === 0x41 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 21 && bytes[i + 4] === 0 && bytes[i + 5] === 3) {
        evDef = i;
        break;
      }
    }
    eq(evDef > 0, true);
    // Walk from evDef + 15 (6 + 3*3) to recDef: should have 1 event (start); after rec0 (15 bytes), 1 event (stop), then rec1 (15 bytes), then lap def (0x43)
    const afterRec0 = rec0 + 15;
    eq(bytes[afterRec0], 1); // stop event before rec1
    const rec1 = afterRec0 + 7; // event record is 1 + 4 + 1 + 1 = 7 bytes
    eq(bytes[rec1], 2);
    eq(bytes[rec1 + 1 + 4 + 2], 140);
    // Right after rec1 should be lap definition (0x43), NOT another event record (1)
    eq(bytes[rec1 + 15], 0x43);
    eventDataCount = 2;
    eq(eventDataCount, 2);
  });
});

describe('ftms parser', () => {
  test('parses speed, cadence, power, HR and clamps negative power to 0', () => {
    // flags: bit0=0 (speed present), bit2=1 (cadence), bit6=1 (power), bit9=1 (hr) -> 0x0244
    const buf = new ArrayBuffer(9);
    const dv = new DataView(buf);
    dv.setUint16(0, 0x0244, true);
    dv.setUint16(2, 3050, true); // 30.50 km/h
    dv.setUint16(4, 180, true);  // 90 rpm
    dv.setInt16(6, -15, true);   // negative glitch -> 0 W
    dv.setUint8(8, 152);         // 152 bpm
    const d = parseIndoorBikeData(dv);
    near(d.speed, 30.5, 'speed');
    eq(d.cadence, 90);
    eq(d.power, 0);
    eq(d.hr, 152);
  });
});

describe('ride stats', () => {
  test('normalizedPower returns null when all power samples are null', () => {
    eq(normalizedPower([null, null, null]), null);
    eq(normalizedPower(new Array(60).fill(null)), null);
  });

  test('computeStats handles HR-only rides cleanly', () => {
    const s = { t: [1, 2, 3], p: [null, null, null], h: [130, 132, 134], c: [null, null, null], v: [null, null, null] };
    const st = computeStats(s, 250);
    eq(st.avgPower, null);
    eq(st.np, null);
    eq(st.tss, null);
    eq(st.avgHr, 132);
  });
});

describe('workout parser & importers', () => {
  test('formatDuration rounds before decomposing', () => {
    eq(formatDuration(59.6), '1m');
    eq(formatDuration(119.8), '2m');
    eq(formatDuration(3599.7), '1h');
  });

  test('parseWorkout handles repeats and reports errors', () => {
    const res = parseWorkout('2x [\n  5m 90% @95rpm "Work"\n  2m free\n]');
    eq(res.errors.length, 0);
    eq(res.steps.length, 1);
    eq(res.steps[0].count, 2);
    eq(res.steps[0].steps[0].cad, 95);
    eq(res.steps[0].steps[1].unit, 'free');
  });

  test('ZWO Cooldown ramps downward regardless of attribute order', () => {
    const zwo = `<workout_file><name>Cool</name><workout><Cooldown Duration="300" PowerLow="0.40" PowerHigh="0.65"/></workout></workout_file>`;
    const w = importWorkoutFile('cool.zwo', zwo);
    eq(w.source.includes('65-40%'), true);
  });

  test('ZWO rejects missing power attributes instead of emitting NaN', () => {
    const zwo = `<workout_file><name>Bad</name><workout><SteadyState Duration="300"/></workout></workout_file>`;
    let threw = false;
    try { importWorkoutFile('bad.zwo', zwo); } catch { threw = true; }
    eq(threw, true);
  });
});

describe('analysis safety guards', () => {
  test('estimateRide handles invalid HR/weight without NaN', () => {
    const samples = { t: [0, 1], p: [200, 200], h: [140, 140] };
    const r1 = estimateRide(samples, { weight: 70, hrMax: 60, hrRest: 70 });
    eq(r1.est, null);
    const r2 = estimateRide(samples, { weight: 0, hrMax: 190, hrRest: 55 });
    eq(r2.est, null);
  });

  test('powerAtLthr and hrFtpSeries handle invalid HR/weight safely', () => {
    eq(powerAtLthr(55, { weight: 70, hrMax: 60, hrRest: 70, lthr: 160 }), null);
    eq(powerAtLthr(55, { weight: 0, hrMax: 190, hrRest: 55, lthr: 160 }), null);
    eq(hrFtpSeries([{ rideId: '1', time: 1, est: 55, se: 1, trend: 55, trendVar: 1 }], { weight: 70, hrMax: 60, hrRest: 70, lthr: 160 }).length, 0);
  });
});
