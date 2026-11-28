// Standard Bluetooth Heart Rate strap (Polar, Garmin HRM-Dual, Wahoo TICKR, watches broadcasting HR).
import { BleDevice } from './ble-device.js';

export const HR_SERVICE = 0x180d;
const HR_MEASUREMENT = 0x2a37;

export function parseHeartRate(dv) {
  const flags = dv.getUint8(0);
  return { hr: flags & 0x01 ? dv.getUint16(1, true) : dv.getUint8(1) };
}

export class HeartRateMonitor extends BleDevice {
  static async request() {
    const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [HR_SERVICE] }] });
    return new HeartRateMonitor(device);
  }

  constructor(device) {
    super(device, 'hr');
    this._onData = e => {
      try { this.emit('data', parseHeartRate(e.target.value)); } catch { /* malformed */ }
    };
  }

  async setup(server) {
    const svc = await server.getPrimaryService(HR_SERVICE);
    const ch = await svc.getCharacteristic(HR_MEASUREMENT);
    ch.addEventListener('characteristicvaluechanged', this._onData);
    await ch.startNotifications();
  }
}
