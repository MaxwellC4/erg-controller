// Ride view: workout picker + devices before the ride, live dashboard during it.
import { h, guard, toast, stat } from '../dom.js';
import { devicePanel } from '../devices.js';
import { profileSvg, RideChart } from '../chart.js';
import { allWorkouts, getWorkout } from '../../workout/library.js';
import { expand, plannedMetrics, describeSeg, zoneColor, zoneOf, ZONES } from '../../workout/model.js';
import { fmtClock, fmtDuration, fmtNum } from '../../core/format.js';
import { initAudio } from '../sound.js';

export function mountRide(root, app) {
  return app.session ? mountActive(root, app) : mountSetup(root, app);
}

// ---------------------------------------------------------------- setup
function mountSetup(root, app) {
  const { store } = app;
  const workouts = allWorkouts(store);
  let selected = getWorkout(store, store.state.lastWorkoutId) ?? workouts[0];

  const preview = h('div', { class: 'preview' });
  const renderPreview = () => {
    const segs = expand(selected.steps);
    const pm = plannedMetrics(segs, store.rider.ftp);
    preview.replaceChildren(
      profileSvg(segs, store.rider.ftp),
      h('div', { class: 'stats-row' },
        stat('Duration', fmtDuration(pm.duration)), stat('TSS', fmtNum(pm.tss)),
        stat('IF', fmtNum(pm.if, 2)), stat('kJ', fmtNum(pm.kj))),
      h('p', { class: 'muted' }, selected.description || ''));
  };

  const select = h('select', {
    onchange: e => {
      selected = getWorkout(store, e.target.value);
      store.update(s => { s.lastWorkoutId = selected.id; });
      renderPreview();
    },
  },
    h('optgroup', { label: 'My workouts' }, workouts.filter(w => !w.builtin).map(w => h('option', { value: w.id }, w.name))),
    h('optgroup', { label: 'Built-in' }, workouts.filter(w => w.builtin).map(w => h('option', { value: w.id }, w.name))));
  select.value = selected.id;
  renderPreview();

  const start = workout => { initAudio(); app.startSession(workout); };
  const devs = devicePanel(app);

  root.replaceChildren(h('div', { class: 'setup' },
    h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('h2', {}, 'Workout'),
        h('span', { class: 'muted small' }, `${store.rider.name} · FTP ${store.rider.ftp} W`)),
      select,
      preview,
      h('div', { class: 'row' },
        h('button', { class: 'btn primary big', onclick: () => start(selected) }, 'Ride this workout'),
        h('button', { class: 'btn big', onclick: () => start(null) }, 'Free ride'),
        h('a', { class: 'btn ghost', href: `#/workouts/${selected.builtin ? 'new?from=' + selected.id : selected.id}` }, selected.builtin ? 'Copy & edit' : 'Edit'))),
    devs));
  return () => devs.cleanup();
}

// ---------------------------------------------------------------- active ride
function tile(label, cls = '') {
  const value = h('div', { class: 'tile-v' }, '--');
  const sub = h('div', { class: 'tile-s' }, '');
  const el = h('div', { class: `tile ${cls}` }, h('div', { class: 'tile-l' }, label), value, sub);
  return { el, value, sub };
}

