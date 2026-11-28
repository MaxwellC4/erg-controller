// Ride history: list of saved rides, detail with laps, FIT export.
import { h, s as svg, guard, toast, stat } from '../dom.js';
import { fmtClock, fmtDate, fmtNum, download } from '../../core/format.js';
import { encodeFit } from '../../export/fit.js';

export function mountHistory(root, app, params) {
  if (params.id) return mountDetail(root, app, params.id);
  return mountList(root, app);
}

async function downloadFit(app, id) {
  const ride = await app.db.getRide(id);
  const d = new Date(ride.startTime * 1000);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  const safe = ride.name.replace(/[^\w\-]+/g, '_').slice(0, 40);
  download(`${stamp}_${safe}.fit`, encodeFit(ride));
}

async function mountList(root, app) {
  root.replaceChildren(h('div', { class: 'page' }, h('h1', {}, 'History'), h('p', { class: 'muted' }, 'Loading…')));
  const rides = await app.db.listRides();
  const totals = rides.reduce((a, r) => ({ time: a.time + r.stats.time, tss: a.tss + (r.stats.tss ?? 0), kj: a.kj + r.stats.kj }), { time: 0, tss: 0, kj: 0 });
  root.replaceChildren(h('div', { class: 'page' },
    h('h1', {}, 'History'),
    rides.length ? h('div', { class: 'stats-row' },
      stat('Rides', rides.length), stat('Time', fmtClock(totals.time)), stat('TSS', fmtNum(totals.tss)), stat('kJ', fmtNum(totals.kj))) : null,
    rides.length
      ? h('div', { class: 'list' }, rides.map(r => h('a', { class: 'list-row', href: `#/history/${r.id}` },
          h('div', { class: 'grow' },
            h('div', { class: 'strong' }, r.name),
            h('div', { class: 'muted small' }, `${fmtDate(r.startTime)} · ${r.riderName}`)),
          h('div', { class: 'cols' },
            h('span', {}, fmtClock(r.stats.time)),
            h('span', {}, `${fmtNum(r.stats.avgPower)} W`),
            h('span', { class: 'hide-sm' }, `NP ${fmtNum(r.stats.np)}`),
            h('span', {}, `TSS ${fmtNum(r.stats.tss)}`),
            h('span', { class: 'hide-sm' }, r.stats.avgHr ? `${fmtNum(r.stats.avgHr)} bpm` : '')))))
      : h('p', { class: 'muted' }, 'No rides yet.')));
}

function powerChart(ride) {
  const { p, h: hr } = ride.samples;
  const n = p.length;
  const step = Math.max(1, Math.floor(n / 600));
  const maxP = Math.max(ride.ftp * 1.5, ...p.filter(v => v != null));
  const pts = [], hrPts = [];
  for (let i = 0; i < n; i += step) {
    let sum = 0, c = 0, hs = 0, hc = 0;
    for (let k = i; k < Math.min(n, i + step); k++) {
      sum += p[k] ?? 0; c++;
      if (hr[k] != null) { hs += hr[k]; hc++; }
    }
    pts.push(`${i},${(100 - (sum / c / maxP) * 100).toFixed(1)}`);
    if (hc) hrPts.push(`${i},${(100 - ((hs / hc) / 220) * 100).toFixed(1)}`);
  }
  const ftpY = 100 - (ride.ftp / maxP) * 100;
  return svg('svg', { viewBox: `0 0 ${Math.max(1, n)} 100`, preserveAspectRatio: 'none', class: 'profile history-chart' },
    svg('line', { x1: 0, x2: n, y1: ftpY, y2: ftpY, class: 'ftp-line' }),
    svg('polyline', { points: hrPts.join(' '), class: 'hr-line' }),
    svg('polyline', { points: pts.join(' '), class: 'power-line' }));
}

async function mountDetail(root, app, id) {
  const ride = await app.db.getRide(id);
  if (!ride) { root.replaceChildren(h('div', { class: 'page' }, h('p', {}, 'Ride not found.'))); return; }
  const st = ride.stats;
  root.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('a', { class: 'btn ghost', href: '#/history' }, '← History'),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn ghost danger', onclick: () => guard(async () => {
            if (!confirm('Delete this ride permanently?')) return;
            await app.db.deleteRide(id);
            toast('Ride deleted');
            app.navigate('#/history');
          }),
        }, 'Delete'),
        h('button', { class: 'btn primary', onclick: () => guard(() => downloadFit(app, id)) }, 'Download .FIT'))),
    h('h1', {}, ride.name),
    h('p', { class: 'muted' }, `${fmtDate(ride.startTime)} · ${ride.riderName} · FTP ${ride.ftp} W`),
    h('div', { class: 'stats-row' },
      stat('Time', fmtClock(st.time)), stat('Avg W', fmtNum(st.avgPower)), stat('NP', fmtNum(st.np)),
      stat('Max W', fmtNum(st.maxPower)), stat('IF', fmtNum(st.if, 2)), stat('TSS', fmtNum(st.tss)),
      stat('kJ', fmtNum(st.kj)), stat('Avg HR', fmtNum(st.avgHr)), stat('Max HR', fmtNum(st.maxHr)),
      stat('Cadence', fmtNum(st.avgCadence)), stat('km', fmtNum(st.distance / 1000, 1))),
    h('div', { class: 'card' }, powerChart(ride),
      h('div', { class: 'legend muted small' }, h('span', { class: 'lg-power' }, 'Power'), h('span', { class: 'lg-hr' }, 'Heart rate'), h('span', { class: 'lg-ftp' }, 'FTP'))),
    ride.laps.length > 1 ? h('div', { class: 'card' },
      h('h2', {}, 'Intervals'),
      h('table', { class: 'laps' },
        h('thead', {}, h('tr', {}, ['#', 'Interval', 'Time', 'Avg W', 'Max W', 'Avg HR', 'Cad'].map(t => h('th', {}, t)))),
        h('tbody', {}, ride.laps.map((l, k) => h('tr', {},
          h('td', {}, k + 1), h('td', {}, l.label ?? ''), h('td', {}, fmtClock(l.stats.time)),
          h('td', {}, fmtNum(l.stats.avgPower)), h('td', {}, fmtNum(l.stats.maxPower)),
          h('td', {}, fmtNum(l.stats.avgHr)), h('td', {}, fmtNum(l.stats.avgCadence))))))) : null));
}
