// Working out when a scheduled game starts, and the title its forum post gets.
// A game's date and time are taken as written: 12/9 @ 12am is the midnight that starts 12/9, the night of 12/8.
// A game from midnight to 12:59am still belongs to the evening before for availability (that evening's 12 react).
import { addDays, parseDate, today } from './week.mjs';

const maxAheadDays = 90;

// '9pm', '9:30pm', '930pm', '10:30 PM', '21:00', '1130', 'midnight' or 'noon', optionally followed by 'est' or 'et'.
// Returns minutes from the start of the given date (midnight, 12am, is 0), or null if it cannot be read.
// Without am or pm, 1 to 11 are taken as evening hours and 12 as midnight, since games are played at night.
export function parseTime(text) {
  const value = text.trim().toLowerCase().replace(/\s+/g, '').replace(/(est|edt|et)$/, '');
  if (value === 'midnight') return 0;
  if (value === 'noon') return 12 * 60;
  const match = /^(\d{1,2})(?::?(\d{2}))?(am|pm|a|p)?$/.exec(value);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  const suffix = match[3]?.[0];
  if (minute > 59 || hour > 23) return null;
  if (suffix && (hour === 0 || hour > 12)) return null;
  if (suffix === 'p') hour = hour === 12 ? 12 : hour + 12;
  else if (suffix === 'a') hour = hour === 12 ? 0 : hour;
  else if (hour === 12 || hour === 0) hour = 0; // 00:30 is half past midnight, as 12:30 is
  else if (hour < 12) hour += 12;
  return hour * 60 + minute;
}

// Which availability reaction covers a start time in minutes from the start of its evening's date (gameEvening):
// 0 for the 7 o'clock reaction up to 5 for 12 (midnight, 1440). A game starting part way through an hour uses
// that hour's reaction. Null outside 7pm to 12:59am.
export function slotIndex(minutes) {
  const hour = Math.floor(minutes / 60);
  return hour >= 19 && hour <= 24 ? hour - 19 : null;
}

// A link that opens Google Calendar's new-event page filled in with the game, so it can be saved from a phone.
export function googleCalendarUrl({ title, start, end, details, location }) {
  const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); // 20261213T030000Z
  const query = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: stamp(start) + '/' + stamp(end), details, location });
  return 'https://calendar.google.com/calendar/render?' + query;
}

// A calendar file (.ics) for the game. Opening one on a phone offers to add the event to its calendar app,
// with a reminder 30 minutes before. uid must be unique to the game; now is when the file was made.
export function icsEvent({ uid, title, start, end, details, location, now = new Date() }) {
  const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const text = value => value.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//availability-bot//EN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + uid,
    'DTSTAMP:' + stamp(now),
    'DTSTART:' + stamp(start),
    'DTEND:' + stamp(end),
    'SUMMARY:' + text(title),
    details ? 'DESCRIPTION:' + text(details) : null,
    location ? 'LOCATION:' + text(location) : null,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + text(title), 'TRIGGER:-PT30M', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean);
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

// Calendar files allow at most 75 bytes per line; longer lines continue on the next line after a space.
function foldLine(line) {
  const parts = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > (parts.length ? 74 : 75)) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

// How many players each /game size puts in the lineup. 6 is the most any game has.
export const teamSizes = { '5v5': 5, '5v5+': 6, '6v6': 6 };

