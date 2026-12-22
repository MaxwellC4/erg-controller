// Ride history: list of saved rides, detail with laps, FIT export.
import { h, s as svg, guard, toast, stat } from '../dom.js';
import { fmtClock, fmtDate, fmtNum, download } from '../../core/format.js';
import { encodeFit } from '../../export/fit.js';
import { decoupling, cleanHr } from '../../analysis/decoupling.js';
import { powerZoneTimes, hrZoneTimes } from '../../analysis/zones.js';
import { buildManualActivity, parseDurationInput } from '../../analysis/manual.js';
import { lthrFromTest } from '../../analysis/lthr.js';
import { getVo2History, vo2Params } from '../../analysis/vo2service.js';
import { today, localDay, localTime } from '../../analysis/dates.js';
import { getFtpStatus } from '../../analysis/ftpservice.js';
import { isHard } from '../../analysis/ftp.js';
import { rampCard, ftpNoticeCard, ftpStats, startTest } from '../ftp.js';

export function mountHistory(root, app, params) {
  if (params.id === 'new') return mountManualForm(root, app, params.query.get('edit'));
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
  const totals = rides.reduce((a, r) => ({ time: a.time + (r.stats.time ?? 0), tss: a.tss + (r.stats.tss ?? 0), kj: a.kj + (r.stats.kj ?? 0) }), { time: 0, tss: 0, kj: 0 });
  root.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('h1', {}, 'History'),
      h('a', { class: 'btn', href: '#/history/new' }, '+ Add activity')),
    rides.length ? h('div', { class: 'stats-row' },
      stat('Rides', rides.length), stat('Time', fmtClock(totals.time)), stat('TSS', fmtNum(totals.tss)), stat('kJ', fmtNum(totals.kj))) : null,
    rides.length
      ? h('div', { class: 'list' }, rides.map(r => h('a', { class: 'list-row', href: `#/history/${r.id}` },
          h('div', { class: 'grow' },
            h('div', { class: 'strong' }, r.name, r.source === 'manual' ? h('span', { class: 'tag' }, 'manual') : null),
            h('div', { class: 'muted small' }, `${fmtDate(r.startTime)} · ${r.riderName}`)),
          h('div', { class: 'cols' },
            h('span', {}, fmtClock(r.stats.time)),
            h('span', {}, r.stats.avgPower != null ? `${fmtNum(r.stats.avgPower)} W` : '–'),
            h('span', { class: 'hide-sm' }, r.stats.np != null ? `NP ${fmtNum(r.stats.np)}` : ''),
            h('span', {}, `TSS ${fmtNum(r.stats.tss)}${r.tssSource === 'hr-estimate' ? '*' : ''}`),
            h('span', { class: 'hide-sm' }, r.stats.avgHr ? `${fmtNum(r.stats.avgHr)} bpm` : '')))))
      : h('p', { class: 'muted' }, 'No rides yet.'),
    rides.some(r => r.tssSource === 'hr-estimate') ? h('p', { class: 'muted small' }, '* TSS estimated from heart rate (hrTSS).') : null));
}

