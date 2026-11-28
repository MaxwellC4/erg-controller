// Import workouts from other apps. Each importer returns { name, description, source }.
// Supported: Zwift .zwo (TrainerDay, Zwift, intervals.icu exports), .erg / .mrc.
import { stepsToText } from './parser.js';

const pct = v => Math.round(parseFloat(v) * 1000) / 10; // 0.75 -> 75

function fromZwo(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Invalid .zwo file');
  const name = doc.querySelector('name')?.textContent?.trim() || 'Imported workout';
  const description = doc.querySelector('description')?.textContent?.trim() || '';
  const steps = [];
  const wk = doc.querySelector('workout');
  if (!wk) throw new Error('No <workout> element in file');
  for (const el of wk.children) {
    const a = n => el.getAttribute(n);
    const dur = Math.round(+a('Duration') || 0);
    const cad = a('Cadence') ? Math.round(+a('Cadence')) : undefined;
    switch (el.tagName) {
      case 'Warmup': case 'Cooldown': case 'Ramp':
        steps.push({ type: 'seg', dur, from: pct(a('PowerLow')), to: pct(a('PowerHigh')), unit: '%', cad });
        break;
      case 'SteadyState':
        steps.push({ type: 'seg', dur, from: pct(a('Power') ?? a('PowerLow')), to: pct(a('Power') ?? a('PowerHigh')), unit: '%', cad });
        break;
      case 'IntervalsT': {
        const on = { type: 'seg', dur: Math.round(+a('OnDuration')), from: pct(a('OnPower')), to: pct(a('OnPower')), unit: '%' };
        const off = { type: 'seg', dur: Math.round(+a('OffDuration')), from: pct(a('OffPower')), to: pct(a('OffPower')), unit: '%' };
        if (a('Cadence')) on.cad = Math.round(+a('Cadence'));
        steps.push({ type: 'repeat', count: Math.max(1, +a('Repeat') || 1), steps: [on, off] });
        break;
      }
      case 'FreeRide': case 'MaxEffort':
        steps.push({ type: 'seg', dur, unit: 'free', from: null, to: null });
        break;
      default:
        console.warn('Skipping unsupported ZWO element', el.tagName);
    }
  }
  return { name, description, source: stepsToText(steps.filter(s => s.type === 'repeat' || s.dur > 0)) };
}

// .erg (watts) / .mrc (% FTP): [COURSE DATA] lines of "minutes value"
function fromErgMrc(text, isPct) {
  const name = /DESCRIPTION\s*=\s*(.*)/i.exec(text)?.[1]?.trim() || 'Imported workout';
  const data = /\[COURSE DATA\]([\s\S]*?)\[END COURSE DATA\]/i.exec(text)?.[1];
  if (!data) throw new Error('No [COURSE DATA] section');
  const pts = data.trim().split(/\r?\n/).map(l => l.trim().split(/\s+/).map(Number)).filter(p => p.length >= 2 && p.every(isFinite));
  const steps = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const [t0, v0] = pts[k], [t1, v1] = pts[k + 1];
    const dur = Math.round((t1 - t0) * 60);
    if (dur > 0) steps.push({ type: 'seg', dur, from: v0, to: v1, unit: isPct ? '%' : 'w' });
  }
  return { name, description: '', source: stepsToText(steps) };
}

export function importWorkoutFile(filename, text) {
  const ext = filename.split('.').pop().toLowerCase();
  if (ext === 'zwo') return fromZwo(text);
  if (ext === 'mrc') return fromErgMrc(text, true);
  if (ext === 'erg') return fromErgMrc(text, false);
  throw new Error('Unsupported file type: .' + ext);
}
