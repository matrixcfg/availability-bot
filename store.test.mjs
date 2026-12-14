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
  assert.deepEqual(store.lineup('t'), { spots: ['a', null], subs: ['s'], head: 'top', foot: 'bottom', quiet: false, watch: null, reminded: null });
  store.saveLineup('t', { spots: ['a', 'b'], subs: [], head: 'top', foot: 'bottom', quiet: true });
  assert.deepEqual(store.lineup('t').spots, ['a', 'b']);
  assert.equal(store.lineup('t').quiet, true);
  store.saveLineup('t', { ...store.lineup('t'), reminded: 12345 });
  assert.equal(store.lineup('t').reminded, 12345);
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

test('nudges are remembered per week until their week is over', () => {
  const store = openStore(':memory:');
  store.saveNudge('c', '2026-12-07', 'wednesday', '4');
  store.saveNudge('c', '2026-12-14', 'sunday', '5');
  store.saveNudge('c', '2026-12-14', 'wednesday');
  assert.deepEqual(store.nudges('c', '2026-12-14'),
    [{ kind: 'sunday', messageId: '5' }, { kind: 'wednesday', messageId: null }]);
  assert.deepEqual(store.nudges('other', '2026-12-14'), []);
  assert.deepEqual(store.oldNudges('c', '2026-12-14'), ['4']);
  assert.deepEqual(store.liveNudges('c', '2026-12-14'), [{ monday: '2026-12-14', kind: 'sunday', messageId: '5' }]);
  store.dropOldNudges('c', '2026-12-14');
  assert.deepEqual(store.oldNudges('c', '2026-12-21'), ['5']);
  assert.deepEqual(store.nudges('c', '2026-12-07'), []);
  store.close();
});

test('Twitch channels keep their live post until it is cleared, and re-adding one keeps it', () => {
  const store = openStore(':memory:');
  store.addStreamer({ userId: '9', login: 'matrixcfg', name: 'matrixcfg' });
  store.addStreamer({ userId: '1', login: 'jflair_wo0', name: 'JFLAiR', avatar: 'a.png' });
  store.setLive('1', { messageId: 'm', streamId: 's', shown: 'Ranked\nR6' });
  store.addStreamer({ userId: '1', login: 'jflair_wo0', name: 'JFLAiR_', avatar: 'b.png' });
  assert.deepEqual(store.streamers(), [
    { userId: '1', login: 'jflair_wo0', name: 'JFLAiR_', avatar: 'b.png', messageId: 'm', streamId: 's', shown: 'Ranked\nR6', offlineSince: null, synced: false },
    { userId: '9', login: 'matrixcfg', name: 'matrixcfg', avatar: null, messageId: null, streamId: null, shown: null, offlineSince: null, synced: false },
  ]);
  store.setLive('1', { streamId: 's' });
  assert.equal(store.streamers()[0].messageId, null);
  store.dropStreamer('1');
  assert.deepEqual(store.streamers().map(each => each.login), ['matrixcfg']);
  store.close();
});

test('handled patch notes are remembered once each', () => {
  const store = openStore(':memory:');
  assert.equal(store.patchNotes().size, 0);
  store.markPatchNotes(['page:/a', 'update:/a#2026-12-03']);
  store.markPatchNotes(['page:/a']);
  assert.deepEqual([...store.patchNotes()].sort(), ['page:/a', 'update:/a#2026-12-03']);
  store.close();
});

test('the players a nudge messaged directly are remembered until its week is over', () => {
  const store = openStore(':memory:');
  store.saveNudgeDm('c', '2026-12-07', 'sunday', '1');
  store.saveNudgeDm('c', '2026-12-07', 'sunday', '1');
  store.saveNudgeDm('c', '2026-12-07', 'sunday', '2');
  assert.deepEqual([...store.nudgeDms('c', '2026-12-07', 'sunday')], ['1', '2']);
  assert.deepEqual([...store.nudgeDms('c', '2026-12-07', 'wednesday')], []);
  store.dropOldNudges('c', '2026-12-14');
  assert.deepEqual([...store.nudgeDms('c', '2026-12-07', 'sunday')], []);
  store.close();
});

test('player info is saved, replaced and removed', () => {
  const store = openStore(':memory:');
  assert.equal(store.player('1'), null);
  store.savePlayer('1', { activision: 'yuki#3686092', platform: 'PC', twitch: 'kunasaur' });
  store.savePlayer('1', { activision: 'yuki#3686092', platform: 'PlayStation' });
  store.savePlayer('2', { activision: 'Buhtplug#2034088', platform: 'Xbox' });
  assert.deepEqual(store.player('1'), { userId: '1', activision: 'yuki#3686092', platform: 'PlayStation', twitch: null });
  assert.deepEqual(store.players().map(each => each.userId), ['2', '1']);
  assert.equal(store.dropPlayer('2'), true);
  assert.equal(store.dropPlayer('2'), false);
  assert.equal(store.setting('panel'), null);
  store.saveSetting('panel', 'a/b');
  assert.equal(store.setting('panel'), 'a/b');
  store.dropSetting('panel');
  assert.equal(store.setting('panel'), null);
});

test('liveLineups lists the lineups whose followers are still to be cleared', () => {
  const store = openStore(':memory:');
  const lineup = { spots: ['a'], subs: [], head: 'h', foot: 'f' };
  store.saveLineup('t1', lineup);
  store.saveLineup('t2', lineup);
  store.add('t1', 1000);
  assert.deepEqual(store.liveLineups(), ['t1']);
  store.done('t1');
  assert.deepEqual(store.liveLineups(), []);
});

test('a channel from player info is marked synced, unless /twitch added it first; /twitch add makes it stay', () => {
  const store = openStore(':memory:');
  store.addStreamer({ userId: '1', login: 'jflair_wo0', name: 'JFLAiR' });
  store.syncStreamer({ userId: '1', login: 'jflair_wo0', name: 'JFLAiR' });
  store.syncStreamer({ userId: '2', login: 'goose_xinc', name: 'Goose' });
  assert.deepEqual(store.streamers().map(each => [each.login, each.synced]), [['goose_xinc', true], ['jflair_wo0', false]]);
  store.addStreamer({ userId: '2', login: 'goose_xinc', name: 'Goose' });
  assert.equal(store.streamers()[0].synced, false);
});
