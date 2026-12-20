// Minimal FIT activity encoder (file_id, events, records, laps, session, activity).
// Output uploads to Strava, Garmin Connect, intervals.icu and TrainingPeaks.
const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z in unix seconds
const PROFILE_VERSION = 2132;

const TYPES = {
  enum:    { id: 0x00, size: 1, invalid: 0xff,       min: 0, max: 0xfe },
  uint8:   { id: 0x02, size: 1, invalid: 0xff,       min: 0, max: 0xfe },
  uint16:  { id: 0x84, size: 2, invalid: 0xffff,     min: 0, max: 0xfffe },
  uint32:  { id: 0x86, size: 4, invalid: 0xffffffff, min: 0, max: 0xfffffffe },
  uint32z: { id: 0x8c, size: 4, invalid: 0,          min: 1, max: 0xffffffff },
};

const CRC_TABLE = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401,
  0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];

export function fitCrc(bytes, crc = 0) {
  for (const b of bytes) {
    let tmp = CRC_TABLE[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[b & 0xf];
    tmp = CRC_TABLE[crc & 0xf];
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(b >> 4) & 0xf];
  }
  return crc;
}

// Message definitions: [field number, type]
const MESSAGES = {
  file_id:  { local: 0, global: 0,  fields: [[0, 'enum'], [1, 'uint16'], [2, 'uint16'], [3, 'uint32z'], [4, 'uint32']] },
  event:    { local: 1, global: 21, fields: [[253, 'uint32'], [0, 'enum'], [1, 'enum']] },
  record:   { local: 2, global: 20, fields: [[253, 'uint32'], [7, 'uint16'], [3, 'uint8'], [4, 'uint8'], [5, 'uint32'], [6, 'uint16']] },
  lap:      { local: 3, global: 19, fields: [[253, 'uint32'], [2, 'uint32'], [7, 'uint32'], [8, 'uint32'], [9, 'uint32'], [0, 'enum'], [1, 'enum'],
                                             [19, 'uint16'], [20, 'uint16'], [15, 'uint8'], [16, 'uint8'], [17, 'uint8'], [254, 'uint16']] },
  session:  { local: 4, global: 18, fields: [[253, 'uint32'], [2, 'uint32'], [7, 'uint32'], [8, 'uint32'], [9, 'uint32'], [0, 'enum'], [1, 'enum'],
                                             [5, 'enum'], [6, 'enum'], [25, 'uint16'], [26, 'uint16'], [20, 'uint16'], [21, 'uint16'],
                                             [16, 'uint8'], [17, 'uint8'], [18, 'uint8'], [34, 'uint16'], [35, 'uint16'], [36, 'uint16'],
                                             [45, 'uint16'], [254, 'uint16']] },
  activity: { local: 5, global: 34, fields: [[253, 'uint32'], [0, 'uint32'], [1, 'uint16'], [2, 'enum'], [3, 'enum'], [4, 'enum']] },
};

class FitWriter {
  constructor() { this.bytes = []; this.defined = new Set(); }

  _int(v, size) { for (let k = 0; k < size; k++) this.bytes.push(Math.floor(v / 2 ** (8 * k)) & 0xff); }

  write(name, values) {
    const msg = MESSAGES[name];
    if (!this.defined.has(name)) {
      this.defined.add(name);
      this.bytes.push(0x40 | msg.local, 0, 0); // definition header, reserved, little endian
      this._int(msg.global, 2);
      this.bytes.push(msg.fields.length);
      for (const [num, type] of msg.fields) this.bytes.push(num, TYPES[type].size, TYPES[type].id);
    }
    this.bytes.push(msg.local);
    msg.fields.forEach(([, type], k) => {
      const t = TYPES[type];
      let v = values[k];
      if (v == null || !isFinite(v)) v = t.invalid;
      else v = Math.max(t.min, Math.min(t.max, Math.round(v)));
      this._int(v, t.size);
    });
  }

  finish() {
    const data = this.bytes;
    const header = [14, 0x10, PROFILE_VERSION & 0xff, PROFILE_VERSION >> 8,
      data.length & 0xff, (data.length >> 8) & 0xff, (data.length >> 16) & 0xff, (data.length >>> 24) & 0xff,
      0x2e, 0x46, 0x49, 0x54]; // ".FIT"
    const hcrc = fitCrc(header);
    header.push(hcrc & 0xff, hcrc >> 8);
    const all = header.concat(data);
    const crc = fitCrc(all);
    all.push(crc & 0xff, crc >> 8);
    return new Uint8Array(all);
  }
}

const EVENT = { timer: 0, lap: 9, session: 8, activity: 26 };
const EVENT_TYPE = { start: 0, stop: 1, stop_all: 4 };

export function encodeFit(ride) {
  const w = new FitWriter();
  const s = ride.samples;
  const ts = unix => unix - FIT_EPOCH;
  const n = s.t.length;
  const start = ride.startTime;
  const end = n ? s.t[n - 1] : start;

  w.write('file_id', [4 /* activity */, 255 /* development */, 1, (start % 0xfffffffe) + 1, ts(start)]);

  // Records with cumulative distance, interleaved with pause/resume events.
  const events = (ride.events || []).slice().sort((a, b) => a.t - b.t);
  let e = 0, dist = 0;
  const flushEvents = upto => {
    while (e < events.length && events[e].t <= upto) {
      const ev = events[e++];
      w.write('event', [ts(ev.t), EVENT.timer, ev.type === 'start' ? EVENT_TYPE.start : EVENT_TYPE.stop_all]);
    }
  };
  for (let i = 0; i < n; i++) {
    flushEvents(s.t[i]);
    dist += (s.v[i] ?? 0) / 3.6;
    w.write('record', [ts(s.t[i]), s.p[i], s.h[i] > 0 ? s.h[i] : null, s.c[i], dist * 100, s.v[i] == null ? null : (s.v[i] / 3.6) * 1000]);
  }
  flushEvents(Infinity);
  if (events.at(-1)?.type !== 'stop') w.write('event', [ts(end), EVENT.timer, EVENT_TYPE.stop_all]);

  // Distance at each sample index for lap totals.
  const cum = [0];
  for (let i = 0; i < n; i++) cum.push(cum[i] + (s.v[i] ?? 0) / 3.6);

  ride.laps.forEach((lap, k) => {
    const st = lap.stats;
    const lapStart = s.t[lap.start], lapEnd = s.t[lap.end - 1];
    w.write('lap', [ts(lapEnd), ts(lapStart), (lapEnd - lapStart + 1) * 1000, st.time * 1000,
      (cum[lap.end] - cum[lap.start]) * 100, EVENT.lap, EVENT_TYPE.stop,
      st.avgPower, st.maxPower, st.avgHr, st.maxHr, st.avgCadence, k]);
  });

  const st = ride.stats;
  w.write('session', [ts(end), ts(start), (end - start + 1) * 1000, st.time * 1000, st.distance * 100,
    EVENT.session, EVENT_TYPE.stop, 2 /* cycling */, 6 /* indoor_cycling */, 0, ride.laps.length,
    st.avgPower, st.maxPower, st.avgHr, st.maxHr, st.avgCadence, st.np,
    st.tss == null ? null : st.tss * 10, st.if == null ? null : st.if * 1000, ride.ftp, 0]);

  w.write('activity', [ts(end), st.time * 1000, 1, 0 /* manual */, EVENT.activity, EVENT_TYPE.stop]);
  return w.finish();
}