function mountManualForm(root, app, editId) {
  const field = (label, input, hint) => h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('span', { class: 'muted small' }, hint) : null);
  const name = h('input', { type: 'text', value: 'Outdoor ride', placeholder: 'Name' });
  const day = h('input', { type: 'date', value: today(), max: today() });
  const time = h('input', { type: 'time', value: '12:00' });
  const dur = h('input', { type: 'text', placeholder: '1:30', inputmode: 'numeric' });
  const tss = h('input', { type: 'number', min: 0, placeholder: 'e.g. 60' });
  const hr = h('input', { type: 'number', min: 40, max: 230, placeholder: 'e.g. 135' });
  let existing = null;

  const save = () => guard(async () => {
    const rider = existing ? (app.store.state.riders.find(r => r.id === existing.riderId) ?? app.store.rider) : app.store.rider;
    const act = buildManualActivity({
      id: existing?.id, name: name.value, day: day.value, time: time.value,
      duration: parseDurationInput(dur.value), tss: +tss.value || null, avgHr: +hr.value || null, rider,
    });
    await app.db.saveRide(act);
    toast(act.tssSource === 'hr-estimate' ? `Saved · estimated hrTSS ${Math.round(act.stats.tss)}` : 'Saved');
    app.navigate(`#/history/${act.id}`);
  });

  const render = () => root.replaceChildren(h('div', { class: 'page narrow' },
    h('div', { class: 'page-head' }, h('a', { class: 'btn ghost', href: '#/history' }, '← History')),
    h('h1', {}, existing ? 'Edit activity' : 'Add activity'),
    h('p', { class: 'muted' }, `For commutes and outdoor rides without power. Counts toward ${app.store.rider.name}'s fitness and fatigue.`),
    h('div', { class: 'card form-grid' },
      field('Name', name),
      h('div', { class: 'two' }, field('Date', day), field('Start time', time)),
      field('Duration', dur, 'h:mm, or minutes'),
      h('div', { class: 'two' },
        field('TSS', tss, 'if you know it'),
        field('Avg heart rate', hr, app.store.rider.lthr ? `used for hrTSS (LTHR ${app.store.rider.lthr}) if TSS is empty` : 'needs LTHR in Settings for an estimate')),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: save }, 'Save')))));

  if (editId) {
    app.db.getRide(editId).then(r => {
      if (!r || r.source !== 'manual') { app.navigate('#/history'); return; }
      existing = r;
      name.value = r.name; day.value = localDay(r.startTime); time.value = localTime(r.startTime);
      dur.value = `${Math.floor(r.stats.time / 3600)}:${String(Math.round((r.stats.time % 3600) / 60)).padStart(2, '0')}`;
      if (r.tssSource === 'manual') tss.value = r.stats.tss; // an hrTSS estimate is recomputed from HR on save
      hr.value = r.stats.avgHr ?? '';
      render();
    });
  }
  render();
}

function manualDetail(root, app, ride) {
  const st = ride.stats;
  root.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('a', { class: 'btn ghost', href: '#/history' }, '← History'),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn ghost danger', onclick: () => guard(async () => {
            if (!confirm('Delete this activity permanently?')) return;
            await app.db.deleteRide(ride.id);
            toast('Activity deleted');
            app.navigate('#/history');
          }),
        }, 'Delete'),
        h('a', { class: 'btn', href: `#/history/new?edit=${encodeURIComponent(ride.id)}` }, 'Edit'))),
    h('h1', {}, ride.name, h('span', { class: 'tag' }, 'manual')),
    h('p', { class: 'muted' }, `${fmtDate(ride.startTime)} · ${ride.riderName}`),
    h('div', { class: 'stats-row' },
      stat('Time', fmtClock(st.time)),
      stat(ride.tssSource === 'hr-estimate' ? 'hrTSS (estimate)' : 'TSS', fmtNum(st.tss)),
      st.avgHr ? stat('Avg HR', fmtNum(st.avgHr)) : null),
    ride.tssSource === 'hr-estimate'
      ? h('p', { class: 'muted small' }, `Estimated as hours × (avg HR / LTHR)² × 100 with LTHR ${st.lthr ?? '?'}.`) : null));
}

