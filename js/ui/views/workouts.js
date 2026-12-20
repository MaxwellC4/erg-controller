// Workout library and text editor with live preview.
import { h, guard, toast, stat } from '../dom.js';
import { profileSvg } from '../chart.js';
import { allWorkouts, getWorkout } from '../../workout/library.js';
import { parseWorkout } from '../../workout/parser.js';
import { importWorkoutFile } from '../../workout/importers.js';
import { expand, plannedMetrics } from '../../workout/model.js';
import { fmtDuration, fmtNum } from '../../core/format.js';
import { uid } from '../../core/store.js';
import { initAudio } from '../sound.js';

export function mountWorkouts(root, app, params) {
  if (params.id) return mountEditor(root, app, params);
  return mountList(root, app);
}

function workoutCard(w, app) {
  const ftp = app.store.rider.ftp;
  const segs = expand(w.steps);
  const pm = plannedMetrics(segs, ftp);
  return h('a', { class: 'card wcard', href: `#/workouts/${w.builtin ? 'new?from=' + w.id : w.id}` },
    h('div', { class: 'card-head' },
      h('h3', {}, w.name),
      h('span', { class: 'muted small' }, w.builtin ? 'built-in' : '')),
    profileSvg(segs, ftp, { className: 'profile mini' }),
    h('div', { class: 'muted small' }, `${fmtDuration(pm.duration)} · TSS ${fmtNum(pm.tss)} · IF ${fmtNum(pm.if, 2)}`));
}

function mountList(root, app) {
  const all = allWorkouts(app.store);
  const fileInput = h('input', {
    type: 'file', accept: '.zwo,.erg,.mrc', multiple: true, style: { display: 'none' },
    onchange: e => guard(async () => {
      const files = [...e.target.files];
      e.target.value = '';
      let n = 0;
      for (const f of files) {
        try {
          const w = importWorkoutFile(f.name, await f.text());
          app.store.upsertWorkout({ id: uid(), ...w });
          n++;
        } catch (err) { toast(`${f.name}: ${err.message}`, 'error', 6000); }
      }
      if (n) { toast(`Imported ${n} workout${n > 1 ? 's' : ''}`); mountList(root, app); }
    }),
  });

  const mine = all.filter(w => !w.builtin);
  root.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' },
      h('h1', {}, 'Workouts'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => fileInput.click() }, 'Import .zwo / .erg / .mrc'),
        h('a', { class: 'btn primary', href: '#/workouts/new' }, 'New workout'),
        fileInput)),
    h('h2', { class: 'section' }, 'My workouts'),
    mine.length ? h('div', { class: 'grid' }, mine.map(w => workoutCard(w, app)))
      : h('p', { class: 'muted' }, 'No workouts yet. Create one, copy a built-in, or import a .zwo file (TrainerDay and intervals.icu can export these).'),
    h('h2', { class: 'section' }, 'Built-in'),
    h('div', { class: 'grid' }, all.filter(w => w.builtin).map(w => workoutCard(w, app)))));
}

const HELP = `One segment per line:
  10m 45-70%           ramp 45 → 70 % FTP
  20m 90% "Sweet spot" steady, with a label
  30s 150% @100rpm     cadence target
  2m 220w              absolute watts
  5m free              no ERG
  5x [ 4m 110%, 3m 55% ]   repeats (can span lines)
  # comment`;

const TEMPLATE = `10m 45-70% "Warm-up"
4x [
  5m 105% "Hard"
  3m 55% "Easy"
]
10m 60-45% "Cool-down"`;

function mountEditor(root, app, params) {
  const { store } = app;
  const isNew = params.id === 'new';
  const from = isNew && params.query.get('from') ? getWorkout(store, params.query.get('from')) : null;
  const existing = isNew ? null : store.state.workouts.find(w => w.id === params.id);
  if (!isNew && !existing) { root.replaceChildren(h('p', {}, 'Workout not found.')); return; }

  const draft = existing
    ? { ...existing }
    : { id: uid(), name: from ? `${from.name} (copy)` : 'New workout', description: from?.description ?? '', source: from?.source ?? TEMPLATE };

  const nameIn = h('input', { type: 'text', value: draft.name, class: 'title-input', placeholder: 'Workout name' });
  const descIn = h('input', { type: 'text', value: draft.description, placeholder: 'Description (optional)' });
  const src = h('textarea', { class: 'code', spellcheck: false, rows: 14, value: draft.source });
  const preview = h('div', { class: 'preview' });
  const errorsEl = h('div', { class: 'errors' });

  let parsed = parseWorkout(draft.source);
  const render = () => {
    parsed = parseWorkout(src.value);
    const segs = expand(parsed.steps);
    const pm = plannedMetrics(segs, store.rider.ftp);
    preview.replaceChildren(
      segs.length ? profileSvg(segs, store.rider.ftp) : h('div', { class: 'empty-chart muted' }, 'Nothing to show yet'),
      h('div', { class: 'stats-row' },
        stat('Duration', fmtDuration(pm.duration)), stat('Segments', segs.length),
        stat('TSS', fmtNum(pm.tss)), stat('IF', fmtNum(pm.if, 2)), stat('kJ', fmtNum(pm.kj))));
    errorsEl.replaceChildren(...parsed.errors.map(e => h('div', {}, `Line ${e.line}: ${e.msg}`)));
  };
  let timer;
  src.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 150); });
  render();

  const collect = () => ({ id: draft.id, name: nameIn.value.trim() || 'Untitled', description: descIn.value.trim(), source: src.value });
  const save = () => {
    clearTimeout(timer);
    render();
    if (!parsed.steps.length) { toast('Workout is empty', 'error'); return false; }
    if (parsed.errors.length) { toast('Fix the errors first', 'error'); return false; }
    store.upsertWorkout(collect());
    return true;
  };

  root.replaceChildren(h('div', { class: 'page editor' },
    h('div', { class: 'page-head' },
      h('a', { class: 'btn ghost', href: '#/workouts' }, '← Workouts'),
      h('div', { class: 'row' },
        !isNew ? h('button', {
          class: 'btn ghost danger', onclick: () => {
            if (!confirm('Delete this workout?')) return;
            store.deleteWorkout(draft.id);
            app.navigate('#/workouts');
          },
        }, 'Delete') : null,
        h('button', { class: 'btn', onclick: () => { if (save()) { toast('Saved'); app.navigate('#/workouts'); } } }, 'Save'),
        h('button', {
          class: 'btn primary', onclick: () => {
            if (!save()) return;
            store.update(s => { s.lastWorkoutId = draft.id; });
            initAudio();
            app.startSession(getWorkout(store, draft.id));
          },
        }, 'Save & ride'))),
    nameIn, descIn,
    preview,
    h('div', { class: 'editor-grid' },
      h('div', {}, src, errorsEl),
      h('pre', { class: 'help muted' }, HELP))));
}
