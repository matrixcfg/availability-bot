import assert from 'node:assert/strict';
import test from 'node:test';
import { dayTitles, unixAt, weekRange, weekStart, zoneLabel } from './week.mjs';

const iso = date => date.toISOString().slice(0, 10);

test('week starts today on a Monday, otherwise on the coming Monday', () => {
  assert.equal(iso(weekStart('America/New_York', new Date('2026-11-22T18:00:00Z'))), '2026-11-23'); // Sunday
  assert.equal(iso(weekStart('America/New_York', new Date('2026-11-23T18:00:00Z'))), '2026-11-23'); // Monday
  assert.equal(iso(weekStart('America/New_York', new Date('2026-11-24T18:00:00Z'))), '2026-11-30'); // Tuesday
});

test('the day is taken from the configured timezone, not UTC', () => {
  const now = new Date('2026-11-24T02:10:00Z'); // still Monday evening in New York, already Tuesday in UTC
  assert.equal(iso(weekStart('America/New_York', now)), '2026-11-23');
  assert.equal(iso(weekStart('UTC', now)), '2026-11-30');
});

test('titles list Monday to Sunday with dates, across a year boundary', () => {
  assert.deepEqual(dayTitles(new Date('2026-11-23T00:00:00Z')), [
    'Monday, November 23', 'Tuesday, November 24', 'Wednesday, November 25', 'Thursday, November 26',
    'Friday, November 27', 'Saturday, November 28', 'Sunday, November 29',
  ]);
  assert.equal(dayTitles(new Date('2026-12-28T00:00:00Z'))[6], 'Sunday, January 3');
});

test('week range names the first and last day', () => {
  assert.match(weekRange(new Date('2026-11-23T00:00:00Z')), /^Nov 23\s–\s29$/);
  assert.match(weekRange(new Date('2026-11-30T00:00:00Z')), /^Nov 30\s–\sDec 6$/);
});

test('clock hours convert from the card timezone, including across a daylight saving change', () => {
  const at = (monday, hour, timezone) => new Date(unixAt(new Date(monday + 'T00:00:00Z'), hour, timezone) * 1000).toISOString();
  assert.equal(at('2026-11-23', 19, 'America/New_York'), '2026-11-24T00:00:00.000Z');
  assert.equal(at('2026-11-23', 24, 'America/New_York'), '2026-11-24T05:00:00.000Z');
  assert.equal(at('2026-07-06', 19, 'America/New_York'), '2026-07-06T23:00:00.000Z');
  assert.equal(at('2026-11-23', 19, 'America/Los_Angeles'), '2026-11-24T03:00:00.000Z');
  assert.equal(at('2026-11-23', 19, 'UTC'), '2026-11-23T19:00:00.000Z');
  assert.equal(zoneLabel('America/New_York', new Date('2026-11-23T00:00:00Z')), 'ET');
});
