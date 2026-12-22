// Coach section on the Progress page: today's suggestion, how you feel, the days ahead, options.
import { h } from './dom.js';
import { outlook } from '../analysis/coach.js';
import { getFtpStatus } from '../analysis/ftpservice.js';
import { today as berlinToday } from '../analysis/dates.js';
import { getWorkout } from '../workout/library.js';
import { expand, plannedMetrics } from '../workout/model.js';
import { profileSvg } from './chart.js';
import { fmtDuration, fmtNum } from '../core/format.js';
import { startTest } from './ftp.js';

const FEELS = [['ok', 'Good'], ['tired', 'Tired'], ['sick', 'Sick']];
const TYPE = { workout: 'Hard session', test: 'Test', easy: 'Easy ride', rest: 'Rest', done: 'Done' };
const dayName = day => new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

export function coachSection(app, rider, rides) {
  const { store } = app;
  const host = h('div', {});
  let ftpNotice = null;

  function render() {
    const cfg = store.settings;
    if (!cfg.coach) {
      host.replaceChildren(h('div', { class: 'card coach-off' },
        h('span', {}, 'Coach', h('span', { class: 'muted small' }, ' – suggests your next workout, rest day or test')),
        h('button', { class: 'btn small', onclick: () => { store.update(s => { s.settings.coach = true; }); render(); loadNotice(); } }, 'Turn on')));
      return;
    }
    const today = berlinToday();
    const feel = store.state.coachFeel?.[rider.id] ?? null;
    const [now, ...next] = outlook({ rides, rider, today, feel, ftpNotice, daysPerWeek: cfg.coachDays, hardPerWeek: cfg.coachHard });
    const current = feel?.day === today ? feel.feel : 'ok';

    const setFeel = f => {
      store.update(s => {
        const old = s.coachFeel?.[rider.id] ?? {};
        // Undoing "Sick" on the same day restores the earlier sick day, if any.
        const prevSick = old.day === today ? old.prevSick ?? null : old.lastSick ?? null;
        s.coachFeel = { ...s.coachFeel, [rider.id]: { day: today, feel: f, prevSick, lastSick: f === 'sick' ? today : prevSick } };
      });
      render();
    };
    const option = (key, label, values) => h('label', { class: 'field inline' }, h('span', {}, label),
      h('select', { onchange: e => { store.update(s => { s.settings[key] = +e.target.value; }); render(); } },
        values.map(v => h('option', { value: v, selected: v === cfg[key] }, v))));

    let workout = null;
    if (now.id) {
      const segs = expand(getWorkout(store, now.id).steps);
      const pm = plannedMetrics(segs, rider.ftp);
      workout = [profileSvg(segs, rider.ftp),
        h('p', { class: 'muted small' }, now.id === 'b-ramp' ? 'About 20–25 min, until you can\'t hold the target' : `${fmtDuration(pm.duration)} · TSS ${fmtNum(pm.tss)}`),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => startTest(app, now.id) }, 'Open workout'))];
    }

    host.replaceChildren(h('div', { class: `card coach coach-${now.type}` },
      h('div', { class: 'card-head' },
        h('h2', {}, `Coach · today: ${now.title}`),
        h('span', { class: 'badge' }, TYPE[now.type])),
      now.reasons.map(r => h('p', { class: 'small' }, r)),
      workout,
      h('div', { class: 'row coach-feel' },
        h('span', { class: 'muted small' }, 'How do you feel today?'),
        h('div', { class: 'segmented small-seg' }, FEELS.map(([k, label]) =>
          h('button', { class: `seg-btn ${k === current ? 'active' : ''}`, 'aria-pressed': String(k === current), onclick: () => setFeel(k) }, label)))),
      h('details', {},
        h('summary', { class: 'small' }, 'Next 6 days'),
        h('table', { class: 'laps' }, h('tbody', {}, next.map(d => h('tr', {},
          h('td', {}, dayName(d.day)), h('td', {}, d.title), h('td', { class: 'muted' }, d.id ? TYPE[d.type] : ''))))),
        h('p', { class: 'muted small' }, 'Assumes you ride every suggestion as planned. It adapts after each ride.')),
      h('details', {},
        h('summary', { class: 'small' }, 'Coach options'),
        h('div', { class: 'coach-opts' },
          option('coachDays', 'Training days per week', [2, 3, 4, 5, 6]),
          option('coachHard', 'Hard sessions per week', [1, 2, 3]),
          h('p', { class: 'muted small' }, `Rides under 30 TSS, such as short commutes, don't count as training days, but they do add to your fatigue. Add your commute under Regular rides.`),
          h('button', { class: 'btn small ghost', onclick: () => { store.update(s => { s.settings.coach = false; }); render(); } }, 'Turn off coach')))));
  }

  // The FTP notice needs every ride's samples, so it arrives later and refreshes the card.
  function loadNotice() {
    if (!store.settings.coach) return;
    getFtpStatus(app.db, rider).then(s => { if (s.notice) { ftpNotice = s.notice; render(); } }).catch(e => console.warn('Coach: no FTP estimate', e));
  }

  render();
  loadNotice();
  return host;
}
