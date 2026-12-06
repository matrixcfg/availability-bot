// Which days a post covers. Calendar dates are held as UTC midnights so adding days never crosses a DST change.

const dayMs = 86400000;
const maxDays = 14;
const maxAhead = 60;
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

const addDays = (date, days) => new Date(date.getTime() + days * dayMs);

// Today's date in the given timezone.
export function today(timezone, now = new Date()) {
  return new Date(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now) + 'T00:00:00Z');
}

// 'Monday 11/30'
export function heading(date) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'numeric', day: 'numeric',
  }).format(date).replace(',', '');
}

function exact(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

// Reads '12/7', '12/7/2026', '2026-12-07' or a weekday such as 'friday' or 'fri'. Returns null if it is none of those.
// A weekday is the first one on or after the reference date. A date without a year takes the year nearest the reference.
export function parseDate(text, reference) {
  const value = text.trim().toLowerCase();
  const weekday = weekdays.findIndex(name => value.length >= 3 && name.startsWith(value));
  if (weekday >= 0) return addDays(reference, (weekday - reference.getUTCDay() + 7) % 7);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value);
  if (iso) return exact(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const slashed = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(value);
  if (!slashed) return null;
  const [month, day] = [Number(slashed[1]), Number(slashed[2])];
  if (slashed[3]) return exact(Number(slashed[3]), month, day);
  const year = reference.getUTCFullYear();
  const distance = date => Math.abs(date - reference);
  return [year - 1, year, year + 1].map(each => exact(each, month, day)).filter(Boolean)
    .sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

// The days to post, as a list of dates. Throws an Error with a message for the member when the input is unusable.
//   neither given:  Monday to Sunday, starting today if it is Monday and otherwise on the coming Monday
//   start only:     seven days from start
//   start and end:  every day from start to end
export function resolveDays(startText, endText, timezone, now = new Date()) {
  const first = today(timezone, now);
  const unreadable = text => new Error('Could not read "' + text + '" as a date. Use 12/7, 2026-12-07 or a weekday such as friday.');
  let start;
  if (startText) {
    start = parseDate(startText, first);
    if (!start) throw unreadable(startText);
    if (start < first) throw new Error(heading(start) + ' has already passed.');
    if (start > addDays(first, maxAhead)) throw new Error('The start date is more than ' + maxAhead + ' days away.');
  } else {
    if (endText) throw new Error('Give a start date when you give an end date.');
    start = addDays(first, (8 - first.getUTCDay()) % 7);
  }
  let end = addDays(start, 6);
  if (endText) {
    end = parseDate(endText, start);
    if (!end) throw unreadable(endText);
    if (end < start) throw new Error('The end date is before the start date.');
  }
  const count = Math.round((end - start) / dayMs) + 1;
  if (count > maxDays) throw new Error('Pick a range of ' + maxDays + ' days or fewer.');
  return Array.from({ length: count }, (_, offset) => addDays(start, offset));
}

// How the closing line names the days (in date order): 'the week' for Monday to Sunday,
// otherwise 'Friday 12/4' or 'Friday 12/4 to Sunday 12/6'.
export function rangeText(days) {
  const week = days.length === 7 && days[0].getUTCDay() === 1 && days[6] - days[0] === 6 * dayMs;
  if (week) return 'the week';
  return days.length === 1 ? heading(days[0]) : heading(days[0]) + ' to ' + heading(days.at(-1));
}

// The day a bot day post is for, from its text ('## Monday 12/7'), or null for any other message.
export function readHeading(content, reference) {
  const match = /^## [A-Za-z]+day (\d{1,2}\/\d{1,2})$/.exec(content.trim());
  return match ? parseDate(match[1], reference) : null;
}

// Works out what /availability changes in a channel, so it only ever holds the days still to come.
//   listed: the days already posted there; wanted: the days asked for; first: today.
// Returns { post, remove, days }: the wanted days not yet up, the listed days that have passed,
// and every day up once that is done, in date order.
export function planDays(listed, wanted, first) {
  const key = date => date.getTime();
  listed = [...new Map(listed.map(day => [key(day), day])).values()];
  const up = new Set(listed.map(key));
  const post = [...new Map(wanted.filter(day => !up.has(key(day))).map(day => [key(day), day])).values()];
  const remove = listed.filter(day => day < first);
  const days = [...listed.filter(day => day >= first), ...post].sort((a, b) => a - b);
  return { post, remove, days };
}
