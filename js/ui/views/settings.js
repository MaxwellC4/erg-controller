// Riders (FTP per person), preferences, backup.
import { h, guard, toast } from '../dom.js';
import { uid, RIDER_DEFAULTS, BODY_DEFAULTS } from '../../core/store.js';
import { getVo2History } from '../../analysis/vo2service.js';
import { download } from '../../core/format.js';
import { makeBackup, parseBackup } from '../../core/backup.js';

export function mountSettings(root, app) {
  const { store } = app;

  const riderRow = r => {
    const active = r.id === store.state.activeRiderId;
    const field = (key, label, type = 'number') => h('label', { class: 'field' }, h('span', {}, label),
      h('input', {
        type, value: r[key] ?? '', min: type === 'number' ? 0 : null, step: key === 'weight' ? '0.1' : null,
        onchange: e => {
          const raw = e.target.value.trim();
          const v = type === 'number'
            ? (raw === '' ? null : (key === 'weight' ? Math.round(+raw * 10) / 10 : Math.round(+raw)))
            : raw;
          const latest = store.state.riders.find(x => x.id === r.id) ?? r; // never save a stale copy
          const fail = msg => { toast(msg, 'error'); e.target.value = latest[key] ?? ''; };
          if (key === 'ftp' && (!v || v < 50)) return fail('FTP must be at least 50 W');
          if (key === 'weight' && v != null && (!Number.isFinite(v) || v < 20 || v > 250)) return fail('Weight must be between 20 and 250 kg');
          const effRest = latest.hrRest || BODY_DEFAULTS.hrRest;
          const effMax = latest.maxHr || BODY_DEFAULTS.maxHr;
          if (key === 'maxHr' && v != null) {
            if (!Number.isFinite(v) || v < 100 || v > 240) return fail('Max HR must be between 100 and 240 bpm');
            if (v <= effRest) return fail(`Max HR must be above resting HR (${effRest} bpm)`);
            if (latest.lthr && v < latest.lthr) return fail(`Max HR must be at least LTHR (${latest.lthr} bpm)`);
          }
          if (key === 'hrRest' && v != null) {
            if (!Number.isFinite(v) || v < 25 || v > 120) return fail('Resting HR must be between 25 and 120 bpm');
            if (v >= effMax) return fail(`Resting HR must be below max HR (${effMax} bpm)`);
            if (latest.lthr && v >= latest.lthr) return fail(`Resting HR must be below LTHR (${latest.lthr} bpm)`);
          }
          if (key === 'lthr' && v != null) {
            if (!Number.isFinite(v) || v <= effRest || v > effMax) return fail(`LTHR must be between ${effRest + 1} and ${effMax} bpm`);
          }
          store.upsertRider({ ...latest, [key]: v });
          toast('Saved');
          // Weight and heart-rate limits feed the VO2max estimate: recompute this rider's history.
          if (['weight', 'maxHr', 'hrRest'].includes(key)) {
            const updated = store.state.riders.find(x => x.id === r.id);
            getVo2History(app.db, updated).then(items => {
              if (items.some(i => i.est != null)) toast('Saved · VO2max history recalculated');
            }).catch(err => console.warn('VO2max recompute failed', err));
          }
        },
      }));
    return h('div', { class: `card rider ${active ? 'active' : ''}` },
      h('div', { class: 'rider-fields' },
        field('name', 'Name', 'text'), field('ftp', 'FTP (W)'), field('maxHr', 'Max HR'), field('hrRest', 'Resting HR'), field('weight', 'Weight (kg)')),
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
      e.target.value = '';
      if (!f) return;
      const { settings, rides } = parseBackup(JSON.parse(await f.text())); // validate everything first
      if (!confirm(`Restore riders, workouts and settings from this backup${rides.length ? ` and merge ${rides.length} rides into your history` : ''}? Current riders, workouts and settings are replaced; existing rides are kept.`)) return;
      if (rides.length) await app.db.importRides(rides);
      store.importBackup(settings);
      toast(`Backup restored${rides.length ? ` · ${rides.length} rides merged` : ''}`);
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
            store.upsertRider({ id: uid(), name: 'New rider', ftp: 200, ...RIDER_DEFAULTS, ...BODY_DEFAULTS });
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
        h('p', { class: 'muted' }, 'Everything in one file: riders, workouts, settings and your full ride history (including manual activities). Browser storage can be cleared, so export now and then. Importing on another device (e.g. laptop ↔ phone) merges rides by id, so importing twice never duplicates.'),
        h('div', { class: 'row' },
          h('button', {
            class: 'btn', onclick: () => guard(async () => {
              const rides = await app.db.exportRides();
              const stamp = new Date().toISOString().slice(0, 10);
              download(`erg-controller-backup-${stamp}.json`, JSON.stringify(makeBackup(store.exportBackup(), rides)), 'application/json');
              toast(`Exported settings and ${rides.length} rides`);
            }),
          }, 'Export backup'),
          h('button', { class: 'btn', onclick: () => importInput.click() }, 'Import backup'),
          importInput)),
      h('p', { class: 'muted small' }, 'Keyboard during a ride: Space = start/pause, ↑/↓ = harder/easier, ←/→ = previous/next interval.')));
  }

  render();
}
