// Calendar dates are held as UTC midnights so adding days never crosses a DST change.

// The Monday the next post covers: today if it is Monday in the given timezone, otherwise the coming Monday.
export function weekStart(timezone, now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  const monday = new Date(today + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() + (8 - monday.getUTCDay()) % 7);
  return monday;
}

const addDays = (date, days) => new Date(date.getTime() + days * 86400000);

// ['Monday, November 23', ..., 'Sunday, November 29']
export function dayTitles(monday) {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric',
  });
  return Array.from({ length: 7 }, (_, offset) => format.format(addDays(monday, offset)));
}

// 'Nov 23 – 29', or 'Nov 30 – Dec 6' across a month boundary
export function weekRange(monday) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
    .formatRange(monday, addDays(monday, 6));
}

function offsetMs(timezone, at) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
    .formatToParts(at).find(part => part.type === 'timeZoneName').value; // 'GMT-05:00', or 'GMT' for UTC
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * 60000 : 0;
}

// Unix seconds for a clock hour on the Monday in the given timezone (19 is 7 PM, 24 is midnight).
// Discord shows <t:seconds:t> in each viewer's own timezone.
export function unixAt(monday, hour, timezone) {
  const wall = monday.getTime() + hour * 3600000;
  const guess = wall - offsetMs(timezone, new Date(wall));
  return Math.floor((wall - offsetMs(timezone, new Date(guess))) / 1000);
}

// 'ET' for America/New_York, 'PT' for America/Los_Angeles
export function zoneLabel(timezone, at) {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'shortGeneric' })
    .formatToParts(at).find(part => part.type === 'timeZoneName').value;
}
