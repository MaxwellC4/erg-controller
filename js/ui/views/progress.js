// Progress: fitness (CTL), fatigue (ATL), form (TSB), ramp rate and weekly load for the active rider.
import { h, s as svg, stat } from '../dom.js';
import { loadSeries, weeklyLoad } from '../../analysis/load.js';
import { today as berlinToday } from '../../analysis/dates.js';
import { fmtDuration, fmtNum } from '../../core/format.js';

const RANGES = [['6w', '6 weeks', 42], ['3m', '3 months', 91], ['1y', '1 year', 365]];
let rangeKey = '3m';

// Form zones as used by intervals.icu
export function formZone(tsb) {
  if (tsb > 25) return { name: 'Transition', color: 'var(--z4)' };
  if (tsb > 5) return { name: 'Fresh', color: 'var(--z2)' };
  if (tsb >= -10) return { name: 'Grey zone', color: 'var(--z1)' };
  if (tsb >= -30) return { name: 'Optimal', color: 'var(--z3)' };
  return { name: 'High risk', color: 'var(--z6)' };
}

export const activitiesOf = (rides, riderId) =>
  rides.filter(r => r.riderId === riderId).map(r => ({ startTime: r.startTime, tss: r.stats?.tss ?? 0, time: r.stats?.time ?? 0 }));

const fmtDay = (day, opts = { day: 'numeric', month: 'short' }) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' });

// Round axis: tick from a nice list so there are at most ~5 gridlines.
const axis = v => {
  const tick = [5, 10, 20, 25, 50, 100, 200, 250, 500].find(t => t >= v / 5) ?? 1000;
  return { max: Math.max(tick, Math.ceil(v / tick) * tick), tick };
};

function loadChart(series) {
  const W = 800, H1 = 190, H2 = 90, GAP = 14, PAD_L = 34, H = H1 + GAP + H2 + 20;
  const n = series.length;
  const x = i => PAD_L + (n <= 1 ? 0 : (i / (n - 1)) * (W - PAD_L - 4));
  const { max: maxLoad, tick: loadTick } = axis(Math.max(...series.map(d => Math.max(d.ctl, d.atl)), 10));
  const yL = v => H1 - (v / maxLoad) * (H1 - 8);
  const maxTsb = axis(Math.max(...series.map(d => Math.abs(d.tsb)), 10)).max;
  const mid = H1 + GAP + H2 / 2;
  const yT = v => mid - (v / maxTsb) * (H2 / 2);
  const line = key => series.map((d, i) => `${x(i).toFixed(1)},${yL(d[key]).toFixed(1)}`).join(' ');
  const barW = Math.max(1, (W - PAD_L) / n - (n < 120 ? 1 : 0));

  const grid = [];
  for (let v = 0; v <= maxLoad; v += loadTick) {
    const y = yL(v);
    grid.push(svg('line', { x1: PAD_L, x2: W, y1: y, y2: y, class: 'grid' }), svg('text', { x: PAD_L - 6, y: y + 4, class: 'axis', 'text-anchor': 'end' }, document.createTextNode(Math.round(v))));
  }
  for (const v of [maxTsb, 0, -maxTsb]) {
    grid.push(svg('line', { x1: PAD_L, x2: W, y1: yT(v), y2: yT(v), class: v === 0 ? 'grid zero' : 'grid' }),
      svg('text', { x: PAD_L - 6, y: yT(v) + 4, class: 'axis', 'text-anchor': 'end' }, document.createTextNode(v > 0 ? '+' + v : v)));
  }
  const ticks = [];
  const every = Math.max(1, Math.round(n / 6));
  for (let i = 0; i < n; i += every) ticks.push(svg('text', { x: x(i), y: H - 4, class: 'axis', 'text-anchor': 'middle' }, document.createTextNode(fmtDay(series[i].day))));

  const bars = series.map((d, i) => svg('rect', {
    x: x(i) - barW / 2, width: barW,
    y: Math.min(yT(d.tsb), mid), height: Math.max(0.5, Math.abs(yT(d.tsb) - mid)),
    fill: formZone(d.tsb).color, class: 'tsb-bar',
  }));
  const cursor = svg('line', { y1: 0, y2: H - 18, class: 'chart-cursor', visibility: 'hidden' });
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'load-chart' },
    grid, ticks,
    svg('text', { x: PAD_L + 4, y: H1 + GAP + 10, class: 'axis' }, document.createTextNode('Form (TSB)')),
    bars,
    svg('polyline', { points: line('atl'), class: 'atl-line' }),
    svg('polyline', { points: line('ctl'), class: 'ctl-line' }),
    cursor);

  const tip = h('div', { class: 'chart-tip' });
  const wrap = h('div', { class: 'chart-box' }, el, tip);
  const hide = () => { tip.style.display = 'none'; cursor.setAttribute('visibility', 'hidden'); };
  el.addEventListener('pointermove', e => {
    const r = el.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - PAD_L) / (W - PAD_L - 4)) * (n - 1))));
    const d = series[i];
    cursor.setAttribute('x1', x(i)); cursor.setAttribute('x2', x(i)); cursor.setAttribute('visibility', 'visible');
    tip.replaceChildren(
      h('div', { class: 'strong' }, fmtDay(d.day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })),
      h('div', {}, h('span', { class: 'k-ctl' }, 'Fitness '), fmtNum(d.ctl)),
      h('div', {}, h('span', { class: 'k-atl' }, 'Fatigue '), fmtNum(d.atl)),
      h('div', {}, 'Form ', fmtNum(d.tsb), h('span', { class: 'muted' }, ` · ${formZone(d.tsb).name}`)),
      h('div', { class: 'muted' }, `TSS ${fmtNum(d.tss)} · ramp ${d.ramp >= 0 ? '+' : ''}${fmtNum(d.ramp, 1)}`));
    tip.style.display = 'block';
    const left = (x(i) / W) * r.width;
    tip.style.left = `${Math.min(Math.max(0, left + 12), r.width - tip.offsetWidth)}px`;
  });
  el.addEventListener('pointerleave', hide);
  return wrap;
}

