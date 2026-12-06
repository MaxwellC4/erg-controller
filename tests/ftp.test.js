import { describe, test, eq, near } from './harness.js';
import {
  rampTestResult, powerAtLthr, wattsPerVo2, hrFtpSeries, bestEfforts, isHard, cpFit, eftpAt, ftpNotice, RAMP_TEST_LABEL,
} from '../js/analysis/ftp.js';

const PARAMS = { weight: 73, hrRest: 55, hrMax: 195, lthr: 172 };

describe('ramp test', () => {
  // 5 min warm-up at 120 W, then a ramp 125 W + 300 W/30 min that fails after 20 min.
  const ramp = Array.from({ length: 1200 }, (_, i) => 125 + (i * 300) / 1800);
  const p = [...new Array(300).fill(120), ...ramp, ...new Array(300).fill(100)];
  const laps = [{ start: 0, end: 300, label: 'Warm-up' }, { start: 300, end: 1500, label: RAMP_TEST_LABEL }, { start: 1500, end: 1800, label: 'Cool-down' }];
  const r = rampTestResult({ p }, laps, { ftp: 250 });
  test('best 1-minute power', () => near(r.best1min, 319.917, '', 0.01));
  test('FTP = 75 % of best minute', () => eq(r.ftp, 240));
  test('change vs. ride FTP', () => near(r.change, -0.04, '', 1e-9));
  test('failed before the end', () => eq(r.reachedEnd, false));
  test('full ramp → reachedEnd', () => {
    const full = rampTestResult({ p: new Array(1900).fill(300) }, [{ start: 0, end: 1800, label: RAMP_TEST_LABEL }], {});
    eq(full.reachedEnd, true);
  });
  test('too short → reason', () => eq(typeof rampTestResult({ p }, [{ start: 0, end: 200, label: RAMP_TEST_LABEL }]).reason, 'string'));
  test('not a ramp ride → null', () => eq(rampTestResult({ p }, [{ start: 0, end: 300, label: 'x' }]), null));
});

describe('HR-based FTP', () => {
  test('power at LTHR for VO2max 52', () => near(powerAtLthr(52, PARAMS), 250.310, '', 0.001));
  test('watts per ml/kg/min', () => near(wattsPerVo2(PARAMS), 5.6488, '', 0.0001));
  test('series maps estimate, se and trend', () => {
    const s = hrFtpSeries([{ rideId: 'a', time: 1, est: 52, se: 1, trend: 52, trendVar: 4 }, { rideId: 'b', time: 2, est: null, trend: 52, trendVar: 4 }], PARAMS);
    near(s[0].ftp, 250.310, '', 0.001); near(s[0].se, 5.6488, '', 0.0001); near(s[0].trendSd, 11.2976, '', 0.0001);
    eq(s[1].ftp, null); near(s[1].trend, 250.310, '', 0.001);
  });
  test('no LTHR → no series', () => eq(hrFtpSeries([{ est: 52 }], { ...PARAMS, lthr: null }).length, 0));
});

describe('best efforts / eFTP', () => {
  // 10 min at 150 W, 5 min at 300 W (HR 175 at the end), then 20 min at 150 W.
  const p = [...new Array(600).fill(150), ...new Array(300).fill(300), ...new Array(1200).fill(150)];
  const h = [...new Array(600).fill(130), ...new Array(300).fill(175), ...new Array(1200).fill(135)];
  const e = bestEfforts({ p, h });
  const e5 = e.find(x => x.dur === 300);
  test('5-min best power', () => near(e5.power, 300, '', 1e-9));
  test('HR at end of effort', () => near(e5.hrEnd, 175, '', 1e-9));
  test('20-min window over intervals is not an effort', () => eq(e.some(x => x.dur === 1200), false));
  test('ramp test rides give no efforts', () => eq(bestEfforts({ p, h }, [{ start: 0, end: 600, label: RAMP_TEST_LABEL }]).length, 0));
  test('hard by LTHR', () => { eq(isHard(e5, PARAMS), true); eq(isHard({ hrEnd: 160 }, PARAMS), false); });
  test('hard by max HR without LTHR', () => { eq(isHard({ hrEnd: 176 }, { hrMax: 195 }), true); eq(isHard({ hrEnd: 170 }, { hrMax: 195 }), false); });
  test('CP fit recovers CP and W\'', () => {
    const pts = [180, 300, 720, 1200].map(dur => ({ dur, power: 250 + 20000 / dur }));
    const f = cpFit(pts); near(f.cp, 250, '', 1e-6); near(f.wPrime, 20000, '', 1e-3);
  });
  test('CP fit needs a duration spread', () => eq(cpFit([{ dur: 180, power: 300 }, { dur: 300, power: 290 }]), null));
  const day = 86400, T = 100 * day;
  const hard = (dur, power) => ({ dur, power, hrEnd: 175 });
  test('eFTP = 95 % of CP', () => {
    const rides = [{ time: T - 10 * day, efforts: [hard(180, 250 + 20000 / 180), hard(720, 250 + 20000 / 720)] }];
    near(eftpAt(rides, T, PARAMS).eftp, 237.5, '', 1e-6);
  });
  test('efforts older than 42 days are ignored', () => {
    const rides = [{ time: T - 50 * day, efforts: [hard(180, 360), hard(720, 280)] }];
    eq(eftpAt(rides, T, PARAMS), null);
  });
  test('easy efforts are ignored, 20-min fallback', () => {
    const rides = [{ time: T, efforts: [{ dur: 300, power: 400, hrEnd: 140 }, hard(1200, 260)] }];
    const r = eftpAt(rides, T, { ...PARAMS, ftp: 250 });
    near(r.eftp, 247, '', 1e-9); eq(r.method, '95 % of 20-min power');
  });
});

describe('FTP notice', () => {
  const s = trends => trends.map((trend, i) => ({ rideId: String(i), ftp: trend, trend }));
  test('HR trend up 3 rides in a row', () => {
    const n = ftpNotice({ ftp: 250, hrSeries: s([255, 259, 260, 262]) });
    eq(n.dir, 'up'); eq(n.estimate, 262); near(n.change, 0.048, '', 1e-9);
  });
  test('only 2 rides above → no notice', () => eq(ftpNotice({ ftp: 250, hrSeries: s([255, 258, 260]) }), null));
  test('HR trend down', () => eq(ftpNotice({ ftp: 250, hrSeries: s([240, 240, 241]) }).dir, 'down'));
  test('eFTP alone can signal up', () => {
    const n = ftpNotice({ ftp: 250, hrSeries: [], eftp: { eftp: 265 } }); eq(n.dir, 'up'); eq(n.estimate, 265);
  });
  test('both up → average', () => near(ftpNotice({ ftp: 250, hrSeries: s([260, 260, 260]), eftp: { eftp: 270 } }).estimate, 265, '', 1e-9));
  test('conflicting signals → none', () => eq(ftpNotice({ ftp: 250, hrSeries: s([240, 240, 240]), eftp: { eftp: 270 } }), null));
  test('eFTP below FTP says nothing', () => eq(ftpNotice({ ftp: 250, hrSeries: [], eftp: { eftp: 230 } }), null));
});
