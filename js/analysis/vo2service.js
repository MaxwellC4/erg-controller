// VO2max history per rider, derived from all recorded rides and cached in IndexedDB.
// The cache key includes the algorithm version, the rider's weight/HR settings and the
// list of rides, so a new ride, a settings change, an import or a deletion all trigger
// a full recompute (needed because each ride's drift fallback depends on earlier rides).
import { vo2History, VO2_ALGO_VERSION } from './vo2max.js';
import { BODY_DEFAULTS } from '../core/store.js';

export const vo2Params = r => ({
  weight: r.weight || BODY_DEFAULTS.weight,
  hrMax: r.maxHr || BODY_DEFAULTS.maxHr,
  hrRest: r.hrRest || BODY_DEFAULTS.hrRest,
});

const inflight = new Map();

export async function getVo2History(db, rider) {
  const summaries = (await db.listRides()).filter(r => r.riderId === rider.id && r.source !== 'manual');
  const sig = JSON.stringify([VO2_ALGO_VERSION, vo2Params(rider), summaries.map(r => r.id).sort()]);
  const key = `vo2:${rider.id}`;
  const cached = await db.getKv(key);
  if (cached?.sig === sig) return cached.items;
  if (inflight.has(sig)) return inflight.get(sig);

  const job = (async () => {
    const ids = summaries.map(r => r.id);
    const loaded = db.getRidesByIds ? await db.getRidesByIds(ids) : (await db.exportRides()).filter(r => new Set(ids).has(r.id));
    const rides = loaded.filter(r => r.samples?.p?.length);
    const items = vo2History(rides, vo2Params(rider));
    await db.setKv(key, { sig, computedAt: Date.now(), items });
    return items;
  })();
  inflight.set(sig, job);
  try { return await job; } finally { inflight.delete(sig); }
}