function weeklyChart(weeks, target) {
  const W = 800, H = 200, PAD_L = 34, BOT = 20;
  const { max, tick } = axis(Math.max(...weeks.map(w => w.tss), target ?? 0, 50) * 1.05);
  const y = v => H - BOT - (v / max) * (H - BOT - 8);
  const slot = (W - PAD_L) / weeks.length;
  const items = [];
  for (let v = 0; v <= max; v += tick) {
    items.push(svg('line', { x1: PAD_L, x2: W, y1: y(v), y2: y(v), class: 'grid' }),
      svg('text', { x: PAD_L - 6, y: y(v) + 4, class: 'axis', 'text-anchor': 'end' }, document.createTextNode(Math.round(v))));
  }
  weeks.forEach((w, i) => {
    const cx = PAD_L + slot * i + slot / 2;
    const met = target && w.tss >= target;
    items.push(svg('rect', { x: cx - slot * 0.32, width: slot * 0.64, y: y(w.tss), height: Math.max(0, y(0) - y(w.tss)), rx: 3, class: met ? 'week-bar met' : 'week-bar' }));
    if (w.tss > 0) items.push(svg('text', { x: cx, y: y(w.tss) - 4, class: 'axis val', 'text-anchor': 'middle' }, document.createTextNode(Math.round(w.tss))));
    items.push(svg('text', { x: cx, y: H - 4, class: 'axis', 'text-anchor': 'middle' }, document.createTextNode(fmtDay(w.weekStart))));
  });
  if (target) items.push(svg('line', { x1: PAD_L, x2: W, y1: y(target), y2: y(target), class: 'target-line' }),
    svg('text', { x: PAD_L + 4, y: y(target) - 5, class: 'axis target' }, document.createTextNode(`target ${target}`)));
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'load-chart weekly' }, items);
}

export async function mountProgress(root, app) {
  const rider = app.store.rider;
  root.replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'Progress'), h('p', { class: 'muted' }, 'Loading…')));
  const rides = await app.db.listRides();
  const acts = activitiesOf(rides, rider.id);
  const until = berlinToday();
  const series = loadSeries(acts, { until, initialCtl: rider.initialCtl ?? 0, initialAtl: rider.initialAtl ?? 0 });

  if (!series.length) {
    root.replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'Progress'),
      h('p', { class: 'muted' }, `No rides with TSS for ${rider.name} yet. Ride a workout or add a manual activity in History.`)));
    return;
  }

  const now = series.at(-1);
  const fz = formZone(now.tsb);
  const chartHost = h('div', {});
  const rangeBtns = RANGES.map(([key, label]) => h('button', {
    class: `seg-btn ${key === rangeKey ? 'active' : ''}`,
    onclick: () => { rangeKey = key; rangeBtns.forEach((b, i) => b.classList.toggle('active', RANGES[i][0] === key)); drawLoad(); },
  }, label));
  function drawLoad() {
    const days = RANGES.find(r => r[0] === rangeKey)[2];
    chartHost.replaceChildren(loadChart(series.slice(-days)));
  }
  drawLoad();

  const weeks = weeklyLoad(acts, series, { until, weeks: 12 });
  const target = rider.weeklyTssTarget || null;
  const sign = v => (v >= 0 ? '+' : '') + fmtNum(v, 1);

  root.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('h1', {}, 'Progress'),
      h('span', { class: 'muted small' }, `${rider.name} · as of ${fmtDay(until, { weekday: 'short', day: 'numeric', month: 'short' })}`)),
    h('div', { class: 'stats-row big-stats' },
      stat('Fitness (CTL)', h('span', { class: 'k-ctl' }, fmtNum(now.ctl))),
      stat('Fatigue (ATL)', h('span', { class: 'k-atl' }, fmtNum(now.atl))),
      stat(`Form (TSB) · ${fz.name}`, h('span', { style: { color: fz.color } }, fmtNum(now.tsb))),
      stat('Ramp (7 d)', sign(now.ramp))),
    h('div', { class: 'card' },
      h('div', { class: 'card-head' },
        h('div', { class: 'legend small' }, h('span', { class: 'lg-ctl' }, 'Fitness'), h('span', { class: 'lg-atl' }, 'Fatigue'), h('span', { class: 'lg-tsb' }, 'Form')),
        h('div', { class: 'segmented small-seg' }, rangeBtns)),
      chartHost),
    h('h2', { class: 'section' }, 'Weekly load'),
    h('div', { class: 'card' }, weeklyChart(weeks, target),
      target ? null : h('p', { class: 'muted small' }, 'Tip: set a weekly TSS target in Settings to show a reference line.')),
    h('div', { class: 'card table-card' },
      h('table', { class: 'laps' },
        h('thead', {}, h('tr', {}, ['Week of', 'TSS', 'Time', 'Rides', 'Ramp'].map(t => h('th', {}, t)))),
        h('tbody', {}, weeks.slice().reverse().map(w => h('tr', {},
          h('td', {}, fmtDay(w.weekStart, { day: 'numeric', month: 'short', year: '2-digit' })),
          h('td', { class: target && w.tss >= target ? 'ok' : '' }, fmtNum(w.tss)),
          h('td', {}, w.time ? fmtDuration(w.time) : '–'),
          h('td', {}, w.count || '–'),
          h('td', {}, w.ramp == null ? '–' : sign(w.ramp)))))))));
}

