// Power zones (Coggan 7, % FTP) and heart-rate zones (% LTHR or % max HR), plus hrTSS.

export const POWER_ZONES = [
  { name: 'Z1 Recovery', max: 55 },
  { name: 'Z2 Endurance', max: 75 },
  { name: 'Z3 Tempo', max: 90 },
  { name: 'Z4 Threshold', max: 105 },
  { name: 'Z5 VO2max', max: 120 },
  { name: 'Z6 Anaerobic', max: 150 },
  { name: 'Z7 Neuromuscular', max: Infinity },
];

// Coggan HR zones by % LTHR.
export const HR_ZONES_LTHR = [
  { name: 'Z1 Recovery', max: 68 },
  { name: 'Z2 Endurance', max: 83 },
  { name: 'Z3 Tempo', max: 94 },
  { name: 'Z4 Threshold', max: 105 },
  { name: 'Z5 VO2max', max: Infinity },
];

// Fallback HR zones by % max HR.
export const HR_ZONES_MAX = [
  { name: 'Z1', max: 60 },
  { name: 'Z2', max: 70 },
  { name: 'Z3', max: 80 },
  { name: 'Z4', max: 90 },
  { name: 'Z5', max: Infinity },
];

const zoneIndex = (zones, pct) => {
  const i = zones.findIndex(z => pct < z.max + 0.5);
  return i < 0 ? zones.length - 1 : i;
};

// Seconds per zone. values are 1 Hz samples; nulls are skipped.
export function timeInZones(values, ref, zones) {
  const out = zones.map(z => ({ name: z.name, seconds: 0 }));
  if (!ref) return out;
  for (const v of values) if (v != null) out[zoneIndex(zones, (v / ref) * 100)].seconds++;
  return out;
}

export const powerZoneTimes = (power, ftp) => timeInZones(power, ftp, POWER_ZONES);

export function hrZoneTimes(hr, { lthr, maxHr }) {
  return lthr ? { basis: 'LTHR', zones: timeInZones(hr, lthr, HR_ZONES_LTHR) }
    : { basis: 'max HR', zones: timeInZones(hr, maxHr, HR_ZONES_MAX) };
}

// hrTSS estimate: hours × (avgHR / LTHR)² × 100
export const hrTss = (seconds, avgHr, lthr) => (seconds / 3600) * (avgHr / lthr) ** 2 * 100;
