// Reliable periodic ticks even when the window is minimized or covered.
// Chrome throttles timers of hidden pages (1/s, then ~1/min after 5 minutes),
// but timers inside a dedicated Web Worker keep running at full rate.
export function startTicker(fn, ms) {
  let worker = null;
  try {
    const src = `let t; onmessage = e => { clearInterval(t); if (e.data > 0) t = setInterval(() => postMessage(0), e.data); };`;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = () => fn();
    worker.postMessage(ms);
  } catch (e) {
    console.warn('Worker ticker unavailable, falling back to setInterval', e);
    worker = null;
  }
  const fallback = worker ? null : setInterval(fn, ms);
  return () => {
    if (worker) { worker.postMessage(0); worker.terminate(); }
    if (fallback) clearInterval(fallback);
  };
}