function powerChart(ride, maxHr = 220) {
  const { p, h: hr } = ride.samples;
  const n = p.length;
  const step = Math.max(1, Math.floor(n / 600));
  let maxP = ride.ftp * 1.5;
  for (let i = 0; i < n; i++) if (p[i] != null && p[i] > maxP) maxP = p[i];
  const pts = [], hrPts = [];
  for (let i = 0; i < n; i += step) {
    let sum = 0, c = 0, hs = 0, hc = 0;
    for (let k = i; k < Math.min(n, i + step); k++) {
      sum += p[k] ?? 0; c++;
      if (hr[k] != null) { hs += hr[k]; hc++; }
    }
    pts.push(`${i},${(100 - (sum / c / maxP) * 100).toFixed(1)}`);
    if (hc) hrPts.push(`${i},${(100 - ((hs / hc) / maxHr) * 100).toFixed(1)}`);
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
  if (ride.source === 'manual' || !ride.samples) return manualDetail(root, app, ride);
  const rider = app.store.state.riders.find(r => r.id === ride.riderId) ?? app.store.rider;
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
    h('div', { class: 'card' }, powerChart(ride, rider.maxHr || 220),
      h('div', { class: 'legend muted small' }, h('span', { class: 'lg-power' }, 'Power'), h('span', { class: 'lg-hr' }, 'Heart rate'), h('span', { class: 'lg-ftp' }, 'FTP'))),
    ride.laps.length > 1 ? h('div', { class: 'card' },
      h('h2', {}, 'Intervals'),
      h('table', { class: 'laps' },
        h('thead', {}, h('tr', {}, ['#', 'Interval', 'Time', 'Avg W', 'Max W', 'Avg HR', 'Cad'].map(t => h('th', {}, t)))),
        h('tbody', {}, ride.laps.map((l, k) => h('tr', {},
          h('td', {}, k + 1), h('td', {}, l.label ?? ''), h('td', {}, fmtClock(l.stats.time)),
          h('td', {}, fmtNum(l.stats.avgPower)), h('td', {}, fmtNum(l.stats.maxPower)),
          h('td', {}, fmtNum(l.stats.avgHr)), h('td', {}, fmtNum(l.stats.avgCadence))))))) : null,
    lthrCard(ride, app),
    rampCard(ride, app),
    ftpCard(ride, app),
    vo2Card(ride, app),
    ride.samples ? analysisCard(ride, app.store.state.riders.find(r => r.id === ride.riderId) ?? app.store.rider) : null));
}

// FTP estimate from this ride (heart rate vs. power, hard efforts) and the notice if any.
function ftpCard(ride, app) {
  if (!ride.samples) return null;
  const rider = app.store.state.riders.find(r => r.id === ride.riderId) ?? app.store.rider;
  const body = h('div', { class: 'muted small' }, 'Calculating…');
  const card = h('div', { class: 'card' }, h('h2', {}, 'FTP estimate'), body);
  getFtpStatus(app.db, rider).then(status => {
    const hrIt = status.hr.find(i => i.rideId === ride.id);
    const eff = status.efforts.find(e => e.rideId === ride.id)?.efforts.filter(e => isHard(e, status.params)) ?? [];
    const parts = [];
    if (!rider.lthr) {
      parts.push(h('p', { class: 'muted' }, 'Set your LTHR to get an FTP estimate from heart rate. The LTHR test takes about an hour.'),
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => startTest(app, 'b-lthr') }, 'Start LTHR test')));
    } else if (hrIt?.ftp != null) {
      parts.push(ftpStats(rider, status, hrIt),
        h('p', { class: 'muted small' },
          `This ride alone: ${Math.round(hrIt.ftp)} ± ${Math.round(hrIt.se)} W. The value above is the trend after this ride: the power at which your heart rate would reach your LTHR (${rider.lthr} bpm), from the same steady segments as the VO2max estimate.`));
    } else {
      parts.push(h('p', { class: 'muted' }, 'No heart-rate based FTP from this ride (not enough steady segments, see VO2max below).'));
    }
    if (eff.length) {
      parts.push(h('p', { class: 'small' }, 'Hard efforts (heart rate reached threshold): ',
        eff.map(e => `${e.dur / 60} min ${Math.round(e.power)} W`).join(' · '),
        status.eftp ? `. Best-efforts eFTP (last 6 weeks): ${Math.round(status.eftp.eftp)} W (${status.eftp.method}).` : '.'));
    }
    const latest = status.hr.at(-1)?.rideId === ride.id || status.efforts.at(-1)?.rideId === ride.id;
    body.replaceWith(h('div', {}, parts, latest ? ftpNoticeCard(app, rider, status) : null));
  }).catch(e => { body.textContent = 'Could not estimate FTP.'; console.error(e); });
  return card;
}

const DRIFT_TEXT = { fitted: 'fitted on this ride', 'previous rides': 'median of earlier steady rides', default: 'default' };

