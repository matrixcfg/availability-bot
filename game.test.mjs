import assert from 'node:assert/strict';
import test from 'node:test';
import { gameTitle, parseTime, resolveGame, timeLabel, zoneLabel } from './game.mjs';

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
  assert.equal(hhmm('Midnight'), '24:00');
  assert.equal(hhmm('12am'), '24:00');
  assert.equal(hhmm('12'), '24:00');
  assert.equal(hhmm('12:30am'), '24:30');
  assert.equal(hhmm('1am'), '25:00');
  assert.equal(hhmm('10am'), '10:00');
  assert.equal(hhmm('12pm'), '12:00');
  for (const bad of ['', 'tonight', '25:00', '9:75pm', '13pm', '0am']) assert.equal(parseTime(bad), null, bad);
});

test('labels round-trip', () => {
  assert.deepEqual(['9pm', '9:30pm', 'midnight', '12:30am', '1am', 'noon', '10am'].map(text => timeLabel(parseTime(text))),
    ['9pm', '9:30pm', 'midnight', '12:30am', '1am', 'noon', '10am']);
});

test('a game starts at the right moment, with midnight at the end of that evening', () => {
  const start = (date, time) => resolveGame(date, time, zone, now).start.toISOString();
  assert.equal(start('12/5', '10pm'), '2026-12-06T03:00:00.000Z');
  assert.equal(start('saturday', '11:30pm'), '2026-12-06T04:30:00.000Z');
  assert.equal(start('12/5', 'midnight'), '2026-12-06T05:00:00.000Z');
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
  const midnight = resolveGame('12/5', 'midnight', zone, now);
  assert.equal(gameTitle({ team: 'NØX', opponent: 'EP', note: 'Chall', ...midnight, zone: 'ET' }), 'NØX vs EP (Chall) 12/5 @ midnight ET');
  assert.equal(title({ opponent: 'x'.repeat(120) }).length, 100);
});
