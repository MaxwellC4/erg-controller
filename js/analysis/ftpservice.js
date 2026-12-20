// FTP status per rider: HR-based FTP series (from the VO2max history), best-efforts eFTP and
// the "FTP may have changed" notice. Best efforts per ride are cached in IndexedDB.
import { getVo2History, vo2Params } from './vo2service.js';
import { bestEfforts, hrFtpSeries, eftpAt, ftpNotice, FTP_ALGO_VERSION } from './ftp.js';

export const ftpParams = r => ({ ...vo2Params(r), lthr: r.lthr || null, ftp: r.ftp });

async function getEfforts(db, rider) {
  const summaries = (await db.listRides()).filter(r => r.riderId === rider.id && r.source !== 'manual');
  const key = `efforts:${rider.id}`;
  const cached = (await db.getKv(key)) ?? {};
  const byId = cached.v === FTP_ALGO_VERSION ? { ...cached.byId } : {};
  const missing = summaries.filter(r => !byId[r.id]);
  if (missing.length) {
    const needIds = missing.map(r => r.id);
    const loaded = db.getRidesByIds ? await db.getRidesByIds(needIds) : (await db.exportRides()).filter(r => new Set(needIds).has(r.id));
    for (const r of loaded) {
      byId[r.id] = r.samples?.p?.length ? bestEfforts(r.samples, r.laps) : [];
    }
  }
  const ids = new Set(summaries.map(r => r.id));
  for (const id of Object.keys(byId)) if (!ids.has(id)) delete byId[id];
  if (missing.length || Object.keys(byId).length !== Object.keys(cached.byId ?? {}).length) {
    await db.setKv(key, { v: FTP_ALGO_VERSION, byId });
  }
  return summaries.map(r => ({ rideId: r.id, time: r.startTime, efforts: byId[r.id] ?? [] })).sort((x, y) => x.time - y.time);
}

// Returns { params, hr: [...per ride], efforts: [...per ride], eftp (current), notice, dismissed }.
export async function getFtpStatus(db, rider) {
  const params = ftpParams(rider);
  const [vo2, efforts] = await Promise.all([getVo2History(db, rider), getEfforts(db, rider)]);
  const hr = hrFtpSeries(vo2, params);
  const now = Math.floor(Date.now() / 1000);
  const eftp = eftpAt(efforts, now, params);
  let notice = ftpNotice({ ftp: rider.ftp, hrSeries: hr, eftp });
  // Dismissed notices stay hidden until FTP changes or the estimate moves another 3 %.
  const dismissed = await db.getKv(`ftpnotice:${rider.id}`);
  if (notice && dismissed && dismissed.ftp === rider.ftp && Math.abs(notice.estimate - dismissed.estimate) < 0.03 * rider.ftp) notice = null;
  return { params, hr, efforts, eftp, notice };
}

export const dismissFtpNotice = (db, rider, notice) =>
  db.setKv(`ftpnotice:${rider.id}`, { ftp: rider.ftp, estimate: notice.estimate, at: Date.now() });
