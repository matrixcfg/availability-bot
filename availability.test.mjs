import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { dayLabel, openStore, slotTimestamp, tally, unavailable, weekStart, weeklyGrid } from './availability.mjs';
import { boardPresentation } from './board.mjs';

test('upcoming Monday follows local date and rejects invalid calendar inputs', () => {
  const now = new Date('2026-11-23T02:10:00Z');
  assert.equal(weekStart(null, 'America/New_York', now), '2026-11-23');
  assert.equal(weekStart(null, 'UTC', now), '2026-11-30');
  assert.equal(weekStart('2026-11-23', 'UTC'), '2026-11-23');
  assert.throws(() => weekStart('2027-02-29', 'UTC'));
  assert.throws(() => weekStart('2026-11-24', 'UTC'));
  assert.equal(dayLabel('2026-12-28', 6), 'Sunday 1/3');
});

test('multiple votes, conflicting unavailable status, and restart persistence', () => {
  const folder = mkdtempSync(join(tmpdir(), 'availability-bot-'));
  const path = join(folder, 'test.sqlite');
  let store = openStore(path);
  try {
    const poll = store.create('channel', '2026-11-23', 'America/New_York');
    assert.equal(store.create('channel', poll.week, 'UTC').timezone, 'America/New_York');
    store.saveMessage(poll.id, 0, '123456789012345678');
    store.saveBoard(poll.id, '234567890123456789');
    store.toggle(poll.id, 0, 'a', 0);
    store.toggle(poll.id, 0, 'a', 1);
    store.toggle(poll.id, 0, 'b', 0);
    assert.deepEqual(tally(store.votes(poll.id))[0].slice(0, 2), [['a', 'b'], ['a']]);
    store.toggle(poll.id, 0, 'a', unavailable);
    assert.deepEqual(tally(store.votes(poll.id))[0][0], ['b']);
    assert.deepEqual(tally(store.votes(poll.id))[0][unavailable], ['a']);
    store.toggle(poll.id, 0, 'a', 1);
    assert.equal(store.toggle(poll.id, 0, 'a', 1), false);
    assert.deepEqual(store.votes(poll.id).map(vote => ({ ...vote })), [{ day: 0, slot: 0, user: 'b' }]);
    store.close();
    store = openStore(path);
    assert.equal(store.message(poll.id, 0), '123456789012345678');
    assert.equal(store.board(poll.id), '234567890123456789');
    assert.deepEqual(store.votes(poll.id).map(vote => ({ ...vote })), [{ day: 0, slot: 0, user: 'b' }]);
    assert.equal(store.latest('some-other-channel'), undefined);
  } finally {
    store.close();
    rmSync(folder, { recursive: true });
  }
});

test('weekly card shows every dated slot, distinguishes unavailable votes, and exposes both actions', () => {
  const poll = { id: 42, week: '2026-11-23', timezone: 'America/New_York' };
  assert.match(boardPresentation(poll, []).embeds[0].toJSON().description, /No responses yet/);
  const votes = [
    { day: 0, slot: 0, user: 'a' },
    { day: 1, slot: 5, user: 'a' },
    { day: 2, slot: 1, user: 'a' },
    { day: 2, slot: 2, user: 'a' },
    { day: 2, slot: unavailable, user: 'b' },
    { day: 2, slot: unavailable, user: 'c' },
  ];
  const board = boardPresentation(poll, votes);
  const card = board.embeds[0].toJSON();
  assert.match(card.description, /1 available \(3 other slots tie\)/);
  assert.equal((card.description.match(/<t:/g) ?? []).length, 1);
  assert.equal(card.footer.text, '3 members responded');
  assert.deepEqual(board.components[0].toJSON().components.map(button => button.custom_id),
    ['avail-vote-open:42', 'avail-roster-open:42']);
  const weekGrid = weeklyGrid(poll.week, tally(votes));
  assert.ok(card.description.includes(weekGrid));
  const grid = weekGrid.split('\n');
  assert.equal(grid.length, 8);
  assert.ok(grid.every(line => line.length === 34));
  assert.match(grid[1], /^Mon 11\/23\s+1\s+0/);
  assert.match(grid[7], /^Sun 11\/29/);
  assert.match(grid[3], /2$/);
});

test('localized slot times respect daylight saving changes and midnight rollover', () => {
  const poll = { week: '2026-10-26', timezone: 'America/New_York' };
  const iso = (day, slot) => new Date(slotTimestamp(poll, day, slot) * 1000).toISOString();
  assert.equal(iso(5, 0), '2026-10-31T23:00:00.000Z');
  assert.equal(iso(5, 5), '2026-11-01T04:00:00.000Z');
  assert.equal(iso(6, 0), '2026-11-02T00:00:00.000Z');
  assert.equal(iso(6, 5), '2026-11-02T05:00:00.000Z');
});