function mountActive(root, app) {
  const s = app.session;
  const { devices, store } = app;
  const rider = s.rider;

  const T = {
    power: tile('Power', 'big'),
    target: tile('Target', 'big'),
    interval: tile('Interval', 'big'),
    cadence: tile('Cadence'),
    hr: tile('Heart rate'),
    elapsed: tile('Elapsed'),
    remaining: tile('Remaining'),
  };

  const title = h('div', { class: 'ride-title' });
  const segName = h('div', { class: 'seg-name' });
  const segNext = h('div', { class: 'seg-next muted' });
  const chart = new RideChart(s.segs, s.ftp);
  const statusBanner = h('div', { class: 'banner' });

  const btnPause = h('button', { class: 'btn ctl', onclick: () => s.toggle(), title: 'Start / pause (Space)' });
  const biasEl = h('div', { class: 'bias' });
  const modeBtns = ['erg', 'slope', 'free'].map(m =>
    h('button', { class: 'seg-btn', onclick: () => s.setMode(m) }, { erg: 'ERG', slope: 'Slope', free: 'Free' }[m]));

  const finish = () => guard(async () => {
    if (s.recorder.count > 0 && !confirm('Finish and save this ride?')) return;
    const ride = await s.finish();
    app.endSession();
    if (ride) { toast('Ride saved'); app.navigate(`#/history/${ride.id}`); }
    else { toast('Ride too short – not saved'); app.navigate('#/ride'); }
  });
  const discard = () => guard(async () => {
    if (!confirm('Discard this ride without saving?')) return;
    await s.discard();
    app.endSession();
    app.navigate('#/ride');
  });

  root.replaceChildren(h('div', { class: 'ride' },
    h('div', { class: 'ride-head' }, h('div', {}, title, segName, segNext), statusBanner),
    h('div', { class: 'tiles-main' }, T.power.el, T.target.el, T.interval.el),
    h('div', { class: 'tiles-sub' }, T.cadence.el, T.hr.el, T.elapsed.el, T.remaining.el),
    h('div', { class: 'chart-wrap' }, chart.el),
    h('div', { class: 'controls' },
      btnPause,
      h('div', { class: 'adjust' },
        h('button', { class: 'btn ctl', onclick: () => s.adjust(-1), title: 'Easier (↓)' }, '−'),
        biasEl,
        h('button', { class: 'btn ctl', onclick: () => s.adjust(1), title: 'Harder (↑)' }, '+')),
      s.isWorkout ? h('div', { class: 'adjust' },
        h('button', { class: 'btn ctl', onclick: () => s.skip(-1), title: 'Previous interval' }, '⏮'),
        h('button', { class: 'btn ctl', onclick: () => s.skip(1), title: 'Next interval (→)' }, '⏭')) : null,
      h('div', { class: 'segmented' }, modeBtns),
      h('div', { class: 'end-btns' },
        h('button', { class: 'btn ghost', onclick: discard }, 'Discard'),
        h('button', { class: 'btn primary', onclick: finish }, 'Finish')))));

  let lastChartT = -10;

  function renderStatic() {
    title.textContent = s.title;
    const seg = s.seg;
    if (!s.isWorkout) {
      segName.textContent = s.mode === 'erg' ? 'ERG – hold a fixed power' : s.mode === 'slope' ? 'Slope simulation' : 'Free riding';
      segNext.textContent = '';
    } else if (s.completed) {
      segName.textContent = 'Workout complete 🎉';
      segNext.textContent = 'Keep riding at a fixed power, or press Finish.';
    } else {
      segName.textContent = [seg.label, seg.rep ? `(${seg.rep})` : null, '·', describeSeg(seg, s.ftp)].filter(Boolean).join(' ');
      const nx = s.nextSeg;
      segNext.textContent = nx ? `Next: ${fmtDuration(nx.dur)} ${nx.label ? nx.label + ' ' : ''}${describeSeg(nx, s.ftp)}` : 'Last interval';
    }
    btnPause.textContent = s.state === 'running' ? '❚❚' : '▶';
    modeBtns.forEach((b, k) => b.classList.toggle('active', ['erg', 'slope', 'free'][k] === s.mode));
    if (s.mode === 'slope') biasEl.textContent = `${s.slope.toFixed(1)} %`;
    else if (s.usesManualWatts) biasEl.textContent = `${s.manualWatts} W`;
    else if (s.mode === 'erg') biasEl.textContent = `${Math.round(s.bias * 100)} %`;
    else biasEl.textContent = '—';
    const banners = {
      ready: devices.trainer ? (store.settings.autoStart ? 'Start pedaling to begin' : 'Press ▶ to start') : 'Connect your trainer, or press ▶ to start the clock',
      paused: s.pauseReason === 'auto' ? 'Paused – start pedaling to resume' : 'Paused',
    };
    statusBanner.textContent = banners[s.state] ?? '';
    statusBanner.className = `banner ${banners[s.state] ? 'show' : ''} ${s.state}`;
  }

  function renderLive() {
    const m = devices.metrics();
    const p = devices.powerAvg(store.settings.smoothing);
    const target = s.targetWatts();

    T.power.value.textContent = fmtNum(p);
    T.power.sub.textContent = p != null ? `${Math.round((p / s.ftp) * 100)}% FTP` : 'no power';
    if (target != null) {
      const pct = (target / s.ftp) * 100;
      T.target.value.textContent = target;
      T.target.sub.textContent = `${Math.round(pct)}% · Z${zoneOf(pct)} ${ZONES[zoneOf(pct) - 1].name}`;
      T.target.el.style.setProperty('--accent', zoneColor(pct));
      T.power.el.style.setProperty('--accent', zoneColor(pct));
    } else {
      T.target.value.textContent = s.mode === 'slope' ? `${s.slope.toFixed(1)}%` : '—';
      T.target.sub.textContent = s.mode === 'slope' ? 'gradient' : 'no target';
      T.target.el.style.removeProperty('--accent');
      T.power.el.style.setProperty('--accent', p != null ? zoneColor((p / s.ftp) * 100) : 'var(--z0)');
    }

    const rem = s.segRemaining();
    T.interval.value.textContent = rem != null ? fmtClock(Math.ceil(rem)) : fmtClock(s.elapsed);
    T.interval.sub.textContent = rem != null ? `of ${fmtClock(s.seg.dur)}` : (s.isWorkout ? 'overtime' : 'ride time');
    T.interval.el.classList.toggle('urgent', rem != null && rem <= 5 && s.state === 'running');

    T.cadence.value.textContent = fmtNum(m.cadence);
    T.cadence.sub.textContent = s.seg?.cad && !s.completed ? `target ${s.seg.cad}` : 'rpm';
    T.hr.value.textContent = fmtNum(m.hr);
    T.hr.sub.textContent = m.hr != null && rider.maxHr ? `${Math.round((m.hr / rider.maxHr) * 100)}% max` : 'bpm';
    T.elapsed.value.textContent = fmtClock(s.recorder.count);
    T.elapsed.sub.textContent = `${fmtNum(liveKj(s))} kJ`;
    T.remaining.value.textContent = s.isWorkout && !s.completed ? fmtClock(s.total - s.elapsed) : '--';
    T.remaining.sub.textContent = s.isWorkout ? `of ${fmtClock(s.total)}` : '';

    chart.update(s.elapsed);
    if (s.state === 'running' && s.elapsed - lastChartT >= 2) { lastChartT = s.elapsed; chart.addPower(s.elapsed, p); }
    if (s.elapsed < lastChartT) lastChartT = s.elapsed; // after skipping back
  }

  const onKey = e => {
    if (e.target.matches('input, textarea, select')) return;
    if (e.code === 'Space') { e.preventDefault(); s.toggle(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); s.adjust(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); s.adjust(-1); }
    else if (e.key === 'ArrowRight') s.skip(1);
    else if (e.key === 'ArrowLeft') s.skip(-1);
  };
  document.addEventListener('keydown', onKey);

  renderStatic();
  renderLive();
  let ticks = 0;
  const offs = [
    s.on('tick', () => { renderLive(); if (++ticks % 4 === 0) renderStatic(); }),
    s.on('state', renderStatic),
    s.on('segment', renderStatic),
    s.on('change', () => { renderStatic(); renderLive(); }),
    devices.on('status', renderStatic),
  ];
  return () => { offs.forEach(f => f()); document.removeEventListener('keydown', onKey); };
}

function liveKj(s) {
  const p = s.recorder.s.p;
  let sum = 0;
  for (let i = 0; i < p.length; i++) sum += p[i] ?? 0;
  return sum / 1000;
}
