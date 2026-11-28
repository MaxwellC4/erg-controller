// Fake trainer for trying the app without hardware. Same interface as FtmsTrainer.
import { Emitter } from '../core/emitter.js';

export class SimTrainer extends Emitter {
  kind = 'trainer';
  name = 'Simulator';
  id = 'sim';
  status = 'disconnected';
  simulated = true;
  pedaling = true;

  #mode = { type: 'slope', slope: 0 };
  #power = 0;
  #cadence = 0;
  #hr = 70;
  #timer = null;

  async connect() {
    this.status = 'connected';
    this.emit('status', this.status);
    this.#timer = setInterval(() => this.#step(), 250);
  }

  disconnect() {
    clearInterval(this.#timer);
    this.status = 'disconnected';
    this.emit('status', this.status);
  }

  setErg(watts) { this.#mode = { type: 'erg', watts }; }
  setSlope(slope) { this.#mode = { type: 'slope', slope }; }
  setFree() { this.setSlope(0); }

  #step() {
    const cadTarget = this.pedaling ? 88 + Math.sin(Date.now() / 9000) * 4 : 0;
    this.#cadence += (cadTarget - this.#cadence) * 0.3;
    if (!this.pedaling && this.#cadence < 25) this.#cadence = 0;
    let target = 0;
    if (this.pedaling) target = this.#mode.type === 'erg' ? this.#mode.watts : Math.max(0, 140 + this.#mode.slope * 28);
    this.#power += (target - this.#power) * 0.22;
    const power = this.pedaling ? Math.max(0, this.#power + (Math.random() - 0.5) * 14) : 0;
    this.#hr += ((62 + power * 0.42) - this.#hr) * 0.006;
    const speedMs = Math.cbrt(power / 0.19);
    this.emit('data', {
      power: Math.round(power),
      cadence: Math.round(this.#cadence),
      hr: Math.round(this.#hr),
      speed: Math.round(speedMs * 3.6 * 10) / 10,
    });
  }
}