// Splits the available players into a lineup of the given size and subs, at random.
// random(n) returns a whole number from 0 to n - 1; bot.mjs passes crypto.randomInt.
export function pickLineup(players, size, random) {
  const shuffled = [...players];
  for (let i = shuffled.length - 1; i > 0; i--) { // Fisher–Yates: every order is equally likely
    const j = random(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return { lineup: shuffled.slice(0, size), subs: shuffled.slice(size) };
}

// Which slot a reaction on an availability post stands for, so posts made by people work as well as the bot's own:
// 0 to 5 for the 7 to 12 o'clock hours, 6 for "can't make it", null for anything else.
// Understands number keycaps (7️⃣ 🔟), clock faces (🕖 to 🕛), ❌ ✖️ 🚫 ⛔, and server emojis whose name holds
// the hour as digits or a word (keycap_11, 7_, 10, seven).
export function emojiSlot({ id, name }) {
  const plain = (name ?? '').replace(/️/g, '');
  if (!id) {
    if (['❌', '✖', '🚫', '⛔'].includes(plain)) return 6;
    if (plain === '🔟') return 3;
    const keycap = /^(\d)⃣$/.exec(plain);
    if (keycap) return hourSlot(Number(keycap[1]));
    const clock = plain.codePointAt(0) - 0x1F550; // 🕐 is 1 o'clock through 🕛 at 12
    return plain.length === 2 && clock >= 0 && clock < 12 ? hourSlot(clock + 1) : null;
  }
  const digits = /(?:^|\D)(\d{1,2})(?!\d)/.exec(plain);
  if (digits) return hourSlot(Number(digits[1]));
  const words = ['seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  const word = words.findIndex(each => new RegExp('(^|[^a-z])' + each + '([^a-z]|$)', 'i').test(plain));
  return word >= 0 ? word : null;
}
const hourSlot = hour => (hour >= 7 && hour <= 12 ? hour - 7 : null);

// Whether a message's text names the given date as M/D, e.g. 'Monday 12/7' or '**12/07**'.
export function mentionsDate(text, date) {
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return new RegExp('(^|[^\\d/])0?' + month + '/0?' + day + '(?![\\d])').test(text);
}

// '9pm', '9:30pm', 'midnight', '12:30am'
export function timeLabel(minutes) {
  if (minutes === 24 * 60) return 'midnight';
  if (minutes === 12 * 60) return 'noon';
  const hour = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const shown = hour % 12 || 12;
  return shown + (minute ? ':' + String(minute).padStart(2, '0') : '') + (hour < 12 ? 'am' : 'pm');
}

function offsetMs(timezone, at) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
    .formatToParts(at).find(part => part.type === 'timeZoneName').value; // 'GMT-05:00', or 'GMT' for UTC
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) * 60000 : 0;
}

// The moment a clock time on a date happens in the given timezone, daylight saving included.
export function zonedTime(date, minutes, timezone) {
  const wall = date.getTime() + minutes * 60000;
  const guess = wall - offsetMs(timezone, new Date(wall));
  return new Date(wall - offsetMs(timezone, new Date(guess)));
}

// 'ET' for America/New_York
export function zoneLabel(timezone, at) {
  return new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'shortGeneric' })
    .formatToParts(at).find(part => part.type === 'timeZoneName').value;
}

// Reads the date and time a member typed. Throws an Error with a message for them when they are unusable.
export function resolveGame(dateText, timeText, timezone, now = new Date()) {
  const date = parseDate(dateText, today(timezone, now));
  if (!date) throw new Error('Could not read "' + dateText + '" as a date. Use 12/12, 2026-12-12 or a weekday such as friday.');
  const minutes = parseTime(timeText);
  if (minutes === null) throw new Error('Could not read "' + timeText + '" as a time. Use 9pm, 10:30pm or 12am.');
  const start = zonedTime(date, minutes, timezone);
  if (start <= now) throw new Error('That time has already passed.');
  if (start - now > maxAheadDays * 86400000) throw new Error('That game is more than ' + maxAheadDays + ' days away.');
  return { date, minutes, start, evening: gameEvening(date, minutes) };
}

// The evening a game belongs to, for reading availability: a game from midnight to 12:59am is the end of the
// evening before, at 1440 minutes and up. Returns { date, minutes }.
export function gameEvening(date, minutes) {
  return minutes < 60 ? { date: addDays(date, -1), minutes: minutes + 24 * 60 } : { date, minutes };
}

// 'NØX vs 5* 12/5 @ 10pm ET', or 'NØX vs EP (Chall) 12/5 @ 12am ET' with a note: the date and time as given.
export function gameTitle({ team, opponent, note, date, minutes, zone }) {
  const day = (date.getUTCMonth() + 1) + '/' + date.getUTCDate();
  return (team + ' vs ' + opponent + (note ? ' (' + note + ')' : '') + ' ' + day + ' @ ' + timeLabel(minutes) + ' ' + zone)
    .slice(0, 100);
}

// The date (midnight UTC, as dates are kept here) and clock minutes of a moment in the given timezone.
export function zonedParts(at, timezone) {
  const local = new Date(at.getTime() + offsetMs(timezone, at));
  return {
    date: new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate())),
    minutes: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

// A game's text (post title, event name or description) with another opponent: the words after the first "vs" up to a
// note in brackets, the date, a full stop or the end. Returns the text unchanged when it has no "vs".
export function withOpponent(text, opponent) {
  return String(text).replace(/(\bvs\.?\s+)(.+?)(?=\s+\([^()]*\)|\s+\d{1,2}\/\d{1,2}\s+@\s|\.$|$)/i, (_, vs) => vs + opponent).slice(0, 100);
}

// A game post's title with a new date and time: everything before the date (matchup, note, [TEST]) stays.
export function retitle(title, { date, minutes, zone }) {
  const base = title.replace(/ \d{1,2}\/\d{1,2} @ \S+ \S+$/, '');
  return (base + ' ' + (date.getUTCMonth() + 1) + '/' + date.getUTCDate() + ' @ ' + timeLabel(minutes) + ' ' + zone).slice(0, 100);
}
