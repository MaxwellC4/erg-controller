// "Regular rides" card on the Progress page: commutes and other weekly rides that aren't recorded.
import { h, guard, toast } from './dom.js';
import { INTENSITIES, recurringTss, buildRecurring, isTimeOff } from '../analysis/recurring.js';
import { today as berlinToday, localDay } from '../analysis/dates.js';
import { uid } from '../core/store.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const dayList = days => (days.join() === '1,2,3,4,5' ? 'Mon–Fri' : days.length === 7 ? 'every day' : days.map(d => DAYS[d - 1]).join(', '));
const short = day => new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function recurringCard(app, rider, rides) {
  const today = berlinToday();
  const rules = rider.recurring ?? [];
  const timeOff = (rider.timeOff ?? []).filter(o => o.to >= today); // past ones stay stored, but aren't listed
  // Saving changes the rider, which makes the app redraw the whole Progress page.
  const save = (change, msg) => {
    const latest = app.store.state.riders.find(r => r.id === rider.id) ?? rider;
    app.store.upsertRider({ ...latest, ...change(latest) });
    toast(msg);
  };
  const formHost = h('div', {});

  function openForm(rule) {
    const own = rides.filter(r => r.riderId === rider.id).map(r => r.startTime);
    const v = rule ?? { name: 'Commute', minutes: 35, intensity: 'steady', days: [1, 2, 3, 4, 5], since: own.length ? localDay(Math.min(...own)) : today, until: null };
    const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
    const name = h('input', { type: 'text', value: v.name });
    const minutes = h('input', { type: 'number', min: 5, max: 600, value: v.minutes, oninput: () => estimate() });
    const intensity = h('select', { onchange: () => estimate() }, Object.entries(INTENSITIES).map(([k, i]) => h('option', { value: k, selected: k === v.intensity }, i.label)));
    const days = new Set(v.days);
    const dayBtns = DAYS.map((label, i) => {
      const b = h('button', {
        type: 'button', class: `seg-btn ${days.has(i + 1) ? 'active' : ''}`, 'aria-pressed': String(days.has(i + 1)),
        onclick: () => {
          if (days.has(i + 1)) days.delete(i + 1); else days.add(i + 1);
          b.classList.toggle('active', days.has(i + 1));
          b.setAttribute('aria-pressed', String(days.has(i + 1)));
          estimate();
        },
      }, label);
      return b;
    });
    const since = h('input', { type: 'date', value: v.since });
    const until = h('input', { type: 'date', value: v.until ?? '' });
    const info = h('p', { class: 'muted small' });
    const estimate = () => {
      const tss = recurringTss({ minutes: +minutes.value || 0, intensity: intensity.value });
      info.textContent = `About ${Math.round(tss)} TSS per day, ${Math.round(tss * days.size)} per week.`;
    };
    estimate();
    formHost.replaceChildren(h('div', { class: 'recurring-form' },
      h('div', { class: 'rider-fields' }, field('Name', name), field('Minutes per day (total)', minutes), field('Intensity', intensity)),
      h('div', { class: 'segmented small-seg' }, dayBtns),
      h('div', { class: 'rider-fields' }, field('Counts since', since), field('Until (optional)', until)),
      info,
      h('div', { class: 'row' },
        h('button', {
          class: 'btn primary small', onclick: () => guard(async () => {
            const item = buildRecurring({ id: rule?.id ?? uid(), name: name.value, minutes: +minutes.value, intensity: intensity.value, days: [...days], since: since.value, until: until.value });
            save(r => ({ recurring: [...(r.recurring ?? []).filter(x => x.id !== item.id), item] }), 'Regular ride saved');
          }),
        }, 'Save'),
        h('button', { class: 'btn small ghost', onclick: () => formHost.replaceChildren() }, 'Cancel'),
        rule ? h('button', {
          class: 'btn small ghost danger', onclick: () => {
            if (confirm(`Delete "${rule.name}"? Its past load is removed too. To keep it, set an end date instead.`)) save(r => ({ recurring: (r.recurring ?? []).filter(x => x.id !== rule.id) }), 'Deleted');
          },
        }, 'Delete') : null)));
  }

  function openTimeOff() {
    const from = h('input', { type: 'date', value: today });
    const to = h('input', { type: 'date', value: today });
    formHost.replaceChildren(h('div', { class: 'recurring-form' },
      h('div', { class: 'rider-fields' },
        h('label', { class: 'field' }, h('span', {}, 'First day off'), from),
        h('label', { class: 'field' }, h('span', {}, 'Last day off'), to)),
      h('div', { class: 'row' },
        h('button', {
          class: 'btn primary small', onclick: () => {
            if (!from.value || !to.value || to.value < from.value) { toast('Pick a first and last day', 'error'); return; }
            save(r => ({ timeOff: [...(r.timeOff ?? []), { from: from.value, to: to.value }] }), 'Time off saved');
          },
        }, 'Save'),
        h('button', { class: 'btn small ghost', onclick: () => formHost.replaceChildren() }, 'Cancel'))));
  }

  return h('div', { class: 'card recurring' },
    h('div', { class: 'card-head' }, h('h2', {}, 'Regular rides'),
      h('button', { class: 'btn small', onclick: () => openForm(null) }, '+ Add')),
    rules.length ? null : h('p', { class: 'muted small' }, 'Add your commute or other weekly rides once, and they count toward your load automatically.'),
    rules.map(r => h('div', { class: 'recurring-row' },
      h('div', {}, h('div', { class: 'strong' }, r.name),
        h('div', { class: 'muted small' }, `${r.minutes} min · ${dayList(r.days)} · ${Math.round(recurringTss(r))} TSS per day${r.until ? ` · until ${short(r.until)}` : ''}`)),
      h('button', { class: 'btn small ghost', onclick: () => openForm(r) }, 'Edit'))),
    timeOff.map(o => h('div', { class: 'recurring-row' },
      h('div', { class: 'small' }, `Time off: ${short(o.from)}${o.to !== o.from ? ` – ${short(o.to)}` : ''}`),
      h('button', { class: 'btn small ghost', onclick: () => save(r => ({ timeOff: (r.timeOff ?? []).filter(x => x.from !== o.from || x.to !== o.to) }), 'Time off removed') }, 'Remove'))),
    h('div', { class: 'row' },
      rules.length && !isTimeOff(rider, today) ? h('button', { class: 'btn small', onclick: () => save(r => ({ timeOff: [...(r.timeOff ?? []), { from: today, to: today }] }), 'Today is skipped') }, 'Skip today') : null,
      rules.length ? h('button', { class: 'btn small', onclick: openTimeOff }, 'Add time off') : null,
      h('a', { class: 'btn small ghost', href: '#/history/new' }, 'Add a single ride')),
    formHost,
    rules.length ? h('p', { class: 'muted small' }, 'If a day was different, add that ride by hand: a similar length replaces the regular one.') : null);
}
