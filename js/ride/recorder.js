// Records 1 Hz samples in columnar arrays (compact to store), plus laps and pause events.
export class Recorder {
  constructor() {
    this.startTime = null;
    // t: unix seconds, p: power, c: cadence, h: heart rate, v: speed km/h, tg: target watts
    this.s = { t: [], p: [], c: [], h: [], v: [], tg: [] };
    this.laps = [{ index: 0, label: null }];
    this.events = [];
  }

  get count() { return this.s.t.length; }

  begin() {
    this.startTime = Math.floor(Date.now() / 1000);
    this.events.push({ t: this.startTime, type: 'start' });
  }

  sample(t, m) {
    const r = v => (v == null ? null : Math.round(v));
    this.s.t.push(t);
    this.s.p.push(r(m.power));
    this.s.c.push(r(m.cadence));
    this.s.h.push(r(m.hr));
    this.s.v.push(m.speed == null ? null : Math.round(m.speed * 10) / 10);
    this.s.tg.push(r(m.target));
  }

  lap(label = null) {
    const n = this.count;
    const last = this.laps.at(-1);
    if (n > last.index) this.laps.push({ index: n, label });
    else last.label = label;
  }

  event(type) { this.events.push({ t: Math.floor(Date.now() / 1000), type }); }

  toJSON() { return { startTime: this.startTime, s: this.s, laps: this.laps, events: this.events }; }

  static from(json) {
    return Object.assign(new Recorder(), json);
  }
}
