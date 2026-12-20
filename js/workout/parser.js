// Text format for workouts. One segment per line (or comma separated):
//
//   10m 45-70%            ramp from 45 % to 70 % FTP over 10 minutes
//   5x [ 4m 110% "Hard", 3m 55% ]   repeat block (may span several lines)
//   30s 150% @100rpm      cadence target
//   2m 200w               absolute watts
//   5m free               no ERG (free ride) segment
//   # comment
//
// Durations: 1h, 10m, 30s, 1m30s, 90sec, 4:00, 1:00:00
//
// Result: { steps, errors } where a step is
//   { type: 'seg', dur, from, to, unit: '%' | 'w' | 'free', cad?, label? }
//   { type: 'repeat', count, steps: [...] }

const TOKEN_RE = /"([^"\n]*)"|(\[)|(\])|(,)|(\n)|(#[^\n]*)|([^\s,\[\]"#]+)/g;
const DUR_RE = /^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?:in)?)?(?:(\d+(?:\.\d+)?)s(?:ec)?)?$/i;
const CLOCK_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/;
const POWER_RE = /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?(%|w)?$/i;
const CAD_RE = /^@?(\d{2,3})(?:rpm)?$/i;
const REPEAT_RE = /^(\d+)x$/i;

export function parseDuration(w) {
  let m = CLOCK_RE.exec(w);
  if (m) return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]);
  m = DUR_RE.exec(w);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Math.round((+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)));
}

function tokenize(src) {
  const toks = [];
  let line = 1;
  for (const m of src.matchAll(TOKEN_RE)) {
    if (m[5]) { toks.push({ t: 'nl', line }); line++; continue; }
    if (m[6]) continue;
    if (m[1] !== undefined) toks.push({ t: 'str', v: m[1], line });
    else if (m[2]) toks.push({ t: '[', line });
    else if (m[3]) toks.push({ t: ']', line });
    else if (m[4]) toks.push({ t: ',', line });
    else toks.push({ t: 'word', v: m[7], line });
  }
  return toks;
}

export function parseWorkout(src) {
  const toks = tokenize(src || '');
  const errors = [];
  let i = 0;
  const err = (line, msg) => errors.push({ line, msg });

  function parseList(nested, openLine) {
    const steps = [];
    while (i < toks.length) {
      const tk = toks[i];
      if (tk.t === 'nl' || tk.t === ',') { i++; continue; }
      if (tk.t === ']') {
        i++;
        if (nested) return steps;
        err(tk.line, 'Unexpected "]"');
        continue;
      }
      const item = parseItem();
      if (item) steps.push(item);
    }
    if (nested) err(openLine, 'Missing "]" to close the repeat block');
    return steps;
  }

  function parseItem() {
    const tk = toks[i];
    const rep = tk.t === 'word' && REPEAT_RE.exec(tk.v);
    if (rep) {
      i++;
      while (toks[i]?.t === 'nl') i++;
      if (toks[i]?.t !== '[') { err(tk.line, `Expected "[" after ${tk.v}`); return null; }
      i++;
      const count = +rep[1];
      const steps = parseList(true, tk.line);
      if (count < 1 || count > 100) { err(tk.line, 'Repeat count must be 1–100'); return null; }
      if (!steps.length) { err(tk.line, 'Empty repeat block'); return null; }
      return { type: 'repeat', count, steps };
    }
    // Segment: everything up to the next separator.
    const parts = [];
    while (i < toks.length && !['nl', ',', ']', '['].includes(toks[i].t)) parts.push(toks[i++]);
    if (toks[i]?.t === '[') { err(toks[i].line, 'Unexpected "[" (write e.g. "5x [ ... ]")'); i++; return null; }
    return parseSegment(parts);
  }

  function parseSegment(parts) {
    const line = parts[0].line;
    const seg = { type: 'seg', dur: null, from: null, to: null, unit: '%' };
    const label = [];
    for (const p of parts) {
      if (p.t === 'str') { label.push(p.v); continue; }
      const w = p.v;
      let m, d;
      if (seg.dur == null && (d = parseDuration(w)) != null) seg.dur = d;
      else if (/^free$/i.test(w)) seg.unit = 'free';
      else if (seg.from == null && (m = POWER_RE.exec(w))) {
        seg.from = +m[1];
        seg.to = m[2] != null ? +m[2] : +m[1];
        seg.unit = m[3]?.toLowerCase() === 'w' ? 'w' : '%';
      } else if (seg.cad == null && /^@|rpm$/i.test(w) && (m = CAD_RE.exec(w))) seg.cad = +m[1];
      else label.push(w);
    }
    if (label.length) seg.label = label.join(' ');
    if (!seg.dur) { err(line, 'Missing duration (e.g. 5m, 30s, 1h)'); return null; }
    if (seg.unit === 'free') { seg.from = seg.to = null; return seg; }
    if (seg.from == null) { err(line, 'Missing power (e.g. 65% or 200w)'); return null; }
    if (seg.unit === '%' && Math.max(seg.from, seg.to) > 400) { err(line, 'Power above 400% FTP – typo?'); return null; }
    return seg;
  }

  const steps = parseList(false, 1);
  return { steps, errors };
}

// ---- serialize back to text (used by importers) ----
export function formatDuration(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${h ? h + 'h' : ''}${m ? m + 'm' : ''}${s ? s + 's' : ''}` || '0s';
}

const num = v => +(+v).toFixed(1);

export function stepsToText(steps, indent = '') {
  return steps.map(s => {
    if (s.type === 'repeat') return `${indent}${s.count}x [\n${stepsToText(s.steps, indent + '  ')}\n${indent}]`;
    const power = s.unit === 'free' ? 'free'
      : `${num(s.from)}${s.to !== s.from ? '-' + num(s.to) : ''}${s.unit === 'w' ? 'w' : '%'}`;
    const cad = s.cad ? ` @${s.cad}rpm` : '';
    const label = s.label ? ` "${s.label.replace(/"/g, "'")}"` : '';
    return `${indent}${formatDuration(s.dur)} ${power}${cad}${label}`;
  }).join('\n');
}
