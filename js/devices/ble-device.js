// Base class for Bluetooth LE sensors: connection status and automatic
// reconnection when the link drops mid-ride. Subclasses implement setup(server).
import { Emitter } from '../core/emitter.js';

export class BleDevice extends Emitter {
  constructor(device, kind) {
    super();
    this.device = device;
    this.kind = kind;
    this.name = device.name || kind;
    this.id = device.id;
    this.status = 'disconnected'; // connecting | connected | reconnecting | disconnected
    this._manual = false;
    this._reconnectTimer = null;
    device.addEventListener('gattserverdisconnected', () => this._onDisconnected());
  }

  _setStatus(s) {
    if (this.status === s) return;
    this.status = s;
    this.emit('status', s);
  }

  async connect() {
    this._manual = false;
    this._setStatus('connecting');
    try {
      const server = await this.device.gatt.connect();
      await this.setup(server);
      this._setStatus('connected');
      this.onReady?.();
    } catch (e) {
      this._manual = true; // don't auto-reconnect a connection that never worked
      try { this.device.gatt.disconnect(); } catch { /* ignore */ }
      this._setStatus('disconnected');
      throw e;
    }
  }

  disconnect() {
    this._manual = true;
    clearTimeout(this._reconnectTimer);
    try { this.device.gatt.disconnect(); } catch { /* ignore */ }
    this._setStatus('disconnected');
  }

  _onDisconnected() {
    this.onLost?.();
    if (this._manual) { this._setStatus('disconnected'); return; }
    this._setStatus('reconnecting');
    this._reconnect(1);
  }

  async _reconnect(attempt) {
    if (this._manual) return;
    try {
      const server = await this.device.gatt.connect();
      await this.setup(server);
      this._setStatus('connected');
      this.onReady?.();
    } catch (e) {
      console.warn(`${this.kind} reconnect attempt ${attempt} failed`, e);
      if (attempt >= 15 || this._manual) { this._setStatus('disconnected'); return; }
      this._reconnectTimer = setTimeout(() => this._reconnect(attempt + 1), Math.min(1000 * attempt, 5000));
    }
  }

  // Override in subclasses: subscribe to characteristics.
  async setup(_server) { throw new Error('not implemented'); }
}
