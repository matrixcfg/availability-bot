// Which days the availability posts cover. Calendar dates are held as UTC midnights so adding days never crosses a DST change.
// Availability always goes up as whole weeks, Monday to Sunday.

const dayMs = 86400000;
const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export const addDays = (date, days) => new Date(date.getTime() + days * dayMs);

// When the weeks turn over, in the configured timezone: next week goes up on Saturday at noon,
// and last week comes down on Monday at noon (after any Sunday midnight game is over).
const postDay = 6; // Saturday
const postHour = 12;
const clearHour = 12; // on Monday

// Today's date in the given timezone.
export function today(timezone, now = new Date()) {
  return new Date(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now) + 'T00:00:00Z');
}

// The hour of the day (0 to 23) in the given timezone.
function hourIn(timezone, now) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', hourCycle: 'h23' }).format(now));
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

// The Monday of the week a date is in.
export function mondayOf(date) {
  return addDays(date, -((date.getUTCDay() + 6) % 7));
}

// The seven days of the week starting on the given Monday.
export function weekDays(monday) {
  return Array.from({ length: 7 }, (_, offset) => addDays(monday, offset));
}

// 'Monday 12/7 to Sunday 12/13'
export function weekText(monday) {
  return heading(monday) + ' to ' + heading(addDays(monday, 6));
}

// The week /availability posts when run by hand: this week on a Monday, otherwise the coming one.
export function comingWeek(timezone, now = new Date()) {
  const first = today(timezone, now);
  return first.getUTCDay() === 1 ? first : mondayOf(addDays(first, 7));
}

// What each availability channel should hold right now. Returns { weeks, keepFrom }:
//   weeks:    the Mondays of the weeks that should be up. This week from Monday to Friday, and next week
//             from Saturday noon (so Saturday morning only keeps what is already there).
//   keepFrom: the Monday of the oldest week to keep. Last week stays until Monday noon.
export function rotation(timezone, now = new Date()) {
  const first = today(timezone, now);
  const weekday = first.getUTCDay();
  const hour = hourIn(timezone, now);
  const thisWeek = mondayOf(first);
  const weeks = [];
  if (weekday >= 1 && weekday <= 5) weeks.push(thisWeek);
  if ((weekday === postDay && hour >= postHour) || weekday === 0) weeks.push(addDays(thisWeek, 7));
  const keepFrom = weekday === 1 && hour < clearHour ? addDays(thisWeek, -7) : thisWeek;
  return { weeks, keepFrom };
}

// When players who have not reacted get a nudge: Sunday from 6pm for the coming week (up since Saturday noon),
// and Wednesday from 6pm for the week under way. Returns { monday, kind } while one is due that day, else null.
// kind ('sunday' or 'wednesday') tells the two apart, so each is sent once.
const nudgeHour = 18;
export function nudgeDue(timezone, now = new Date()) {
  const first = today(timezone, now);
  if (hourIn(timezone, now) < nudgeHour) return null;
  if (first.getUTCDay() === 0) return { monday: addDays(first, 1), kind: 'sunday' };
  if (first.getUTCDay() === 3) return { monday: mondayOf(first), kind: 'wednesday' };
  return null;
}

// The day a bot day post is for, from its text ('## Monday 12/7'), or null for any other message.
export function readHeading(content, reference) {
  const match = /^## [A-Za-z]+day (\d{1,2}\/\d{1,2})$/.exec(content.trim());
  return match ? parseDate(match[1], reference) : null;
}
