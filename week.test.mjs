import assert from 'node:assert/strict';
import test from 'node:test';
import { comingWeek, heading, mondayOf, nudgeDue, parseDate, readHeading, rotation, today, weekDays, weekText } from './week.mjs';

const zone = 'America/New_York';
const iso = date => date && date.toISOString().slice(0, 10);
const at = text => new Date(text); // a moment, written with its New York offset

test('today is taken from the configured timezone, not UTC', () => {
  const now = new Date('2026-12-08T02:10:00Z'); // still Monday evening in New York, already Tuesday in UTC
  assert.equal(iso(today(zone, now)), '2026-12-07');
  assert.equal(iso(today('UTC', now)), '2026-12-08');
});

test('a date without a year takes the nearest one', () => {
  const reference = new Date('2026-12-04T00:00:00Z');
  assert.equal(iso(parseDate('1/4', reference)), '2027-01-04');
  assert.equal(iso(parseDate('12/3', reference)), '2026-12-03');
  assert.equal(iso(parseDate(' Fri ', reference)), '2026-12-04');
  assert.equal(iso(parseDate('monday', reference)), '2026-12-07');
  assert.equal(parseDate('2/30', reference), null);
  assert.equal(parseDate('next week', reference), null);
});

test('weeks run Monday to Sunday', () => {
  assert.equal(iso(mondayOf(new Date('2026-12-13T00:00:00Z'))), '2026-12-07'); // Sunday
  assert.equal(iso(mondayOf(new Date('2026-12-07T00:00:00Z'))), '2026-12-07'); // Monday
  assert.deepEqual(weekDays(new Date('2026-12-28T00:00:00Z')).map(iso),
    ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(weekText(new Date('2026-12-07T00:00:00Z')), 'Monday 12/7 to Sunday 12/13');
  assert.equal(heading(new Date('2027-01-03T00:00:00Z')), 'Sunday 1/3');
});

test('by hand, /availability posts this week on a Monday and the coming week otherwise', () => {
  assert.equal(iso(comingWeek(zone, at('2026-12-07T09:00:00-05:00'))), '2026-12-07');
  assert.equal(iso(comingWeek(zone, at('2026-12-08T09:00:00-05:00'))), '2026-12-14');
  assert.equal(iso(comingWeek(zone, at('2026-12-13T23:00:00-05:00'))), '2026-12-14');
});

test('next week goes up Saturday noon and last week comes down Monday noon', () => {
  const state = text => {
    const { weeks, keepFrom } = rotation(zone, at(text));
    return { weeks: weeks.map(iso), keepFrom: iso(keepFrom) };
  };
  // Midweek: only this week.
  assert.deepEqual(state('2026-12-09T15:00:00-05:00'), { weeks: ['2026-12-07'], keepFrom: '2026-12-07' });
  // Saturday morning: nothing new yet. Saturday noon on: next week too, and this week stays.
  assert.deepEqual(state('2026-12-12T11:59:00-05:00'), { weeks: [], keepFrom: '2026-12-07' });
  assert.deepEqual(state('2026-12-12T12:00:00-05:00'), { weeks: ['2026-12-14'], keepFrom: '2026-12-07' });
  assert.deepEqual(state('2026-12-13T23:30:00-05:00'), { weeks: ['2026-12-14'], keepFrom: '2026-12-07' });
  // Monday: last week stays until noon, through any Sunday midnight game.
  assert.deepEqual(state('2026-12-14T01:00:00-05:00'), { weeks: ['2026-12-14'], keepFrom: '2026-12-07' });
  assert.deepEqual(state('2026-12-14T12:00:00-05:00'), { weeks: ['2026-12-14'], keepFrom: '2026-12-14' });
});

test('nudges are due Sunday evening for the coming week and Wednesday evening for this one', () => {
  const due = text => {
    const result = nudgeDue(zone, at(text));
    return result && { monday: iso(result.monday), kind: result.kind };
  };
  assert.equal(due('2026-12-13T17:59:00-05:00'), null);
  assert.deepEqual(due('2026-12-13T18:00:00-05:00'), { monday: '2026-12-14', kind: 'sunday' });
  assert.deepEqual(due('2026-12-13T23:59:00-05:00'), { monday: '2026-12-14', kind: 'sunday' });
  assert.equal(due('2026-12-14T00:30:00-05:00'), null); // Monday
  assert.deepEqual(due('2026-12-16T18:00:00-05:00'), { monday: '2026-12-14', kind: 'wednesday' });
  assert.equal(due('2026-12-17T19:00:00-05:00'), null); // Thursday
});

test('day posts are recognised by their heading', () => {
  const reference = new Date('2026-12-06T00:00:00Z');
  assert.equal(iso(readHeading('## Monday 12/7', reference)), '2026-12-07');
  assert.equal(iso(readHeading('## Saturday 1/2', reference)), '2027-01-02');
  assert.equal(readHeading('Availability is up for the week so put reacts in!!', reference), null);
  assert.equal(readHeading('Monday 12/7 can anyone play?', reference), null);
});
