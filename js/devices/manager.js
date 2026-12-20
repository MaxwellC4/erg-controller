// Owns the connected trainer and HR strap and merges their data into one live
// metrics view. The rest of the app only talks to this manager.
import { Emitter } from '../core/emitter.js';
import { FtmsTrainer } from './ftms.js';
import { HeartRateMonitor } from './heartrate.js';
import { SimTrainer } from './simulator.js';

// How long a reading stays valid without a new packet. Trainers keep sending (zeros
// included) while connected, so stopping is detected from real 0 rpm / 0 W, not from
// missing data. In a background tab Chrome can deliver Bluetooth packets several
// seconds late; a short timeout made the ride auto-pause while you kept pedaling.
const STALE_MS = 15000;

export class DeviceManager extends Emitter {
  constructor(store) {
    super();
    this.store = store;
    this.trainer = null;
    this.hrMonitor = null;
    this.lastControl = { type: 'free' };
    this._v = {};          // latest values
    this._t = {};          // timestamps of latest values
    this._powerHist = [];  // [time, watts] for smoothing
  }

  get bluetoothAvailable() { return !!navigator.bluetooth; }

  async connectTrainer() {
    if (!this.bluetoothAvailable) throw new Error('This browser has no Web Bluetooth. Use Chrome or Edge.');
    const t = await FtmsTrainer.request();
    await this._attach('trainer', t);
  }

  async connectHr() {
    if (!this.bluetoothAvailable) throw new Error('This browser has no Web Bluetooth. Use Chrome or Edge.');
    const m = await HeartRateMonitor.request();
    await this._attach('hr', m);
  }

  async useSimulator() { await this._attach('trainer', new SimTrainer()); }

  disconnect(kind) {
    const dev = kind === 'trainer' ? this.trainer : this.hrMonitor;
    dev?.disconnect();
    if (kind === 'trainer') this.trainer = null; else this.hrMonitor = null;
    this.emit('status');
  }

  // Try to silently reconnect previously paired devices (Chrome permission backend permitting).
  async reconnectRemembered() {
    if (!navigator.bluetooth?.getDevices) return;
    const known = this.store.state.devices || {};
    let devices = [];
    try { devices = await navigator.bluetooth.getDevices(); } catch { return; }
    for (const d of devices) {
      const kind = d.id === known.trainer ? 'trainer' : d.id === known.hr ? 'hr' : null;
      if (!kind) continue;
      const dev = kind === 'trainer' ? new FtmsTrainer(d) : new HeartRateMonitor(d);
      this._attach(kind, dev).catch(e => console.info(`Auto-reconnect ${kind} skipped:`, e.message));
    }
  }

  async _attach(kind, dev) {
    const old = kind === 'trainer' ? this.trainer : this.hrMonitor;
    if (old && old !== dev) old.disconnect();
    if (kind === 'trainer') this.trainer = dev; else this.hrMonitor = dev;
    dev.on('status', () => this.emit('status'));
    dev.on('data', d => this._ingest(kind, d));
    this.emit('status');
    try {
      await dev.connect();
    } catch (e) {
      if (kind === 'trainer' && this.trainer === dev) this.trainer = null;
      if (kind === 'hr' && this.hrMonitor === dev) this.hrMonitor = null;
      this.emit('status');
      throw e;
    }
    if (!dev.simulated) this.store.update(s => { s.devices = { ...s.devices, [kind]: dev.id }; });
    if (kind === 'trainer') this._sendControl(this.lastControl);
  }

  _ingest(source, d) {
    const now = performance.now();
    const set = (k, v) => { this._v[k] = v; this._t[k] = now; };
    // Trainers occasionally send a single 0 W (or 0 rpm) packet mid-effort. Ignore a
    // zero for up to 2 s while the other value shows the rider is clearly still pedaling.
    const glitch = (k, other) => {
      const z = `_zero_${k}`;
      if (d[k] !== 0) { this[z] = null; return false; }
      this[z] ??= now;
      return now - this[z] < 2000 && (this._v[k] ?? 0) > 30 && (this._fresh(other) ?? 0) > 30;
    };
    if (glitch('power', 'cadence')) delete d.power;
    if (glitch('cadence', 'power')) delete d.cadence;
    if (d.power != null) {
      set('power', d.power);
      this._powerHist.push([now, d.power]);
      while (this._powerHist.length && now - this._powerHist[0][0] > 30000) this._powerHist.shift();
    }
    if (d.cadence != null) set('cadence', d.cadence);
    if (d.speed != null) set('speed', d.speed);
    if (d.hr != null && d.hr > 0) {
      // A dedicated strap wins over HR relayed by the trainer.
      const strapFresh = this._hrSource === 'hr' && now - (this._t.hr ?? 0) < STALE_MS;
      if (source === 'hr' || !strapFresh) { set('hr', d.hr); this._hrSource = source; }
    }
    this.emit('data');
  }

  _fresh(k) {
    return this._t[k] != null && performance.now() - this._t[k] < STALE_MS ? this._v[k] : null;
  }

  // Current values; null when a sensor hasn't reported recently.
  metrics() {
    return { power: this._fresh('power'), cadence: this._fresh('cadence'), hr: this._fresh('hr'), speed: this._fresh('speed') };
  }

  powerAvg(seconds) {
    const now = performance.now();
    if (this._fresh('power') == null) return null;
    const pts = this._powerHist.filter(([t]) => now - t <= seconds * 1000);
    if (!pts.length) return this._v.power;
    return pts.reduce((a, [, w]) => a + w, 0) / pts.length;
  }

  // ---- trainer control (remembered so a reconnecting trainer gets the latest target) ----
  setErg(watts) { this._sendControl({ type: 'erg', watts }); }
  setSlope(slope) { this._sendControl({ type: 'slope', slope }); }
  setFree() { this._sendControl({ type: 'free' }); }

  _sendControl(c) {
    this.lastControl = c;
    const t = this.trainer;
    if (!t) return;
    if (c.type === 'erg') t.setErg(c.watts);
    else if (c.type === 'slope') t.setSlope(c.slope);
    else t.setFree();
  }
}
