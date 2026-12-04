// Calendar helpers. Activities are assigned to days in Europe/Berlin local time.
// Days are handled as 'YYYY-MM-DD' strings and as integer day numbers (days since 1970-01-01).
export const TIME_ZONE = 'Europe/Berlin';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

export const localDay = unixSec => dayFmt.format(new Date(unixSec * 1000));

export function dayNum(day) {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

export const dayStr = n => new Date(n * 86400000).toISOString().slice(0, 10);

// Monday of the week containing the day (as day number).
export function weekStart(n) {
  const dow = new Date(n * 86400000).getUTCDay(); // 0 = Sunday
  return n - ((dow + 6) % 7);
}

export const today = () => localDay(Date.now() / 1000);

const wallFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

// Berlin wall-clock time of a unix timestamp, expressed as if it were UTC (to measure the offset).
function wallAsUtc(unixSec) {
  const p = Object.fromEntries(wallFmt.formatToParts(new Date(unixSec * 1000)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) / 1000;
}

// 'YYYY-MM-DD' + 'HH:MM' in Berlin local time -> unix seconds (handles CET/CEST).
export function berlinToUnix(day, time = '12:00') {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm) / 1000;
  let t = guess - (wallAsUtc(guess) - guess);
  t = guess - (wallAsUtc(t) - t); // second pass for times near a DST switch
  return t;
}

// unix seconds -> 'HH:MM' Berlin
export function localTime(unixSec) {
  const p = Object.fromEntries(wallFmt.formatToParts(new Date(unixSec * 1000)).map(x => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
}
