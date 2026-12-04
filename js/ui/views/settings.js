// Riders (FTP per person), preferences, backup.
import { h, guard, toast } from '../dom.js';
import { uid, RIDER_DEFAULTS } from '../../core/store.js';
import { download } from '../../core/format.js';

export function mountSettings(root, app) {
  const { store } = app;

  const riderRow = r => {
    const active = r.id === store.state.activeRiderId;
    const field = (key, label, type = 'number') => h('label', { class: 'field' }, h('span', {}, label),
      h('input', {
        type, value: r[key] ?? '', min: type === 'number' ? 0 : null,
        onchange: e => {
          const raw = e.target.value.trim();
          const v = type === 'number' ? (raw === '' ? null : Math.round(+raw)) : raw;
          const latest = store.state.riders.find(x => x.id === r.id) ?? r; // never save a stale copy
          if (key === 'ftp' && (!v || v < 50)) { toast('FTP must be at least 50 W', 'error'); e.target.value = latest.ftp; return; }
          store.upsertRider({ ...latest, [key]: v });
          toast('Saved');
        },
      }));
    return h('div', { class: `card rider ${active ? 'active' : ''}` },
      h('div', { class: 'rider-fields' },
        field('name', 'Name', 'text'), field('ftp', 'FTP (W)'), field('maxHr', 'Max HR'), field('weight', 'Weight (kg)')),
      h('div', { class: 'muted small' }, 'Training load'),
      h('div', { class: 'rider-fields' },
        field('lthr', 'LTHR (bpm)'), field('weeklyTssTarget', 'Weekly TSS target'),
        field('initialCtl', 'Starting CTL'), field('initialAtl', 'Starting ATL')),
      h('div', { class: 'row' },
        active ? h('span', { class: 'badge' }, 'Active rider')
          : h('button', { class: 'btn small', onclick: () => { store.setActiveRider(r.id); render(); } }, 'Make active'),
        store.state.riders.length > 1 ? h('button', {
          class: 'btn small ghost danger', onclick: () => {
            if (confirm(`Delete rider ${r.name}?`)) { store.deleteRider(r.id); render(); }
          },
        }, 'Delete') : null));
  };

  const toggle = (key, label, hint) => h('label', { class: 'toggle' },
    h('input', { type: 'checkbox', checked: !!store.settings[key], onchange: e => store.update(s => { s.settings[key] = e.target.checked; }) }),
    h('span', {}, label, hint ? h('span', { class: 'muted small' }, ` – ${hint}`) : null));

  const num = (key, label, min, max) => h('label', { class: 'field inline' }, h('span', {}, label),
    h('input', {
      type: 'number', min, max, value: store.settings[key],
      onchange: e => store.update(s => { s.settings[key] = Math.min(max, Math.max(min, +e.target.value || min)); }),
    }));

  const importInput = h('input', {
    type: 'file', accept: '.json', style: { display: 'none' },
    onchange: e => guard(async () => {
      const f = e.target.files[0];
      if (!f) return;
      store.importBackup(JSON.parse(await f.text()));
      toast('Backup restored');
      render();
    }),
  });

  function render() {
    root.replaceChildren(h('div', { class: 'page' },
      h('h1', {}, 'Settings'),
      h('div', { class: 'page-head' },
        h('h2', { class: 'section' }, 'Riders'),
        h('button', {
          class: 'btn small', onclick: () => {
            store.upsertRider({ id: uid(), name: 'New rider', ftp: 200, maxHr: 185, weight: 70, ...RIDER_DEFAULTS });
            render();
          },
        }, 'Add rider')),
      store.state.riders.map(riderRow),
      h('h2', { class: 'section' }, 'Ride'),
      h('div', { class: 'card prefs' },
        toggle('autoStart', 'Auto start', 'start the clock when you start pedaling'),
        toggle('autoPause', 'Auto pause', 'pause when you stop pedaling for 3 s'),
        toggle('beeps', 'Interval beeps', 'countdown before each interval change'),
        num('intensityStep', 'Intensity step (%)', 1, 10),
        num('wattsStep', 'Free ride ERG step (W)', 1, 50),
        num('smoothing', 'Power display smoothing (s)', 1, 10)),
      h('h2', { class: 'section' }, 'Backup'),
      h('div', { class: 'card' },
        h('p', { class: 'muted' }, 'Riders, workouts and settings. Use this to move your setup to another device. Ride history stays on this device; export rides as .FIT from History.'),
        h('div', { class: 'row' },
          h('button', { class: 'btn', onclick: () => download('erg-controller-backup.json', JSON.stringify(store.exportBackup(), null, 2), 'application/json') }, 'Export backup'),
          h('button', { class: 'btn', onclick: () => importInput.click() }, 'Import backup'),
          importInput)),
      h('p', { class: 'muted small' }, 'Keyboard during a ride: Space = start/pause, ↑/↓ = harder/easier, ←/→ = previous/next interval.')));
  }

  render();
}
