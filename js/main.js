// App bootstrap: state, devices, router and the current ride session.
import { Store } from './core/store.js';
import * as db from './core/db.js';
import { DeviceManager } from './devices/manager.js';
import { RideSession } from './ride/session.js';
import { Recorder } from './ride/recorder.js';
import { buildRide } from './ride/stats.js';
import { h, s, toast, guard } from './ui/dom.js';
import { devicePills } from './ui/devices.js';
import { mountRide } from './ui/views/ride.js';
import { mountWorkouts } from './ui/views/workouts.js';
import { mountHistory } from './ui/views/history.js';
import { mountSettings } from './ui/views/settings.js';
import { mountProgress } from './ui/views/progress.js';

const store = new Store();
const devices = new DeviceManager(store);

const ROUTES = { ride: mountRide, workouts: mountWorkouts, history: mountHistory, progress: mountProgress, settings: mountSettings };

const app = {
  store, devices, db,
  session: null,

  navigate(hash) {
    if (location.hash === hash) render(); else location.hash = hash;
  },

  startSession(workout) {
    if (app.session) { toast('A ride is already in progress'); app.navigate('#/ride'); return; }
    app.session = new RideSession({ workout, rider: { ...store.rider }, devices, settings: store.settings, db });
    wakeLock.acquire();
    app.navigate('#/ride');
  },

  endSession() {
    app.session = null;
    wakeLock.release();
  },
};

// Keep the screen on during a ride.
const wakeLock = {
  lock: null,
  async acquire() {
    try { this.lock = await navigator.wakeLock?.request('screen'); } catch { /* not supported / denied */ }
  },
  release() { this.lock?.release?.(); this.lock = null; },
};
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && app.session && (!wakeLock.lock || wakeLock.lock.released)) wakeLock.acquire();
});

window.addEventListener('beforeunload', e => {
  if (app.session?.recorder.count) { app.session.saveDraft(); e.preventDefault(); e.returnValue = ''; }
});

// ---------------------------------------------------------------- shell
const viewEl = document.getElementById('view');
const NAV_ICONS = {
  ride: 'M13 2L4.5 13H11l-1 9 8.5-11H12l1-9z',
  workouts: 'M4 19h16M6 15v-4M10 15V7M14 15v-6M18 15V9',
  history: 'M12 7v5l3 2M21 12a9 9 0 1 1-9-9c2.5 0 4.8 1 6.4 2.7L21 8',
  progress: 'M4 18l5-5 4 3 7-9M16 7h4v4',
  settings: 'M4 7h10M18 7h2M4 17h4M12 17h8M14 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM8 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0z',
};
const navIcon = k => s('svg', { class: 'nav-ico', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: NAV_ICONS[k] }));
const nav = h('nav', { class: 'nav' },
  [['ride', 'Ride'], ['workouts', 'Workouts'], ['history', 'History'], ['progress', 'Progress'], ['settings', 'Settings']]
    .map(([k, label]) => h('a', { href: `#/${k}`, 'data-route': k }, navIcon(k), h('span', {}, label))));

const riderSelect = h('select', { class: 'rider-select', title: 'Active rider', onchange: e => store.setActiveRider(e.target.value) });
function renderRiders() {
  riderSelect.replaceChildren(...store.state.riders.map(r => h('option', { value: r.id }, `${r.name} · ${r.ftp} W`)));
  riderSelect.value = store.rider.id;
}
renderRiders();
store.on('change', renderRiders);

document.getElementById('top').replaceChildren(
  h('a', { class: 'brand', href: '#/ride' }, h('span', { class: 'brand-mark' }), 'ERG'),
  nav,
  h('div', { class: 'top-right' }, devicePills(app), riderSelect));

let cleanup = null;
function render() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [route = 'ride', id] = path.split('/');
  const mount = ROUTES[route] ?? mountRide;
  cleanup?.();
  cleanup = null;
  nav.querySelectorAll('a').forEach(a => a.classList.toggle('active', a.dataset.route === (ROUTES[route] ? route : 'ride')));
  document.body.classList.toggle('riding', !!app.session && route === 'ride');
  // Fresh container per render: a slow async mount of a previous page then writes into a
  // detached element instead of overwriting the page that is now shown.
  const host = document.createElement('div');
  viewEl.replaceChildren(host);
  const result = mount(host, app, { id: id ? decodeURIComponent(id) : null, query: new URLSearchParams(query) });
  if (typeof result === 'function') cleanup = result;
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);
// Re-render the current page when the active rider changes (FTP affects previews).
let lastRiderKey = JSON.stringify(store.rider);
store.on('change', () => {
  const key = JSON.stringify(store.rider);
  if (key === lastRiderKey) return;
  lastRiderKey = key;
  if (!app.session && /^#\/(ride|workouts|progress)?$/.test(location.hash || '#/')) render();
});

// ---------------------------------------------------------------- startup
async function recoverDraft() {
  const draft = await db.getDraft().catch(() => null);
  if (!draft?.rec?.s?.t?.length) return;
  const banner = h('div', { class: 'recover' },
    h('span', {}, `Unsaved ride found: ${draft.meta.name} (${Math.round(draft.rec.s.t.length / 60)} min).`),
    h('button', {
      class: 'btn small primary', onclick: () => guard(async () => {
        const ride = buildRide(Recorder.from(draft.rec), draft.meta);
        await db.saveRide(ride);
        await db.clearDraft();
        banner.remove();
        toast('Ride recovered');
        app.navigate(`#/history/${ride.id}`);
      }),
    }, 'Save it'),
    h('button', { class: 'btn small ghost', onclick: () => guard(async () => { await db.clearDraft(); banner.remove(); }) }, 'Discard'));
  document.body.prepend(banner);
}

render();
recoverDraft();
devices.reconnectRemembered();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW registration failed', e));
}

window.ergApp = app; // handy for debugging in the console
