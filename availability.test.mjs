import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { boardContent, dayLabel, openStore, tally, unavailable, weekStart } from './availability.mjs';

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


test('weekly board keeps the grid compact and highlights ties without counting unavailable votes', () => {
  const poll = { week: '2026-11-23', timezone: 'America/New_York' };
  assert.match(boardContent(poll, []), /No times selected yet/);
  const board = boardContent(poll, [
    { day: 0, slot: 0, user: 'a' },
    { day: 1, slot: 5, user: 'a' },
    { day: 2, slot: unavailable, user: 'b' },
    { day: 2, slot: unavailable, user: 'c' },
  ]);
  assert.match(board, /Mon 7 PM, Tue 12 AM \(1\)/);
  assert.match(board, /3 people responded/);
  const grid = board.split(String.fromCharCode(96).repeat(3))[1].trim().split('\n');
  assert.equal(grid.length, 8);
  assert.ok(grid.every(line => line.length === 31));
});
