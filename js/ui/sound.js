// Short beeps for interval changes. The AudioContext must be created from a user gesture.
let ctx = null;

export function initAudio() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { ctx = null; }
}

const SOUNDS = { tick: [880, 0.08], go: [1320, 0.3], start: [660, 0.2], end: [520, 0.6] };

export function beep(kind = 'tick') {
  if (!ctx) return;
  const [freq, dur] = SOUNDS[kind] || SOUNDS.tick;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.35, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}
