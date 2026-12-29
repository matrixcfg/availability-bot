import assert from 'node:assert/strict';
import test from 'node:test';
import { randomInt } from 'node:crypto';
import { retitle, zonedParts, emojiSlot, gameEvening, gameTitle, googleCalendarUrl, icsEvent, mentionsDate, parseTime, pickLineup, resolveGame, slotIndex, teamSizes, timeLabel, zoneLabel } from './game.mjs';

const zone = 'America/New_York';
const now = new Date('2026-12-05T18:00:00Z'); // Saturday December 5, 2026, 1 PM in New York

test('times are read the way the schedule writes them', () => {
  const hhmm = text => { const m = parseTime(text); return m === null ? null : Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
  assert.equal(hhmm('9pm'), '21:00');
  assert.equal(hhmm('9:30pm'), '21:30');
  assert.equal(hhmm('930pm'), '21:30');
  assert.equal(hhmm('1130pm'), '23:30');
  assert.equal(hhmm('10:30 PM est'), '22:30');
  assert.equal(hhmm('9:30'), '21:30'); // no am or pm: an evening hour
  assert.equal(hhmm('21:00'), '21:00');
  assert.equal(hhmm('Midnight'), '0:00');
  assert.equal(hhmm('12am'), '0:00');
  assert.equal(hhmm('12'), '0:00');
  assert.equal(hhmm('12:30am'), '0:30');
  assert.equal(hhmm('1am'), '1:00'); // on the date itself, not the end of its evening
  assert.equal(hhmm('10am'), '10:00');
  assert.equal(hhmm('12pm'), '12:00');
  for (const bad of ['', 'tonight', '25:00', '9:75pm', '13pm', '0am']) assert.equal(parseTime(bad), null, bad);
  assert.equal(hhmm('00:30'), '0:30');
  assert.equal(hhmm('0'), '0:00');
});

test('a start time maps to the availability reaction for its hour', () => {
  assert.deepEqual(['7pm', '9pm', '9:30pm', '11:59pm', 'midnight', '12:30am', '6:30pm', '1am'].map(text => slotIndex(gameEvening(new Date(0), parseTime(text)).minutes)),
    [0, 2, 2, 4, 5, 5, null, null]);
});

test('the lineup is filled to the team size and everyone else is a sub', () => {
  const players = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const { lineup, subs } = pickLineup(players, teamSizes['6v6'], randomInt);
  assert.equal(lineup.length, 6);
  assert.equal(subs.length, 4);
  assert.deepEqual([...lineup, ...subs].sort(), players);
  assert.deepEqual(pickLineup(['a', 'b', 'c'], 5, randomInt).subs, []);
  assert.deepEqual(pickLineup(['a', 'b', 'c'], 2, () => 0), { lineup: ['b', 'c'], subs: ['a'] });
  // Each player lands in the lineup about equally often.
  const counts = Object.fromEntries(players.map(p => [p, 0]));
  for (let run = 0; run < 5000; run++) for (const p of pickLineup(players, 6, randomInt).lineup) counts[p]++;
  for (const p of players) assert.ok(counts[p] > 2700 && counts[p] < 3300, p + ': ' + counts[p]);
});

test('the Google Calendar link carries the game in UTC', () => {
  const game = resolveGame('12/5', '10pm', zone, now);
  const url = new URL(googleCalendarUrl({
    title: 'CBL: NØX vs 5*', start: game.start, end: new Date(game.start.getTime() + 2 * 3600000),
    details: 'Lineup: https://discord.com/channels/1/2', location: 'CBL · NØX vs 5*',
  }));
  assert.equal(url.origin + url.pathname, 'https://calendar.google.com/calendar/render');
  assert.equal(url.searchParams.get('action'), 'TEMPLATE');
  assert.equal(url.searchParams.get('text'), 'CBL: NØX vs 5*');
  assert.equal(url.searchParams.get('dates'), '20261206T030000Z/20261206T050000Z');
  assert.equal(url.searchParams.get('details'), 'Lineup: https://discord.com/channels/1/2');
});

test('the calendar file holds the game, escaped and folded the way calendar apps expect', () => {
  const ics = icsEvent({
    uid: 'event-1@availability-bot', title: 'CBL: NØX vs 5*, Chall', now,
    start: new Date('2026-12-13T03:00:00Z'), end: new Date('2026-12-13T05:00:00Z'),
    details: 'Line one\nEvent: https://discord.com/events/1573814658438139976/1575999999999999999 with a long tail of text',
  });
  const lines = ics.split('\r\n');
  assert.equal(lines.at(-1), ''); // ends with a line break
  assert.ok(lines.every(line => Buffer.byteLength(line) <= 75));
  const unfolded = ics.replace(/\r\n /g, '');
  assert.match(unfolded, /^BEGIN:VCALENDAR\r\n/);
  assert.match(unfolded, /\r\nDTSTART:20261213T030000Z\r\nDTEND:20261213T050000Z\r\n/);
  assert.match(unfolded, /\r\nSUMMARY:CBL: NØX vs 5\*\\, Chall\r\n/);
  assert.match(unfolded, /\r\nDESCRIPTION:Line one\\nEvent: https:\/\/discord\.com\/events\/\d+\/\d+ with a long tail of text\r\n/);
  assert.match(unfolded, /\r\nTRIGGER:-PT30M\r\n/);
  assert.doesNotMatch(unfolded, /LOCATION/);
});

test('reactions are read as hours whoever made the post', () => {
  const slot = (name, id = null) => emojiSlot({ id, name });
  // The bot's defaults
  assert.deepEqual(['7️⃣', '8️⃣', '9️⃣', '🔟', '❌'].map(name => slot(name)), [0, 1, 2, 3, 6]);
  assert.deepEqual([slot('keycap_11', '1'), slot('keycap_12', '2')], [4, 5]);
  // Canna's server emojis
  assert.deepEqual(['7_', '8_', '9_', '10', '11', '12'].map(name => slot(name, '3')), [0, 1, 2, 3, 4, 5]);
  // Other ways people write the hours
  assert.deepEqual(['🕖', '🕛', '✖️', '🚫'].map(name => slot(name)), [0, 5, 6, 6]);
  assert.deepEqual([slot('seven', '4'), slot('Twelve', '4'), slot('num9', '4')], [0, 5, 2]);
  // Not an hour
  assert.deepEqual([slot('👍'), slot('1️⃣'), slot('🕐'), slot('FlorkHearts', '5'), slot('6', '5'), slot('100', '5')],
    [null, null, null, null, null, null]);
});

test('a post is matched to a day by its M/D date', () => {
  const day = new Date('2026-12-07T00:00:00Z');
  for (const text of ['Monday 12/7', '## Monday 12/7', '**12/07**', 'Mon 12/7 - who can play?', '12/7/2026']) {
    assert.ok(mentionsDate(text, day), text);
  }
  for (const text of ['Monday 12/17', 'Monday 2/7', '112/7', '1/12/7', 'Avail is up']) assert.ok(!mentionsDate(text, day), text);
});

test('labels round-trip', () => {
  assert.deepEqual(['9pm', '9:30pm', 'midnight', '12:30am', '1am', 'noon', '10am'].map(text => timeLabel(parseTime(text))),
    ['9pm', '9:30pm', '12am', '12:30am', '1am', 'noon', '10am']);
});

test('a game starts at the right moment, with 12am starting the date given', () => {
  const start = (date, time) => resolveGame(date, time, zone, now).start.toISOString();
  assert.equal(start('12/5', '10pm'), '2026-12-06T03:00:00.000Z');
  assert.equal(start('saturday', '11:30pm'), '2026-12-06T04:30:00.000Z');
  assert.equal(start('12/6', '12am'), '2026-12-06T05:00:00.000Z');
  assert.equal(start('12/6', 'midnight'), '2026-12-06T05:00:00.000Z');
  assert.equal(start('1/4', '9pm'), '2027-01-05T02:00:00.000Z');
  const march = new Date('2027-03-10T18:00:00Z');
  assert.equal(resolveGame('2027-03-15', '9pm', zone, march).start.toISOString(), '2027-03-16T01:00:00.000Z'); // after DST starts
});

test('unusable or past games are refused with a reason', () => {
  assert.throws(() => resolveGame('someday', '9pm', zone, now), /Could not read "someday" as a date/);
  assert.throws(() => resolveGame('12/12', 'late', zone, now), /Could not read "late" as a time/);
  assert.throws(() => resolveGame('12/5', '10am', zone, now), /already passed/);
  assert.throws(() => resolveGame('12/4', '9pm', zone, now), /already passed/);
  assert.throws(() => resolveGame('4/1', '9pm', zone, now), /more than 90 days/);
});

test('post titles follow the schedule forums', () => {
  const game = resolveGame('12/5', '10pm', zone, now);
  const title = extra => gameTitle({ team: 'NØX', opponent: '5*', ...game, zone: zoneLabel(zone, game.start), ...extra });
  assert.equal(title(), 'NØX vs 5* 12/5 @ 10pm ET');
  const midnight = resolveGame('12/6', '12am', zone, now);
  assert.equal(gameTitle({ team: 'NØX', opponent: 'EP', note: 'Chall', ...midnight, zone: 'ET' }), 'NØX vs EP (Chall) 12/6 @ 12am ET');
  assert.deepEqual(midnight.evening, { date: new Date('2026-12-05T00:00:00Z'), minutes: 1440 }); // 12/5's 12 react
  assert.equal(title({ opponent: 'x'.repeat(120) }).length, 100);
});

test('am games are on the date given: 12/7 @ 1am, asked for on the evening of 12/6, is a few hours away', () => {
  const now = new Date('2026-12-07T02:55:00Z'); // 9:55pm ET on 12/6
  assert.equal(resolveGame('12/7', '1am', 'America/New_York', now).start.toISOString(), '2026-12-07T06:00:00.000Z');
  assert.equal(resolveGame('12/7', '12am', 'America/New_York', now).start.toISOString(), '2026-12-07T05:00:00.000Z');
});

test('zonedParts gives the local date and time of a moment', () => {
  const parts = zonedParts(new Date('2026-12-10T03:30:00Z'), 'America/New_York');
  assert.equal(parts.date.toISOString(), '2026-12-09T00:00:00.000Z');
  assert.equal(parts.minutes, 22 * 60 + 30);
});

test('retitle swaps the date and time and keeps the rest', () => {
  const date = new Date(Date.UTC(2026, 11, 10));
  assert.equal(retitle('NØX vs XO 12/9 @ 10:30pm ET', { date, minutes: 23 * 60, zone: 'ET' }), 'NØX vs XO 12/10 @ 11pm ET');
  assert.equal(retitle('[TEST] NØX vs .Gov (BO3) 12/12 @ 11pm ET', { date, minutes: 21 * 60, zone: 'ET' }),
    '[TEST] NØX vs .Gov (BO3) 12/10 @ 9pm ET');
});

test('withOpponent swaps the other team and keeps the rest', async () => {
  const { withOpponent } = await import('./game.mjs');
  assert.equal(withOpponent('NØX vs TBD 12/29 @ 9pm ET', 'PHRP'), 'NØX vs PHRP 12/29 @ 9pm ET');
  assert.equal(withOpponent('[TEST] NØX vs TBD (Chall) 12/29 @ 10:30pm ET', '5*'), '[TEST] NØX vs 5* (Chall) 12/29 @ 10:30pm ET');
  assert.equal(withOpponent('PXL: NØX vs TBD (Weekly)', 'NF'), 'PXL: NØX vs NF (Weekly)');
  assert.equal(withOpponent('PXL game: NØX vs Some Team.', 'NF'), 'PXL game: NØX vs NF.');
  assert.equal(withOpponent('NØX vs TBD', 'Gang'), 'NØX vs Gang');
  assert.equal(withOpponent('Practice', 'Gang'), 'Practice');
});
