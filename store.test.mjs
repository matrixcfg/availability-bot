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
  assert.deepEqual(store.lineup('t'), { spots: ['a', null], subs: ['s'], head: 'top', foot: 'bottom', quiet: false, watch: null, reminded: null, remindedHour: null });
  store.saveLineup('t', { spots: ['a', 'b'], subs: [], head: 'top', foot: 'bottom', quiet: true });
  assert.deepEqual(store.lineup('t').spots, ['a', 'b']);
  assert.equal(store.lineup('t').quiet, true);
  store.saveLineup('t', { ...store.lineup('t'), reminded: 12345 });
  assert.equal(store.lineup('t').reminded, 12345);
  store.saveLineup('t', { ...store.lineup('t'), remindedHour: 678 });
  assert.deepEqual([store.lineup('t').reminded, store.lineup('t').remindedHour], [12345, 678]);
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
  store.addStreamer('g', { userId: '9', login: 'matrixcfg', name: 'matrixcfg' });
  store.addStreamer('g', { userId: '1', login: 'jflair_wo0', name: 'JFLAiR', avatar: 'a.png' });
  store.setLive('g', '1', { messageId: 'm', streamId: 's', shown: 'Ranked\nR6' });
  store.addStreamer('g', { userId: '1', login: 'jflair_wo0', name: 'JFLAiR_', avatar: 'b.png' });
  assert.deepEqual(store.streamers('g'), [
    { userId: '1', login: 'jflair_wo0', name: 'JFLAiR_', avatar: 'b.png', messageId: 'm', streamId: 's', shown: 'Ranked\nR6', offlineSince: null, synced: false },
    { userId: '9', login: 'matrixcfg', name: 'matrixcfg', avatar: null, messageId: null, streamId: null, shown: null, offlineSince: null, synced: false },
  ]);
  store.setLive('g', '1', { streamId: 's' });
  assert.equal(store.streamers('g')[0].messageId, null);
  store.dropStreamer('g', '1');
  assert.deepEqual(store.streamers('g').map(each => each.login), ['matrixcfg']);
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
  assert.equal(store.player('g', '1'), null);
  store.savePlayer('g', '1', { activision: 'yuki#3686092', platform: 'PC', twitch: 'kunasaur' });
  store.savePlayer('g', '1', { activision: 'yuki#3686092', platform: 'PlayStation' });
  store.savePlayer('g', '2', { activision: 'Buhtplug#2034088', platform: 'Xbox' });
  assert.deepEqual(store.player('g', '1'), { userId: '1', activision: 'yuki#3686092', platform: 'PlayStation', twitch: null });
  assert.deepEqual(store.players('g').map(each => each.userId), ['2', '1']);
  assert.equal(store.dropPlayer('g', '2'), true);
  assert.equal(store.dropPlayer('g', '2'), false);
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
  store.addStreamer('g', { userId: '1', login: 'jflair_wo0', name: 'JFLAiR' });
  store.syncStreamer('g', { userId: '1', login: 'jflair_wo0', name: 'JFLAiR' });
  store.syncStreamer('g', { userId: '2', login: 'goose_xinc', name: 'Goose' });
  assert.deepEqual(store.streamers('g').map(each => [each.login, each.synced]), [['goose_xinc', true], ['jflair_wo0', false]]);
  store.addStreamer('g', { userId: '2', login: 'goose_xinc', name: 'Goose' });
  assert.equal(store.streamers('g')[0].synced, false);
});

test('each server keeps its own player info, Twitch list and setup', () => {
  const store = openStore(':memory:');
  store.savePlayer('a', '1', { activision: 'yuki#1', platform: 'PC' });
  store.savePlayer('b', '1', { activision: 'other#2', platform: 'Xbox' });
  assert.equal(store.player('a', '1').activision, 'yuki#1');
  assert.equal(store.player('b', '1').activision, 'other#2');
  store.addStreamer('a', { userId: '9', login: 'x', name: 'X' });
  store.addStreamer('b', { userId: '9', login: 'x', name: 'X' });
  store.setLive('a', '9', { messageId: 'm' });
  assert.equal(store.streamers('a')[0].messageId, 'm');
  assert.equal(store.streamers('b')[0].messageId, null);
  assert.deepEqual(store.allStreamers(), ['9']);
  assert.equal(store.config('a'), null);
  store.saveConfig('a', { team: 'NØX' });
  assert.deepEqual(store.configs(), [{ guildId: 'a', config: { team: 'NØX' } }]);
  store.close();
});

