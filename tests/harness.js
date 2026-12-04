// Minimal test runner for the browser (no Node needed). Open tests/index.html.
const results = [];
let current = '';

export function describe(name, fn) { current = name; fn(); current = ''; }

export function test(name, fn) {
  try { fn(); results.push({ name: `${current} › ${name}`, ok: true }); }
  catch (e) { results.push({ name: `${current} › ${name}`, ok: false, err: e.message }); }
}

export function eq(actual, expected, msg = '') {
  if (actual !== expected) throw new Error(`${msg} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

export function near(actual, expected, msg = '', eps = 1e-5) {
  if (typeof actual !== 'number' || Math.abs(actual - expected) > eps) throw new Error(`${msg} expected ≈${expected}, got ${actual}`);
}

export function report() {
  const failed = results.filter(r => !r.ok);
  const el = document.getElementById('out');
  el.innerHTML = `<h1 class="${failed.length ? 'fail' : 'pass'}">${results.length - failed.length}/${results.length} passed</h1>` +
    results.map(r => `<div class="${r.ok ? 'pass' : 'fail'}">${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : ' — ' + r.err}</div>`).join('');
  window.testResults = { passed: results.length - failed.length, failed: failed.length, failures: failed };
}
