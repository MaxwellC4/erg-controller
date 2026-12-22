// Coach: suggests what to do today (workout, easy ride, rest or test) from the ride history.
// Pure rules, unit-tested; no data leaves the browser.
//
// - Hard days (sweet spot, threshold, VO2max, tests) never follow each other, and there are at
//   most `hardPerWeek` of them in any 7 days. Sweet spot alternates with threshold / VO2max.
// - Each category is a ladder: complete a workout to move up, miss it twice to move down.
// - After 3 loaded weeks comes a recovery week; FTP is retested about every 6 weeks.
// - Fatigue (TSB, ramp rate), how you feel, illness and long breaks override the plan.
import { localDay, dayNum, dayStr, weekStart, berlinToUnix } from './dates.js';
import { loadSeries } from './load.js';
import { recurringRides } from './recurring.js';
import { getWorkout } from '../workout/library.js';
import { expand, plannedMetrics, toWatts } from '../workout/model.js';

export const LADDERS = {
  ss: ['b-ss-3x12', 'b-ss-3x15', 'b-ss-2x25'],
  thr: ['b-thr-3x10', 'b-ou-3x9', 'b-thr-2x20'],
  vo2: ['b-40-20', 'b-30-15', 'b-vo2-5x4'],
};
const NAMES = { ss: 'sweet spot', thr: 'threshold', vo2: 'VO2max' };
// Labels of the segments that make up the actual work of a workout.
const WORK = new Set(['Sweet spot', 'Threshold', 'VO2', 'On', 'Under', 'Over']);
const TESTS = { 'b-lthr': { label: 'LTHR test', min: 1500 }, 'b-ramp': { label: 'Ramp – go until failure', min: 300 } };

const TRAINING_TSS = 30;   // smaller rides (commutes) don't count as a training day, unless they were a workout
const REGULAR_TSS = 50;    // regular rides (commutes) only count as a training day from here on
const BREAK_DAYS = 10;     // this long without riding: restart easy
const TEST_EVERY = 42;     // days between tests
const TEST_EVERY_RECOVERY = 28; // a recovery week is a good time to test, so test a bit earlier
const LOADED_WEEKS = 3;    // then a recovery week
const MIN_HISTORY = 28;    // days of history before TSB / ramp rate mean anything
const TIRED_TSB = -30, MAX_RAMP = 8;

const builtin = id => getWorkout({ state: { workouts: [] } }, id);
const categoryOf = id => Object.keys(LADDERS).find(k => LADDERS[k].includes(id)) ?? null;

// Share of the planned work done at (nearly) the target power, 0..1.
export function completion(ride) {
  const w = builtin(ride.workoutId);
  if (!w || !ride.laps?.length) return 0;
  const work = expand(w.steps).filter(s => WORK.has(s.label));
  const planned = work.reduce((a, s) => a + s.dur, 0);
  const target = new Map(work.map(s => [s.label, toWatts(s, s.from, ride.ftp)]));
  const done = ride.laps
    .filter(l => target.has(l.label) && (l.stats?.avgPower ?? 0) >= target.get(l.label) * 0.93)
    .reduce((a, l) => a + (l.end - l.start), 0);
  return planned ? Math.min(1, done / planned) : 0;
}

const isTraining = x => x.ride.recurring ? x.tss >= REGULAR_TSS : x.hard || x.tss >= TRAINING_TSS || (!!x.ride.workoutId && x.ride.workoutId !== 'b-recovery-30' && x.time >= 1800);

function classify(ride) {
  const day = dayNum(localDay(ride.startTime));
  const tss = ride.stats?.tss ?? 0, time = ride.stats?.time ?? 0;
  const IF = ride.stats?.if ?? (time ? Math.sqrt(tss / (time / 36)) : 0); // manual rides have no IF
  const test = TESTS[ride.workoutId];
  const base = { ride, day, tss, time, cat: null, test: null, hard: false };
  if (test) {
    const ok = ride.simulated || (ride.laps ?? []).some(l => l.label === test.label && l.end - l.start >= test.min);
    return { ...base, test: ok ? ride.workoutId : null, hard: ok };
  }
  const cat = categoryOf(ride.workoutId);
  if (cat) {
    const done = ride.simulated ? 1 : completion(ride);
    // A session stopped early in the warm-up is neither a hard day nor a failed attempt.
    if (done > 0.2 || tss >= TRAINING_TSS) return { ...base, cat, done, hard: true };
    return base;
  }
  if (ride.recurring && tss < REGULAR_TSS) return base; // a brisk commute doesn't use up a hard session
  return { ...base, hard: (IF >= 0.78 && tss >= 40) || tss >= 130 };
}

