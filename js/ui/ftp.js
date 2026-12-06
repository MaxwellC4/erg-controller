// Shared FTP UI: ramp-test result card, "FTP may have changed" notice, start-a-test helper.
import { h, toast, stat } from './dom.js';
import { rampTestResult } from '../analysis/ftp.js';
import { dismissFtpNotice } from '../analysis/ftpservice.js';

export function startTest(app, workoutId) {
  if (app.session) { toast('A ride is already in progress'); return; }
  app.store.update(s => { s.lastWorkoutId = workoutId; });
  app.navigate('#/ride');
}

const riderOf = (app, id) => app.store.state.riders.find(r => r.id === id) ?? app.store.rider;

function setFtpButton(app, riderId, value, label = 'Set as FTP') {
  const status = h('span', { class: 'muted small' });
  const btn = h('button', {
    class: 'btn primary', onclick: () => {
      const latest = riderOf(app, riderId);
      app.store.upsertRider({ ...latest, ftp: value });
      btn.remove();
      status.textContent = `FTP for ${latest.name} is now ${value} W. Workouts use it from the next ride.`;
      toast('FTP updated');
    },
  }, `${label} (${value} W)`);
  return [btn, status];
}

export function rampCard(ride, app) {
  const res = ride.samples ? rampTestResult(ride.samples, ride.laps, { ftp: ride.ftp }) : null;
  if (!res) return null;
  if (res.ftp == null) return h('div', { class: 'card lthr-card' }, h('h2', {}, 'Ramp test'), h('p', { class: 'warn' }, res.reason));
  const rider = riderOf(app, ride.riderId);
  const pct = res.change != null ? `${res.change >= 0 ? '+' : ''}${(res.change * 100).toFixed(1)} %` : '';
  return h('div', { class: 'card lthr-card' },
    h('h2', {}, 'Ramp test result'),
    h('div', { class: 'lthr-value' }, `${res.ftp}`, h('span', { class: 'muted' }, ' W FTP')),
    h('p', { class: 'muted small' },
      `75 % of your best 1-minute power (${Math.round(res.best1min)} W) after ${res.rampMinutes.toFixed(1)} min of ramp. `,
      `FTP used for this ride: ${ride.ftp} W${pct ? ` (${pct})` : ''}. Current FTP for ${rider.name}: ${rider.ftp} W.`),
    res.reachedEnd ? h('p', { class: 'warn small' }, 'You reached the end of the ramp without failing, so your FTP is probably higher than this. Set it and repeat the test.') : null,
    rider.ftp === res.ftp ? null : h('div', { class: 'row' }, ...setFtpButton(app, rider.id, res.ftp)));
}

// The notice: estimated change, sources, and buttons to confirm with a test or dismiss.
export function ftpNoticeCard(app, rider, status, onDismiss) {
  const n = status.notice;
  if (!n) return null;
  const est = Math.round(n.estimate);
  const pct = `${n.change >= 0 ? '+' : ''}${(n.change * 100).toFixed(0)} %`;
  const card = h('div', { class: `card ftp-notice ftp-${n.dir}` },
    h('h2', {}, n.dir === 'up' ? `Your FTP may have gone up (~${est} W, ${pct})` : `Your FTP may be set too high (~${est} W, ${pct})`),
    h('p', { class: 'small' },
      `Set FTP: ${rider.ftp} W. `,
      n.hr != null ? `Heart rate vs. power over your last rides points to ~${Math.round(n.hr)} W. ` : '',
      n.eftp != null ? `Your hardest efforts of the last 6 weeks point to ~${Math.round(n.eftp)} W. ` : ''),
    h('p', { class: 'muted small' }, 'This is an estimate from training rides, not a test. Confirm it with a ramp test, or keep training and see if it holds.'),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: () => startTest(app, 'b-ramp') }, 'Start ramp test'),
      h('button', {
        class: 'btn ghost', onclick: async () => {
          await dismissFtpNotice(app.db, rider, n);
          card.remove();
          onDismiss?.();
        },
      }, 'Dismiss')));
  return card;
}

// Stats row shared by Progress and the ride page.
export function ftpStats(rider, status, hrItem) {
  const { eftp } = status;
  const latestHr = hrItem ?? status.hr.filter(s => s.ftp != null).at(-1);
  return h('div', { class: 'stats-row big-stats' },
    stat('Set FTP', `${rider.ftp} W`),
    latestHr?.trend != null ? stat('From heart rate', h('span', {}, `${Math.round(latestHr.trend)} W`, h('span', { class: 'muted pm' }, ` ± ${Math.round(latestHr.trendSd)}`))) : null,
    eftp ? stat('From best efforts', `${Math.round(eftp.eftp)} W`) : null);
}
