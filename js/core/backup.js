// Full backup: riders, workouts, settings and all ride history in one JSON file.
export const BACKUP_VERSION = 2; // 1 = settings only (older exports), 2 = + rides

export function makeBackup(storePart, rides) {
  return { ...storePart, backupVersion: BACKUP_VERSION, exportedAt: new Date().toISOString(), rides };
}

// Validates a parsed backup before anything is written. Returns { settings, rides }.
export function parseBackup(obj) {
  if (!obj || obj.app !== 'erg-controller') throw new Error('Not an ERG Controller backup file');
  const rides = obj.rides ?? [];
  if (!Array.isArray(rides)) throw new Error('Backup is damaged: "rides" is not a list');
  rides.forEach((r, i) => {
    if (!r || typeof r.id !== 'string' || typeof r.startTime !== 'number' || typeof r.stats !== 'object') {
      throw new Error(`Backup is damaged: ride #${i + 1} is incomplete`);
    }
  });
  const { rides: _r, backupVersion: _v, exportedAt: _e, ...settings } = obj;
  return { settings, rides };
}