// VO2max for this ride: estimate ± se, trend after this ride and change vs. the trend before it.
function vo2Card(ride, app) {
  if (!ride.samples) return null;
  const rider = app.store.state.riders.find(r => r.id === ride.riderId) ?? app.store.rider;
  const body = h('div', { class: 'muted small' }, 'Calculating…');
  const card = h('div', { class: 'card' }, h('h2', {}, 'VO2max estimate'), body);
  getVo2History(app.db, rider).then(items => {
    const it = items.find(i => i.rideId === ride.id);
    if (!it) { body.textContent = 'Not available for this ride.'; return; }
    const pr = vo2Params(rider);
    const basis = `Weight ${pr.weight} kg · HR rest ${pr.hrRest} / max ${pr.hrMax} (Settings).`;
    if (it.est == null) {
      body.replaceWith(h('div', {},
        h('p', { class: 'muted' }, `No estimate from this ride: ${it.reason}`),
        it.trend != null ? h('p', { class: 'small' }, `Trend unchanged at ${it.trend.toFixed(1)} ml/kg/min.`) : null,
        h('p', { class: 'muted small' }, 'Steady rides of 45+ minutes at a moderate effort (Z2–tempo) work best.')));
      return;
    }
    const delta = it.trendBefore != null ? it.trend - it.trendBefore : null;
    body.replaceWith(h('div', {},
      h('div', { class: 'stats-row big-stats' },
        stat('This ride', h('span', {}, `${it.est.toFixed(1)}`, h('span', { class: 'muted pm' }, ` ± ${it.se.toFixed(1)}`))),
        stat('Trend', it.trend.toFixed(1)),
        stat('Change', delta == null ? 'first value'
          : h('span', { class: delta >= 0 ? 'up' : 'down' }, `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`))),
      h('p', { class: 'muted small' },
        `ml/kg/min, from ${it.n} steady 3-minute segments. HR drift ${it.drift.toFixed(2)} bpm/min (${DRIFT_TEXT[it.driftSource]}). `,
        it.secondary != null ? `Secondary (HR–VO2 line extrapolated to max HR): ${it.secondary.toFixed(1)}. ` : '',
        basis)));
  }).catch(e => { body.textContent = 'Could not calculate VO2max.'; console.error(e); });
  return card;
}

function lthrCard(ride, app) {
  const rider = app.store.state.riders.find(r => r.id === ride.riderId) ?? app.store.rider;
  const res = ride.samples ? lthrFromTest(ride.samples, ride.laps, { maxHr: rider.maxHr || 220, ftp: ride.ftp }) : null;
  if (!res) return null;
  if (res.lthr == null) return h('div', { class: 'card lthr-card' }, h('h2', {}, 'LTHR test'), h('p', { class: 'warn' }, res.reason));
  const status = h('span', { class: 'muted small' });
  const apply = () => {
    const latest = app.store.state.riders.find(r => r.id === rider.id) ?? rider;
    app.store.upsertRider({ ...latest, lthr: res.lthr });
    action.replaceChildren();
    status.textContent = `Saved as LTHR for ${latest.name}. HR zones and hrTSS now use ${res.lthr} bpm.`;
    toast('LTHR updated');
  };
  // Power alone can't tell whether the test was all-out, so ask before saving.
  const action = h('div', { class: 'row' });
  const askSave = () => {
    status.textContent = '';
    action.replaceChildren(
      h('span', {}, 'Was this all-out? You could not have held more power for the 30 minutes.'),
      h('button', { class: 'btn primary', onclick: apply }, 'Yes, save'),
      h('button', { class: 'btn', onclick: () => {
        showSetButton();
        status.textContent = 'Not saved. This value is probably too low; repeat the test at a higher power.';
      } }, 'No'));
  };
  const showSetButton = () => action.replaceChildren(
    h('button', { class: 'btn primary', onclick: askSave }, `Set as LTHR for ${rider.name}`));
  if (rider.lthr !== res.lthr) showSetButton();
  return h('div', { class: 'card lthr-card' },
    h('h2', {}, 'LTHR test result'),
    h('div', { class: 'lthr-value' }, `${res.lthr}`, h('span', { class: 'muted' }, ' bpm')),
    h('p', { class: 'muted small' },
      `Average heart rate over the last 20 minutes of the 30-minute test, at ${Math.round(res.avgPower)} W average (${Math.round((res.avgPower / ride.ftp) * 100)}% FTP). `,
      rider.lthr ? `Current LTHR: ${rider.lthr} bpm.` : 'No LTHR set yet.'),
    res.tooEasy ? h('p', { class: 'warn small' }, 'The test averaged under 90% of FTP, so it was probably below threshold and this LTHR is likely too low. Next time push the + button early to the hardest pace you can hold.') : null,
    res.interrupted ? h('p', { class: 'warn small' }, `You stopped pedaling for ${fmtClock(res.stopped)} during the test. Your heart rate drops in a break, so this LTHR is probably too low. Repeat the test without stopping.`) : null,
    action, status);
}