// Next workout of a ladder, from the last attempts in that category.
export function nextOnLadder(cat, history, { today, ftp }) {
  const ladder = LADDERS[cat];
  const tries = history.filter(x => x.cat === cat);
  const last = tries.at(-1);
  if (!last) return { id: ladder[0], why: `First ${NAMES[cat]} session, so start with the shortest one.` };
  const i = ladder.indexOf(last.ride.workoutId);
  const name = builtin(ladder[i]).name;
  if (today - last.day > 28) return { id: ladder[Math.max(0, i - 1)], why: `Your last ${NAMES[cat]} session was over 4 weeks ago, so ease back in.` };
  if (last.ride.ftp && ftp > last.ride.ftp * 1.02) return { id: ladder[Math.max(0, i - 1)], why: `Your FTP went up since the last ${NAMES[cat]} session, so the same percentages are harder now.` };
  if (last.done >= 0.9) {
    return i < ladder.length - 1
      ? { id: ladder[i + 1], why: `You completed ${name}, so this is the next step.` }
      : { id: ladder[i], why: `You completed ${name}, the top ${NAMES[cat]} session. Repeat it until your next FTP test.` };
  }
  const prev = tries.at(-2);
  if (i > 0 && prev?.ride.workoutId === ladder[i] && prev.done < 0.9) return { id: ladder[i - 1], why: `${name} wasn't completed twice in a row, so take one step back.` };
  return { id: ladder[i], why: `You did ${Math.round(last.done * 100)} % of the work in ${name} at target power. Try it again.` };
}

// Weeks in a row before this one with at least two hard training sessions (tests don't count).
function loadedWeeks(history, thisWeek) {
  let n = 0;
  for (let w = thisWeek - 7; ; w -= 7, n++) {
    const hard = new Set(history.filter(x => x.hard && !x.test && x.day >= w && x.day < w + 7).map(x => x.day));
    if (hard.size < 2) return n;
  }
}

