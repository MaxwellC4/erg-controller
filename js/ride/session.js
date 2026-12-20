// The ride engine: workout clock, target computation, trainer control,
// auto start/pause, recording, beeps and crash-recovery drafts.
//
// Modes:  'erg'   – trainer holds target watts (workout target, or manual watts in free ride)
//         'slope' – trainer simulates a gradient (resistance feel, you choose the power)
//         'free'  – flat road, no target
import { Emitter } from '../core/emitter.js';
import { clamp } from '../core/format.js';
import { expand, totalDuration, segValueAt, toWatts } from '../workout/model.js';
import { Recorder } from './recorder.js';
import { buildRide } from './stats.js';
import { beep } from '../ui/sound.js';
import { startTicker } from '../core/ticker.js';

const TICK_MS = 250;

export class RideSession extends Emitter {
  constructor({ workout, rider, devices, settings, db }) {
    super();
    this.workout = workout;
    this.rider = rider;
    this.devices = devices;
    this.settings = settings;
    this.db = db;
    this.ftp = rider.ftp;
    this.segs = workout ? expand(workout.steps) : [];
    this.total = totalDuration(this.segs);

    this.state = 'ready';          // ready | running | paused | finished
    this.pauseReason = null;       // 'manual' | 'auto'
    this.elapsed = 0;              // workout clock (s), runs only while 'running'
    this.segIndex = this.segs.length ? 0 : -1;
    this.completed = false;        // workout timeline finished, still riding
    this.bias = 1;                 // intensity multiplier (+/- buttons)
    this.mode = 'erg';
    this.manualWatts = Math.round((this.ftp * 0.6) / 5) * 5;
    this.slope = 0;

    this.recorder = new Recorder();
    this._last = performance.now();
    this._lastSec = 0;
    this._active = 0;
    this._idle = 0;
    this._sentKey = null;
    this._lastSend = 0;
    this._force = true;
    this._beeped = -1;
    this._draftAt = performance.now();
    // Worker-driven ticks keep running when the window is minimized or covered;
    // incoming sensor data also drives the clock as a second safety net.
    this._stopTicker = startTicker(() => this._tick(), TICK_MS);
    this._offData = devices.on('data', () => { if (performance.now() - this._last >= TICK_MS) this._tick(); });
  }

  get isWorkout() { return this.segs.length > 0; }
  get seg() { return this.segs[this.segIndex] ?? null; }
  get nextSeg() { return this.segs[this.segIndex + 1] ?? null; }
  get title() { return this.workout?.name ?? 'Free ride'; }
  segRemaining() { return this.seg && !this.completed ? this.seg.start + this.seg.dur - this.elapsed : null; }
  segElapsed() { return this.seg ? this.elapsed - this.seg.start : null; }

  // ---- user actions ----
  start() {
    if (this.state !== 'ready') return;
    this.recorder.begin();
    this.recorder.lap(this.seg?.label ?? null);
    this._setState('running');
    if (this.settings.beeps) beep('start');
  }

  pause(reason = 'manual') {
    if (this.state !== 'running') return;
    this.pauseReason = reason;
    this._lastSec = 0; // don't backfill the paused time on resume
    this.recorder.event('stop');
    this._setState('paused');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.pauseReason = null;
    this._idle = 0;
    this.recorder.event('start');
    this._setState('running');
  }

  toggle() {
    if (this.state === 'ready') this.start();
    else if (this.state === 'running') this.pause('manual');
    else if (this.state === 'paused') this.resume();
  }

  // Jump to next (+1) or previous (-1) segment. Going back within the first 5 s
  // of a segment goes to the previous one, otherwise restarts the current one.
  skip(dir) {
    if (!this.isWorkout) return;
    let i = this.completed ? this.segs.length : this.segIndex;
    if (dir > 0) i += 1;
    else if (this.completed || this.segElapsed() < 5) i = Math.max(0, i - 1);
    if (i >= this.segs.length) { this.elapsed = this.total; }
    else { this.elapsed = this.segs[i].start; this.completed = false; }
    this._updateSegment();
    this._force = true;
    this.emit('change');
  }

  adjust(dir) {
    if (this.mode === 'slope') this.slope = clamp(Math.round((this.slope + dir * 0.5) * 10) / 10, -10, 20);
    else if (this.usesManualWatts) this.manualWatts = clamp(this.manualWatts + dir * this.settings.wattsStep, 0, 1500);
    else this.bias = clamp(Math.round((this.bias + dir * this.settings.intensityStep / 100) * 100) / 100, 0.5, 1.5);
    this._force = true;
    this.emit('change');
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this._force = true;
    this.emit('change');
  }

  get usesManualWatts() { return this.mode === 'erg' && (!this.isWorkout || this.completed); }

  // Target power in watts (null when not in ERG or on a free segment).
  targetWatts() {
    if (this.mode !== 'erg') return null;
    if (this.usesManualWatts) return this.manualWatts;
    const s = this.seg;
    if (!s || s.unit === 'free') return null;
    const v = segValueAt(s, (this.elapsed - s.start) / s.dur);
    return Math.max(0, Math.round(toWatts(s, v, this.ftp) * this.bias));
  }

