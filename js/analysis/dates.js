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