// rides: saved ride summaries (any order). feel: { day, feel: 'ok'|'tired'|'sick', lastSick } or null.
// Returns { type: 'workout'|'test'|'easy'|'rest'|'done', id: workout id or null, title, reasons: [] }.
export function suggest({ rides, rider, today, daysPerWeek = 4, hardPerWeek = 2, feel = null, ftpNotice = null }) {
  const n = dayNum(today);
  const history = [...rides, ...recurringRides(rider, rides, today)].filter(r => r.riderId === rider.id && dayNum(localDay(r.startTime)) <= n)
    .sort((a, b) => a.startTime - b.startTime).map(classify);
  const out = (type, id, ...reasons) => ({
    type, id, title: id ? builtin(id).name : type === 'done' ? 'Done for today' : 'Rest day', reasons: reasons.filter(Boolean),
  });
  const rest = (...r) => out('rest', null, ...r);
  const easy = (id, ...r) => out('easy', id, ...r);

  const todays = history.filter(x => x.day === n);
  const past = history.filter(x => x.day < n);
  const training = new Set(past.filter(isTraining).map(x => x.day)); // training days
  const feelToday = feel?.day === today ? feel.feel : 'ok';

  // ---- how you feel comes first ----
  if (feelToday === 'sick') return rest('You said you are sick. Training now won\'t make you fitter; wait until you feel normal again.', 'See a doctor before training if you have a fever, chest pain or trouble breathing.');
  // A recovery spin also finishes the day.
  const regular = todays.find(x => x.ride.recurring && isTraining(x));
  if (regular) return { ...out('done', null, 'This regular ride is your training for today.'), title: regular.ride.name };
  if (todays.some(x => isTraining(x) || (x.ride.workoutId && x.time >= 1200))) return out('done', null, 'You already trained today. Eat, drink and sleep well.');
  const sinceSick = feel?.lastSick ? n - dayNum(feel.lastSick) : Infinity;
  if (sinceSick >= 1 && sinceSick <= 2) return easy('b-recovery-30', 'You were sick a day or two ago, so start with a short easy spin.', 'Stop if anything feels off.');
  const yesterdayHard = past.some(x => x.day === n - 1 && x.hard);
  if (feelToday === 'tired') {
    return yesterdayHard ? rest('You feel tired after a hard day, so take the day off.')
      : easy('b-recovery-30', 'You feel tired, so keep it to an easy spin or take the day off. The hard session can wait.');
  }

  // ---- fatigue and rest ----
  const sinceRide = past.length ? n - past.at(-1).day : 0;
  const week = [...training].filter(d => d > n - 7).length; // last 6 days, today excluded
  if (past.length && n - past[0].day >= MIN_HISTORY) {
    const s = loadSeries(past.map(x => ({ startTime: x.ride.startTime, tss: x.tss })), { until: today, initialCtl: rider.initialCtl ?? 0, initialAtl: rider.initialAtl ?? 0 });
    const now = s.at(-1);
    if (now?.tsb < TIRED_TSB) return rest(`Your form is ${Math.round(now.tsb)}, which means a lot of fatigue. Recover first.`);
    if (s.at(-2)?.ramp > MAX_RAMP) return rest(`Your fitness rose by ${s.at(-2).ramp.toFixed(1)} in 7 days. That is a steep increase, so take a rest day.`);
  }
  if (week >= daysPerWeek) return rest(`You trained on ${week} of the last 6 days and your goal is ${daysPerWeek} per week.`);
  if (sinceRide > BREAK_DAYS) return easy('b-z2-60', `Your last ride was ${sinceRide} days ago. Start again with an easy ride.`);

  // ---- easy day ----
  const weekend = [0, 6].includes(new Date(n * 86400000).getUTCDay());
  const easyRide = why => {
    const lastSprint = past.filter(x => x.ride.workoutId === 'b-sprints').at(-1);
    if (!yesterdayHard && past.length && !(lastSprint && n - lastSprint.day < 14)) return easy('b-sprints', why, 'Six short sprints keep your top-end power without much fatigue.');
    return easy(weekend ? 'b-z2-90' : 'b-z2-60', why, weekend ? 'It is the weekend, so take the longer one if you have time.' : null);
  };
  // With few training days, spread them out: a day off between hard sessions.
  if (yesterdayHard && daysPerWeek <= 4) return rest('Yesterday was hard. A day off lets it sink in.', 'An easy ride is fine too if you want to move.');
  if (yesterdayHard) return easy(weekend ? 'b-z2-90' : 'b-z2-60', 'Yesterday was hard, so today is easy.', 'Taking the day off is fine too.');

  // ---- tests ----
  const recoveryWeek = hardPerWeek >= 2 && loadedWeeks(past, weekStart(n)) >= LOADED_WEEKS;
  const lastTest = past.filter(x => x.test).at(-1);
  const testAge = lastTest ? n - lastTest.day : Infinity;
  const hardInWeek = new Set(past.filter(x => x.hard && x.day > n - 7).map(x => x.day)).size;
  const readyToTest = recoveryWeek ? n - weekStart(n) >= 3 : hardInWeek < hardPerWeek;
  const lthrRecent = past.some(x => x.test === 'b-lthr' && n - x.day <= 14);
  const openResult = !rider.lthr && lthrRecent ? 'Your LTHR test result isn\'t saved yet. Open the ride in History to save it.' : null;
  if (readyToTest) {
    if (!rider.lthr && !lthrRecent) return out('test', 'b-lthr', 'No LTHR is set yet. It gives you heart-rate zones and a better FTP estimate.', 'Only do it if your legs feel fresh. Otherwise tap "Tired".');
    if (ftpNotice && testAge > 14) return out('test', 'b-ramp', `Your recent rides suggest your FTP is now about ${Math.round(ftpNotice.estimate)} W instead of ${rider.ftp} W. Check it with a test.`, openResult);
    if (testAge >= (recoveryWeek ? TEST_EVERY_RECOVERY : TEST_EVERY)) {
      return out('test', 'b-ramp', lastTest ? `Your last test was ${testAge} days ago.` : 'No test in this app yet, so check that your FTP is right.', recoveryWeek ? 'You are rested from the recovery week, a good time to test.' : null, openResult);
    }
  }
  if (recoveryWeek) return easy('b-z2-60', `Recovery week: you trained hard for ${LOADED_WEEKS} weeks, so this week stays easy.`, openResult);

  // ---- hard day, or easy when the week's hard sessions are used up ----
  if (hardInWeek >= hardPerWeek) return easyRide(`You did ${hardInWeek} hard session${hardInWeek === 1 ? '' : 's'} in the last 6 days. That is enough, so ride easy.`);
  const lastHard = past.filter(x => x.cat).at(-1);
  const lastIntense = past.filter(x => x.cat === 'thr' || x.cat === 'vo2').at(-1);
  const cat = lastHard?.cat !== 'ss' ? 'ss' : lastIntense?.cat === 'thr' ? 'vo2' : 'thr';
  const pick = nextOnLadder(cat, past, { today: n, ftp: rider.ftp });
  return out('workout', pick.id, pick.why, lastHard ? (cat === 'ss' ? 'Sweet spot is the core of your plan.' : `Your last hard session was sweet spot, so today is ${NAMES[cat]}.`) : null, openResult);
}

// Preview of the following days, assuming every suggestion is ridden as planned.
export function outlook(opts, days = 6) {
  let { rides, rider, feel } = opts;
  let ftpNotice = opts.ftpNotice;
  const n = dayNum(opts.today);
  const plan = [];
  for (let k = 0; k <= days; k++) {
    const day = dayStr(n + k);
    const s = suggest({ ...opts, rides, rider, feel, ftpNotice, today: day });
    plan.push({ day, ...s });
    if (!s.id) continue;
    const w = plannedMetrics(expand(builtin(s.id).steps), rider.ftp);
    // The ramp test is planned to 170 % FTP but ends at failure.
    const tss = s.id === 'b-ramp' ? 40 : w.tss;
    rides = [...rides, { riderId: rider.id, workoutId: s.id, startTime: berlinToUnix(day, '18:00'), ftp: rider.ftp, laps: [], stats: { tss, time: w.duration, if: w.if }, simulated: true }];
    if (s.id === 'b-lthr') rider = { ...rider, lthr: rider.lthr || 170 };
    if (s.type === 'test') ftpNotice = null;
  }
  return plan;
}