  control() {
    if (this.state !== 'running') return { type: 'free' }; // never hold ERG at zero cadence
    if (this.mode === 'slope') return { type: 'slope', slope: this.slope };
    const w = this.targetWatts();
    return w == null ? { type: 'free' } : { type: 'erg', watts: w };
  }

  // ---- end of ride ----
  meta() {
    return { name: this.title, workoutId: this.workout?.id ?? null, riderId: this.rider.id, riderName: this.rider.name, ftp: this.ftp };
  }

  async finish() {
    if (this.recorder.count < 10) {
      this._stop();
      await this.db.clearDraft().catch(() => {});
      return null;
    }
    this.pause('manual');
    this.devices.setFree();
    const ride = buildRide(this.recorder, this.meta());
    await this.db.saveRide(ride);
    this._stop();
    await this.db.clearDraft().catch(() => {});
    return ride;
  }

  async discard() {
    this._stop();
    await this.db.clearDraft().catch(() => {});
  }

  _stop() {
    this._stopTicker();
    this._offData();
    this.state = 'finished';
    this.devices.setFree();
    this.emit('state', this.state);
  }

  saveDraft() {
    if (!this.recorder.count) return;
    this.db.saveDraft({ meta: this.meta(), rec: this.recorder.toJSON() }).catch(e => console.warn('Draft save failed', e));
  }

  // ---- engine ----
  _setState(s) {
    this.state = s;
    this._force = true;
    this.emit('state', s);
  }

  _tick() {
    const now = performance.now();
    if (this.state === 'finished') return;
    // Cap protects against laptop sleep; normal throttling gaps are far below it.
    const dt = Math.min((now - this._last) / 1000, 15);
    this._last = now;
    const m = this.devices.metrics();
    const hasTrainer = !!this.devices.trainer;

    const moving = (m.cadence ?? 0) > 0 || (m.power ?? 0) > 0;
    if (moving) { this._active += dt; this._idle = 0; } else { this._idle += dt; this._active = 0; }

    if (this.state === 'ready' && this.settings.autoStart && hasTrainer && this._active >= 1.5) this.start();
    else if (this.state === 'running' && this.settings.autoPause && hasTrainer && this._idle >= 3) this.pause('auto');
    else if (this.state === 'paused' && this.pauseReason === 'auto' && this._active >= 1) this.resume();

    if (this.state === 'running') {
      this.elapsed += dt;
      this._updateSegment();
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== this._lastSec) {
        // Fill any seconds missed during a stall so the file has no holes.
        const from = this._lastSec && sec - this._lastSec <= 15 ? this._lastSec + 1 : sec;
        const sample = { ...m, target: this.targetWatts() };
        for (let t = from; t <= sec; t++) this.recorder.sample(t, sample);
        this._lastSec = sec;
      }
      this._countdown();
      if (now - this._draftAt > 30000) { this._draftAt = now; this.saveDraft(); }
    }

    this._applyControl(now);
    this.emit('tick', m);
  }

  _updateSegment() {
    if (!this.isWorkout) return;
    if (!this.completed && this.elapsed >= this.total) {
      this.completed = true;
      const last = this.segs.at(-1);
      if (last.unit !== 'free') this.manualWatts = Math.round(toWatts(last, last.to, this.ftp) * this.bias);
      if (this.state === 'running') this.recorder.lap('Extra');
      if (this.settings.beeps) beep('end');
      this.emit('complete');
      this.emit('segment', null);
      return;
    }
    if (this.completed) return;
    let i = Math.max(0, this.segIndex);
    while (i < this.segs.length - 1 && this.elapsed >= this.segs[i + 1].start) i++;
    while (i > 0 && this.elapsed < this.segs[i].start) i--;
    if (i !== this.segIndex) {
      this.segIndex = i;
      this._force = true;
      if (this.state === 'running') this.recorder.lap(this.seg.label ?? null);
      if (this.settings.beeps && this.state === 'running') beep('go');
      this.emit('segment', this.seg);
    }
  }

  _countdown() {
    const rem = this.segRemaining();
    if (!this.settings.beeps || rem == null || this.seg.dur < 15) return;
    const r = Math.ceil(rem);
    if (r >= 1 && r <= 3 && r !== this._beeped) { this._beeped = r; beep('tick'); }
    if (r > 3) this._beeped = -1;
  }

  // Send the trainer a new target only when it changes; ramps update at most 1x/second.
  _applyControl(now) {
    const c = this.control();
    const key = c.type === 'erg' ? `e${c.watts}` : c.type === 'slope' ? `s${c.slope}` : 'f';
    if (key === this._sentKey) return;
    if (!this._force && now - this._lastSend < 1000) return;
    this._sentKey = key;
    this._lastSend = now;
    this._force = false;
    if (c.type === 'erg') this.devices.setErg(c.watts);
    else if (c.type === 'slope') this.devices.setSlope(c.slope);
    else this.devices.setFree();
  }
}
