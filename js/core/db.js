// IndexedDB storage for ride history. Ride summaries and the (large) sample
// arrays are kept in separate stores so the history list loads quickly.
const DB_NAME = 'ergc';
const DB_VERSION = 1;
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const rq = indexedDB.open(DB_NAME, DB_VERSION);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains('rides')) db.createObjectStore('rides', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('samples')) db.createObjectStore('samples', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    rq.onsuccess = () => resolve(rq.result);
    rq.onerror = () => { dbPromise = null; reject(rq.error); };
  });
  return dbPromise;
}

const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = t => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = t.onabort = () => rej(t.error); });

// Rides saved before the training-load features lack these fields; fill defaults on read
// so no stored data has to be rewritten.
//   source:    'recorded' (from the trainer) | 'manual' (entered by hand, no samples)
//   tssSource: 'power' | 'hr-estimate' | 'manual'
export const normalizeRide = r => (r ? { source: 'recorded', tssSource: 'power', ...r } : r);

export async function saveRide(ride) {
  const db = await open();
  const { samples, ...summary } = ride;
  const t = db.transaction(['rides', 'samples'], 'readwrite');
  t.objectStore('rides').put(summary);
  if (samples) t.objectStore('samples').put({ id: ride.id, samples });
  else t.objectStore('samples').delete(ride.id);
  return done(t);
}

export async function listRides() {
  const db = await open();
  const all = await req(db.transaction('rides').objectStore('rides').getAll());
  return all.map(normalizeRide).sort((a, b) => b.startTime - a.startTime);
}

export async function getRide(id) {
  const db = await open();
  const t = db.transaction(['rides', 'samples']);
  const [summary, s] = await Promise.all([
    req(t.objectStore('rides').get(id)),
    req(t.objectStore('samples').get(id)),
  ]);
  return summary ? normalizeRide({ ...summary, samples: s?.samples }) : null;
}

export async function getRidesByIds(ids) {
  const unique = [...new Set(ids)];
  if (!unique.length) return [];
  const db = await open();
  const t = db.transaction(['rides', 'samples']);
  const rs = t.objectStore('rides'), ss = t.objectStore('samples');
  const entries = await Promise.all(unique.map(id => Promise.all([req(rs.get(id)), req(ss.get(id))])));
  return entries.filter(([summary]) => summary).map(([summary, s]) => normalizeRide({ ...summary, samples: s?.samples ?? null }));
}

export async function deleteRide(id) {
  const db = await open();
  const t = db.transaction(['rides', 'samples'], 'readwrite');
  t.objectStore('rides').delete(id);
  t.objectStore('samples').delete(id);
  return done(t);
}

// In-progress ride snapshot, used to recover a ride after a crash or closed tab.
export async function saveDraft(draft) {
  const db = await open();
  const t = db.transaction('kv', 'readwrite');
  t.objectStore('kv').put(draft, 'draft');
  return done(t);
}

export async function getDraft() {
  const db = await open();
  return req(db.transaction('kv').objectStore('kv').get('draft'));
}

export async function clearDraft() {
  const db = await open();
  const t = db.transaction('kv', 'readwrite');
  t.objectStore('kv').delete('draft');
  return done(t);
}

// ---- backup ----
// All rides with their samples, for the JSON backup.
export async function exportRides() {
  const db = await open();
  const t = db.transaction(['rides', 'samples']);
  const [rides, samples] = await Promise.all([req(t.objectStore('rides').getAll()), req(t.objectStore('samples').getAll())]);
  const byId = new Map(samples.map(s => [s.id, s.samples]));
  return rides.map(r => ({ ...r, samples: byId.get(r.id) ?? null }));
}

// Merge rides into the database by id (re-importing the same backup never duplicates).
export async function importRides(rides) {
  const db = await open();
  const t = db.transaction(['rides', 'samples'], 'readwrite');
  for (const ride of rides) {
    const { samples, ...summary } = normalizeRide(ride);
    t.objectStore('rides').put(summary);
    if (samples) t.objectStore('samples').put({ id: ride.id, samples });
  }
  return done(t);
}

// ---- small key/value cache (e.g. derived VO2max history) ----
export async function getKv(key) {
  const db = await open();
  return req(db.transaction('kv').objectStore('kv').get(key));
}

export async function setKv(key, value) {
  const db = await open();
  const t = db.transaction('kv', 'readwrite');
  t.objectStore('kv').put(value, key);
  return done(t);
}
