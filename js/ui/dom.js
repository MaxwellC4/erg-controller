// Tiny DOM helpers: h('div', { class: 'x', onclick }, ...children)
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof el[k] !== 'function') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}

let toastTimer;
export function toast(msg, kind = 'info', ms = 3500) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, ms);
}

// Runs an async action from a button, showing errors as a toast.
export async function guard(fn) {
  try { return await fn(); }
  catch (e) {
    if (e?.name === 'NotFoundError') return; // user closed the Bluetooth chooser
    console.error(e);
    toast(e?.message || String(e), 'error', 6000);
  }
}

export function stat(label, value) {
  return h('div', { class: 'stat' }, h('span', { class: 'stat-v' }, value), h('span', { class: 'stat-l' }, label));
}
