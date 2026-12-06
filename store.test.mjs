import assert from 'node:assert/strict';
import test from 'node:test';
import { openStore } from './store.mjs';

test('posts come due at their time, can be retried later, and go once done', () => {
  const store = openStore(':memory:');
  store.add('a', 1000);
  store.add('b', 3000);
  assert.deepEqual(store.due(999).map(row => row.threadId), []);
  assert.deepEqual(store.due(1000).map(row => ({ ...row })), [{ threadId: 'a', tries: 0 }]);
  store.retry('a', 5000);
  assert.deepEqual(store.due(4000).map(row => row.threadId), ['b']);
  assert.deepEqual(store.due(5000).map(row => ({ ...row })), [{ threadId: 'b', tries: 0 }, { threadId: 'a', tries: 1 }]);
  store.done('a');
  store.add('b', 9000); // scheduling the same post again replaces it
  assert.deepEqual(store.due(8000), []);
  store.close();
});

test('lineups are saved per post and can be replaced or dropped', () => {
  const store = openStore(':memory:');
  assert.equal(store.lineup('t'), null);
  store.saveLineup('t', { spots: ['a', null], subs: ['s'], head: 'top', foot: 'bottom' });
  assert.deepEqual(store.lineup('t'), { spots: ['a', null], subs: ['s'], head: 'top', foot: 'bottom', quiet: false });
  store.saveLineup('t', { spots: ['a', 'b'], subs: [], head: 'top', foot: 'bottom', quiet: true });
  assert.deepEqual(store.lineup('t').spots, ['a', 'b']);
  assert.equal(store.lineup('t').quiet, true);
  store.dropLineup('t');
  assert.equal(store.lineup('t'), null);
  store.close();
});

test('posted availability weeks are kept per channel until dropped', () => {
  const store = openStore(':memory:');
  assert.deepEqual(store.weeks('c'), []);
  store.saveWeek('c', '2026-12-14', ['3', '4']);
  store.saveWeek('c', '2026-12-07', ['1', '2']);
  store.saveWeek('other', '2026-12-07', ['9']);
  assert.deepEqual(store.weeks('c'), [{ monday: '2026-12-07', messageIds: ['1', '2'] }, { monday: '2026-12-14', messageIds: ['3', '4'] }]);
  store.dropWeek('c', '2026-12-07');
  assert.deepEqual(store.weeks('c').map(week => week.monday), ['2026-12-14']);
  assert.equal(store.weeks('other').length, 1);
  store.close();
});