const DEC_COLORS = { good: 'var(--z3)', moderate: 'var(--z4)', high: 'var(--z6)' };

function zoneBars(zones, colorFor) {
  const total = zones.reduce((a, z) => a + z.seconds, 0) || 1;
  return h('div', { class: 'zone-bars' }, zones.map((z, i) => {
    const pct = (z.seconds / total) * 100;
    return h('div', { class: 'zone-row' },
      h('span', { class: 'zone-name' }, z.name),
      h('span', { class: 'zone-track' }, h('span', { class: 'zone-fill', style: { width: `${pct}%`, background: colorFor(i) } })),
      h('span', { class: 'zone-time' }, z.seconds ? fmtClock(z.seconds) : '–'),
      h('span', { class: 'zone-pct muted' }, `${Math.round(pct)}%`));
  }));
}

function analysisCard(ride, rider) {
  const { p, h: hrRaw } = ride.samples;
  const dec = decoupling(ride.samples, ride.laps, { maxHr: rider.maxHr || 220 });
  const hr = cleanHr(hrRaw, { maxHr: rider.maxHr || 220 });
  const removed = hrRaw.filter(v => v != null).length - hr.filter(v => v != null).length;
  const hasHr = hr.some(v => v != null);
  const hz = hasHr ? hrZoneTimes(hr, { lthr: rider.lthr, maxHr: rider.maxHr }) : null;
  const powerColors = ['var(--z1)', 'var(--z2)', 'var(--z3)', 'var(--z4)', 'var(--z5)', 'var(--z6)', '#b91c1c'];
  const hrColors = ['var(--z1)', 'var(--z2)', 'var(--z3)', 'var(--z4)', 'var(--z6)'];

  return h('div', { class: 'card' },
    h('h2', {}, 'Analysis'),
    h('div', { class: 'decoupling' },
      h('div', { class: 'muted small' }, 'Aerobic decoupling (Pw:HR)'),
      dec.pct != null
        ? h('div', {},
            h('span', { class: 'dec-value', style: { color: DEC_COLORS[dec.label] } }, `${dec.pct.toFixed(1)}%`),
            h('span', { class: 'badge', style: { color: DEC_COLORS[dec.label] } }, dec.label),
            h('div', { class: 'muted small' },
              `Steady block ${fmtClock(dec.start)}–${fmtClock(dec.end)} (${fmtClock(dec.end - dec.start)}), `,
              `power/HR ${dec.r1.toFixed(2)} → ${dec.r2.toFixed(2)}. Below 5% good, 5–8% moderate, above 8% high.`))
        : h('div', { class: 'muted' }, dec.reason)),
    h('div', { class: 'zones-grid' },
      h('div', {}, h('h3', {}, `Power zones · FTP ${ride.ftp} W`), zoneBars(powerZoneTimes(p, ride.ftp), i => powerColors[i])),
      hz ? h('div', {}, h('h3', {}, `Heart-rate zones · ${hz.basis === 'LTHR' ? `LTHR ${rider.lthr}` : `max HR ${rider.maxHr}`}`),
        zoneBars(hz.zones, i => hrColors[i]),
        removed ? h('div', { class: 'muted small' }, `${removed} implausible HR samples ignored (dropouts/spikes).`) : null,
        hz.basis !== 'LTHR' ? h('div', { class: 'muted small' }, 'Set your LTHR in Settings for threshold-based HR zones.') : null)
        : h('div', { class: 'muted' }, 'No heart-rate data.')));
}
