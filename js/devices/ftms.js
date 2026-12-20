// Bluetooth FTMS (Fitness Machine Service) smart trainer.
// Works with Wahoo KICKR Core 2 and most trainers made since ~2019.
//
// Trainer interface (also implemented by SimTrainer):
//   events:  'data'   -> { power?, cadence?, speed?, hr? }
//            'status' -> 'connecting' | 'connected' | 'reconnecting' | 'disconnected'
//   methods: connect(), disconnect(), setErg(watts), setSlope(percent), setFree()
import { BleDevice } from './ble-device.js';

// Full 128-bit canonical UUIDs: older Web Bluetooth polyfills (e.g. Bluefy on iOS)
// fail to parse 2017+ FTMS 16-bit numeric UUIDs (0x1826 / 0x2ad2 / 0x2ad9).
export const FTMS_SERVICE = '00001826-0000-1000-8000-00805f9b34fb';
const INDOOR_BIKE_DATA = '00002ad2-0000-1000-8000-00805f9b34fb';
const CONTROL_POINT = '00002ad9-0000-1000-8000-00805f9b34fb';

const OP = { REQUEST_CONTROL: 0x00, SET_POWER: 0x05, START: 0x07, SIMULATION: 0x11, RESPONSE: 0x80 };
const RESULT = { SUCCESS: 1, NOT_SUPPORTED: 2, INVALID: 3, FAILED: 4, NOT_PERMITTED: 5 };

export function parseIndoorBikeData(dv) {
  const out = {};
  let o = 0;
  const flags = dv.getUint16(o, true); o += 2;
  if (!(flags & 0x0001)) { out.speed = dv.getUint16(o, true) / 100; o += 2; } // km/h ("More Data" bit clear)
  if (flags & 0x0002) o += 2;                                                // avg speed
  if (flags & 0x0004) { out.cadence = dv.getUint16(o, true) / 2; o += 2; }  // rpm
  if (flags & 0x0008) o += 2;                                                // avg cadence
  if (flags & 0x0010) o += 3;                                                // total distance
  if (flags & 0x0020) o += 2;                                                // resistance level
  if (flags & 0x0040) { out.power = Math.max(0, dv.getInt16(o, true)); o += 2; } // W
  if (flags & 0x0080) o += 2;                                                // avg power
  if (flags & 0x0100) o += 5;                                                // energy
  if (flags & 0x0200) { out.hr = dv.getUint8(o); o += 1; }                  // bpm
  return out;
}

function encode(cmd) {
  if (cmd.type === 'erg') {
    const w = Math.max(0, Math.min(2000, Math.round(cmd.watts)));
    return [OP.SET_POWER, w & 0xff, (w >> 8) & 0xff];
  }
  // Simulation: wind 0 m/s, grade (0.01 %), rolling resistance 0.004, wind coefficient 0.51
  const g = Math.round(cmd.slope * 100);
  return [OP.SIMULATION, 0, 0, g & 0xff, (g >> 8) & 0xff, 40, 51];
}

const sameCmd = (a, b) => a && b && a.type === b.type && a.watts === b.watts && a.slope === b.slope;

export class FtmsTrainer extends BleDevice {
  static async request() {
    // Omit unused optionalServices (e.g. 0x180a): Bluefy on iOS rejects requestDevice with error code 2.
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [FTMS_SERVICE] }],
    });
    return new FtmsTrainer(device);
  }

  constructor(device) {
    super(device, 'trainer');
    this._want = null;      // latest requested control command
    this._sent = null;      // last command the trainer accepted
    this._busy = false;
    this._controlled = false;
    this._pending = null;   // awaiting control point response
    this._onCp = e => this._handleCpResponse(e.target.value);
    this._onData = e => {
      try { this.emit('data', parseIndoorBikeData(e.target.value)); }
      catch (err) { console.warn('Bad indoor bike data packet', err); }
    };
  }

  async setup(server) {
    const svc = await server.getPrimaryService(FTMS_SERVICE);
    this.cp = await svc.getCharacteristic(CONTROL_POINT);
    this.cp.addEventListener('characteristicvaluechanged', this._onCp);
    await this.cp.startNotifications();
    const data = await svc.getCharacteristic(INDOOR_BIKE_DATA);
    data.addEventListener('characteristicvaluechanged', this._onData);
    await data.startNotifications();
    this._controlled = false;
    this._sent = null;
    await this._ensureControl();
  }

  onReady() { this._pump(); }
  onLost() {
    this._controlled = false;
    if (this._pending) {
      const p = this._pending;
      this._pending = null;
      p.reject(new Error('Trainer disconnected'));
    }
  }

  setErg(watts) { this._want = { type: 'erg', watts: Math.round(watts) }; this._pump(); }
  setSlope(pct) { this._want = { type: 'slope', slope: Math.round(pct * 10) / 10 }; this._pump(); }
  setFree() { this.setSlope(0); }

  async _ensureControl() {
    if (this._controlled) return;
    const code = await this._command([OP.REQUEST_CONTROL]);
    if (code !== RESULT.SUCCESS) throw new Error('Trainer refused control. Is another app (Zwift, Wahoo) connected to it?');
    await this._command([OP.START]).catch(() => {});
    this._controlled = true;
  }

  _command(bytes) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this._pending = null; reject(new Error(`FTMS timeout (op ${bytes[0]})`)); }, 3000);
      this._pending = {
        op: bytes[0],
        resolve: code => { clearTimeout(timer); resolve(code); },
        reject: err => { clearTimeout(timer); reject(err); },
      };
      const value = new Uint8Array(bytes);
      const write = this.cp.writeValueWithResponse ? this.cp.writeValueWithResponse(value) : this.cp.writeValue(value);
      write.catch(e => { clearTimeout(timer); this._pending = null; reject(e); });
    });
  }

  _handleCpResponse(dv) {
    if (dv.byteLength < 3 || dv.getUint8(0) !== OP.RESPONSE) return;
    const op = dv.getUint8(1), code = dv.getUint8(2);
    if (this._pending?.op === op) {
      const p = this._pending;
      this._pending = null;
      p.resolve(code);
    }
  }

  // Sends only the most recent target; older targets are dropped while a write is in flight.
  async _pump() {
    if (this._busy || this.status !== 'connected') return;
    this._busy = true;
    let refusals = 0;
    try {
      while (this._want && !sameCmd(this._want, this._sent) && this.status === 'connected') {
        const cmd = this._want;
        await this._ensureControl();
        const code = await this._command(encode(cmd));
        if (code === RESULT.NOT_PERMITTED) {
          if (refusals++ < 2) { this._controlled = false; continue; }
          throw new Error(`Trainer command not permitted (code ${code})`);
        }
        if (code === RESULT.FAILED) throw new Error(`Trainer command failed (code ${code})`);
        if (code !== RESULT.SUCCESS) console.warn('Trainer rejected command', cmd, 'code', code);
        this._sent = cmd;
      }
    } catch (e) {
      console.warn('Trainer command failed, retrying', e);
      setTimeout(() => this._pump(), 1000);
    } finally {
      this._busy = false;
    }
  }
}
