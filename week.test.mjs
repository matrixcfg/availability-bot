import assert from 'node:assert/strict';
import test from 'node:test';
import { dayHeadings, weekStart } from './week.mjs';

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

test('headings list Monday to Sunday with dates, across a year boundary', () => {
  assert.deepEqual(dayHeadings(new Date('2026-11-23T00:00:00Z')), [
    'Monday 11/23', 'Tuesday 11/24', 'Wednesday 11/25', 'Thursday 11/26',
    'Friday 11/27', 'Saturday 11/28', 'Sunday 11/29',
  ]);
  assert.equal(dayHeadings(new Date('2026-12-28T00:00:00Z'))[6], 'Sunday 1/3');
});
