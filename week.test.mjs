import assert from 'node:assert/strict';
import test from 'node:test';
import { heading, parseDate, rangeText, resolveDays, today } from './week.mjs';

const zone = 'America/New_York';
const friday = new Date('2026-12-04T18:00:00Z'); // Friday December 4, 2026
const iso = date => date && date.toISOString().slice(0, 10);
const days = (start, end, now = friday) => resolveDays(start, end, zone, now).map(iso);

test('with no dates it posts Monday to Sunday, starting today only on a Monday', () => {
  const week = days();
  assert.deepEqual([week.length, week[0], week[6]], [7, '2026-12-07', '2026-12-13']);
  assert.equal(days(null, null, new Date('2026-12-07T18:00:00Z'))[0], '2026-12-07');
  assert.equal(days(null, null, new Date('2026-12-08T18:00:00Z'))[0], '2026-12-14');
});

test('today is taken from the configured timezone, not UTC', () => {
  const now = new Date('2026-12-08T02:10:00Z'); // still Monday evening in New York, already Tuesday in UTC
  assert.equal(iso(today(zone, now)), '2026-12-07');
  assert.equal(iso(today('UTC', now)), '2026-12-08');
});

test('a start date alone posts seven days from it, so a week can go up in advance', () => {
  assert.deepEqual(days('12/14'), ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
  assert.equal(days('2026-12-21')[0], '2026-12-21');
  assert.equal(days('12/21/2026').at(-1), '2026-12-27');
});

test('a start and end post just that range', () => {
  assert.deepEqual(days('friday', 'sunday'), ['2026-12-04', '2026-12-05', '2026-12-06']);
  assert.deepEqual(days('12/11', '12/13'), ['2026-12-11', '2026-12-12', '2026-12-13']);
  assert.deepEqual(days('sat', 'sat'), ['2026-12-05']);
  assert.deepEqual(days('12/31', '1/2'), ['2026-12-31', '2027-01-01', '2027-01-02']);
});

test('a date without a year takes the nearest one', () => {
  const reference = new Date('2026-12-04T00:00:00Z');
  assert.equal(iso(parseDate('1/4', reference)), '2027-01-04');
  assert.equal(iso(parseDate('12/3', reference)), '2026-12-03');
  assert.equal(iso(parseDate(' Fri ', reference)), '2026-12-04');
  assert.equal(iso(parseDate('monday', reference)), '2026-12-07');
});

test('unusable input is refused with a reason', () => {
  assert.throws(() => days('2/30'), /Could not read "2\/30"/);
  assert.throws(() => days('next week'), /Could not read/);
  assert.throws(() => days('12/3'), /Thursday 12\/3 has already passed/);
  assert.throws(() => days('3/1'), /more than 60 days away/);
  assert.throws(() => days(null, '12/6'), /Give a start date/);
  assert.throws(() => days('12/10', '12/8'), /before the start/);
  assert.throws(() => days('12/7', '12/21'), /14 days or fewer/);
  assert.equal(days('12/7', '12/20').length, 14);
});

test('headings and the closing line name the days', () => {
  assert.equal(heading(new Date('2026-11-30T00:00:00Z')), 'Monday 11/30');
  assert.equal(heading(new Date('2027-01-03T00:00:00Z')), 'Sunday 1/3');
  const range = (start, end) => rangeText(resolveDays(start, end, zone, friday));
  assert.equal(range(), 'the week');
  assert.equal(range('friday', 'sunday'), 'Friday 12/4 to Sunday 12/6');
  assert.equal(range('sat', 'sat'), 'Saturday 12/5');
});
