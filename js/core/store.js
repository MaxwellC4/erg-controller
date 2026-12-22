// Persistent app state (riders, user workouts, settings) in localStorage.
// Ride history lives in IndexedDB (see db.js) because it is much larger.
import { Emitter } from './emitter.js';

const KEY = 'ergc.state';
const SCHEMA = 3;

// Per-rider training-load fields (added in schema 2).
export const RIDER_DEFAULTS = { lthr: null, initialCtl: 0, initialAtl: 0, weeklyTssTarget: null, hrRest: 55 };
// Body/HR defaults used for VO2max (schema 3); existing values are never overwritten.
export const BODY_DEFAULTS = { weight: 73, maxHr: 195, hrRest: 55 };

export const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);

export const DEFAULT_SETTINGS = {
  autoStart: true,      // start the timer when you start pedaling
  autoPause: true,      // pause after ~3 s without pedaling
  beeps: true,          // countdown beeps before interval changes
  intensityStep: 1,     // % per +/- press during a workout
  wattsStep: 5,         // W per +/- press in free ride ERG
  smoothing: 3,         // seconds of power averaging on the display
  coach: false,         // workout suggestions on the Progress page
  coachDays: 4,         // training days per week
  coachHard: 2,         // hard sessions per week
};

function defaults() {
  const rider = { id: uid(), name: 'Me', ftp: 250, ...RIDER_DEFAULTS, ...BODY_DEFAULTS };
  return {
    schema: SCHEMA,
    riders: [rider],
    activeRiderId: rider.id,
    workouts: [],          // user workouts: { id, name, description, source }
    lastWorkoutId: null,
    settings: { ...DEFAULT_SETTINGS },
    devices: {},           // remembered Bluetooth device ids: { trainer, hr }
  };
}

// Upgrade older saved state. Add a step here whenever SCHEMA is bumped.
export function migrate(saved) {
  const d = defaults();
  const s = { ...d, ...saved, settings: { ...d.settings, ...(saved.settings || {}) } };
  if (!Array.isArray(s.riders) || !s.riders.length) { s.riders = d.riders; s.activeRiderId = d.activeRiderId; }
  // 1 -> 2: riders gain LTHR, initial CTL/ATL and weekly TSS target.
  if ((saved.schema ?? 1) < 2) s.riders = s.riders.map(r => ({ ...RIDER_DEFAULTS, ...r }));
  // 2 -> 3: resting HR for VO2max; fill missing weight / max HR with the VO2max defaults.
  if ((saved.schema ?? 1) < 3) s.riders = s.riders.map(r => ({ ...r, weight: r.weight || BODY_DEFAULTS.weight, maxHr: r.maxHr || BODY_DEFAULTS.maxHr, hrRest: r.hrRest || BODY_DEFAULTS.hrRest }));
  s.schema = SCHEMA;
  return s;
}

export class Store extends Emitter {
  constructor() {
    super();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* corrupt or blocked */ }
    this.state = saved ? migrate(saved) : defaults();
  }

  get rider() {
    return this.state.riders.find(r => r.id === this.state.activeRiderId) ?? this.state.riders[0];
  }

  get settings() { return this.state.settings; }

  update(fn) {
    fn(this.state);
    this.save();
    this.emit('change', this.state);
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.state)); }
    catch (e) { console.error('Could not save state', e); }
  }

  // ---- riders ----
  upsertRider(rider) {
    this.update(s => {
      const i = s.riders.findIndex(r => r.id === rider.id);
      if (i >= 0) s.riders[i] = rider; else s.riders.push(rider);
    });
  }

  deleteRider(id) {
    this.update(s => {
      if (s.riders.length <= 1) return;
      s.riders = s.riders.filter(r => r.id !== id);
      if (s.activeRiderId === id) s.activeRiderId = s.riders[0].id;
    });
  }

  setActiveRider(id) { this.update(s => { s.activeRiderId = id; }); }

  // ---- workouts ----
  upsertWorkout(w) {
    this.update(s => {
      const i = s.workouts.findIndex(x => x.id === w.id);
      if (i >= 0) s.workouts[i] = w; else s.workouts.push(w);
    });
  }

  deleteWorkout(id) { this.update(s => { s.workouts = s.workouts.filter(w => w.id !== id); }); }

  // ---- backup ----
  exportBackup() {
    const { riders, activeRiderId, workouts, settings } = this.state;
    return { app: 'erg-controller', schema: SCHEMA, riders, activeRiderId, workouts, settings };
  }

  importBackup(obj) {
    if (!obj || obj.app !== 'erg-controller') throw new Error('Not an ERG Controller backup file');
    this.update(s => {
      Object.assign(s, migrate({ ...s, ...obj }));
    });
  }
}