test('what the bot kept before it served many servers moves to its home server', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const file = join(mkdtempSync(join(tmpdir(), 'store-')), 'bot.db');
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE player_info (user_id TEXT PRIMARY KEY, activision TEXT NOT NULL, platform TEXT NOT NULL, twitch TEXT, updated INTEGER NOT NULL)');
  old.exec("INSERT INTO player_info VALUES ('1', 'yuki#1', 'PC', 'kuna', 5)");
  old.exec(`CREATE TABLE twitch_streamer (user_id TEXT PRIMARY KEY, login TEXT NOT NULL, name TEXT NOT NULL, avatar TEXT, message_id TEXT,
    stream_id TEXT, shown TEXT, offline_since INTEGER, synced INTEGER NOT NULL DEFAULT 0)`);
  old.exec("INSERT INTO twitch_streamer (user_id, login, name, message_id, synced) VALUES ('9', 'kuna', 'Kuna', 'm', 1)");
  old.exec('CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  old.exec("INSERT INTO setting VALUES ('player_panel', 'c/1,2'), ('ticket:5', 't'), ('ticket-thread:t', '5')");
  old.close();
  for (let run = 0; run < 2; run++) { // and nothing changes when it opens again
    const store = openStore(file, { home: 'h' });
    assert.deepEqual(store.players('h'), [{ userId: '1', activision: 'yuki#1', platform: 'PC', twitch: 'kuna' }]);
    assert.deepEqual(store.streamers('h').map(each => [each.login, each.messageId, each.synced]), [['kuna', 'm', true]]);
    assert.equal(store.setting('player_panel:h'), 'c/1,2');
    assert.equal(store.setting('ticket:h:5'), 't');
    assert.equal(store.setting('ticket-thread:t'), '5');
    store.close();
  }
});

test('data from before servers is never dropped: without a home server the store refuses to open', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const file = join(mkdtempSync(join(tmpdir(), 'store-')), 'bot.db');
  const old = new DatabaseSync(file);
  old.exec('CREATE TABLE player_info (user_id TEXT PRIMARY KEY, activision TEXT NOT NULL, platform TEXT NOT NULL, twitch TEXT, updated INTEGER NOT NULL)');
  old.exec("INSERT INTO player_info VALUES ('1', 'yuki#1', 'PC', null, 5)");
  old.close();
  assert.throws(() => openStore(file), /Set DISCORD_GUILD_ID/);
  const store = openStore(file, { home: 'h' });
  assert.equal(store.players('h').length, 1);
  store.close();
});

test('lineup history is kept per post, oldest first, until it is old', () => {
  const store = openStore(':memory:');
  store.addHistory('t', 2000, 'second');
  store.addHistory('t', 1000, 'first');
  store.addHistory('u', 1500, 'other post');
  assert.deepEqual(store.history('t'), [{ at: 1000, text: 'first' }, { at: 2000, text: 'second' }]);
  store.dropLineup('t'); // the game being over does not lose its history
  assert.equal(store.history('t').length, 2);
  store.dropOldHistory(1600);
  assert.deepEqual(store.history('t'), [{ at: 2000, text: 'second' }]);
  assert.deepEqual(store.history('u'), []);
});

test('scoreboard scans: add, change, find and list', () => {
  const store = openStore(':memory:');
  const id = store.addScan({ guildId: 'g', streamId: 's1', userId: 'u', startedAt: 1000, state: 'live' });
  assert.equal(store.scanByStream('s1').id, id);
  assert.deepEqual(store.scan(id).links, []);
  store.updateScan(id, { links: [{ threadId: 't', title: 'NØX vs X 1/1 @ 8pm ET', start: 5, seenAt: 6 }], state: 'waiting' });
  assert.equal(store.scan(id).links[0].threadId, 't');
  store.updateScan(id, { videoId: 'v1', state: 'queued' });
  assert.equal(store.scanByVideo('v1').id, id);
  const other = store.addScan({ guildId: 'g', videoId: 'v2', state: 'queued' });
  assert.deepEqual(store.activeScans().map(scan => scan.id), [id, other]);
  store.updateScan(id, { state: 'done' });
  assert.deepEqual(store.activeScans().map(scan => scan.id), [other]);
  assert.deepEqual(store.recentScans('g').map(scan => scan.id), [other, id]);
  assert.throws(() => store.addScan({ guildId: 'g', videoId: 'v2', state: 'queued' }), /UNIQUE/);
  assert.throws(() => store.updateScan(id, { nope: 1 }), /No scan field/);
  store.updateScan(other, { state: 'cancelled' });
  store.dropOldScans(Date.now() + 1);
  assert.equal(store.scan(other), null);
  assert.equal(store.scan(id).state, 'done');
});
