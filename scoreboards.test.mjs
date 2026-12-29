import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  reconnected, backupPlan,
  assignGames, clock, durationSeconds, gameText, matchByTime, matchByTitle, normal, readVideoId, resultsHead, retryDelay, series,
  streamOpponent, threadOpponent, titleMatches, twitchTime, uploadLimit, videoUrl, workerApi,
} from './scoreboards.mjs';

const hour = 3600000;

test('readVideoId takes VOD links and bare IDs only', () => {
  assert.equal(readVideoId('https://www.twitch.tv/videos/2970825025'), '2970825025');
  assert.equal(readVideoId('twitch.tv/videos/2970825025?t=0h22m51s'), '2970825025');
  assert.equal(readVideoId(' 2970825025 '), '2970825025');
  assert.equal(readVideoId('https://www.twitch.tv/someone'), null);
  assert.equal(readVideoId('https://evil.example/twitch.tv/videos/2970825025'), null);
  assert.equal(readVideoId(''), null);
});

test('durationSeconds reads Twitch durations', () => {
  assert.equal(durationSeconds('1h11m2s'), 4262);
  assert.equal(durationSeconds('45m'), 2700);
  assert.equal(durationSeconds('9s'), 9);
  assert.equal(durationSeconds(''), null);
  assert.equal(durationSeconds('soon'), null);
});

test('names keep Ø and *, and drop case, spaces and punctuation', () => {
  assert.equal(normal('NØX'), 'nøx');
  assert.notEqual(normal('5*'), normal('5'));
  assert.equal(normal('Other-Team'), normal('other team'));
});

test('threadOpponent reads lineup titles, with a note or a test tag', () => {
  assert.equal(threadOpponent('NØX vs 5* 12/5 @ 10pm ET'), '5*');
  assert.equal(threadOpponent('[TEST] NØX vs EP (Chall) 12/5 @ 12am ET'), 'EP');
  assert.equal(threadOpponent('NØX vs Other Team 12/27 @ 8:30pm EST'), 'Other Team');
  assert.equal(threadOpponent('Practice night'), null);
});

test('streamOpponent reads what follows vs, up to a separator', () => {
  assert.equal(streamOpponent('NØX vs Other Team'), 'Other Team');
  assert.equal(streamOpponent('NØX VS. Other Team | CBL week 3'), 'Other Team');
  assert.equal(streamOpponent('NØX vs 5* (scrim)'), '5*');
  assert.equal(streamOpponent('just chatting'), null);
});

test('titleMatches compares the opponents', () => {
  assert.ok(titleMatches('NØX vs OTHER TEAM', 'NØX vs Other Team 12/27 @ 8pm EST'));
  assert.ok(titleMatches('nøx vs other-team', 'NØX vs Other Team (Chall) 12/27 @ 8pm EST'));
  assert.ok(!titleMatches('NØX vs 5', 'NØX vs 5* 12/27 @ 8pm EST'));
  assert.ok(!titleMatches('NØX vs Someone Else', 'NØX vs Other Team 12/27 @ 8pm EST'));
});

test('matchByTitle takes the nearest matching game in the window', () => {
  const at = Date.UTC(2026, 11, 27, 1);
  const games = [
    { threadId: 'old', title: 'NØX vs Other Team 12/20 @ 8pm EST', start: at - 7 * 24 * hour },
    { threadId: 'now', title: 'NØX vs Other Team 12/27 @ 8pm EST', start: at - hour },
    { threadId: 'pxl', title: 'NØX vs Third 12/27 @ 8pm EST', start: at },
  ];
  assert.equal(matchByTitle('NØX vs Other Team', games, at)?.threadId, 'now');
  assert.equal(matchByTitle('NØX vs Nobody', games, at), null);
  assert.equal(matchByTitle('NØX vs Other Team', games, at + 8 * hour), null);
});

test('matchByTime needs exactly one game during the stream', () => {
  const startedAt = Date.UTC(2026, 11, 27, 0);
  const endedAt = startedAt + 2 * hour;
  const one = { threadId: 'a', start: startedAt + 15 * 60000 };
  const two = { threadId: 'b', start: startedAt + 20 * 60000 };
  assert.equal(matchByTime({ startedAt, endedAt }, [one])?.threadId, 'a');
  assert.equal(matchByTime({ startedAt, endedAt }, [one, two]), null);
  assert.equal(matchByTime({ startedAt, endedAt }, [{ threadId: 'late', start: endedAt + hour }]), null);
});

test('assignGames splits a stream that was for two games by when each title was up', () => {
  const startedAt = 0;
  const links = [{ threadId: 'first', seenAt: 60000 }, { threadId: 'second', seenAt: 3600000 }];
  const groups = assignGames([{ offset: 30 }, { offset: 1800 }, { offset: 4000 }], links, startedAt);
  assert.deepEqual(groups.map(group => [group.link.threadId, group.games.map(game => game.offset)]), [['first', [30, 1800]], ['second', [4000]]]);
  assert.deepEqual(assignGames([{ offset: 10 }], [{ threadId: 'only', seenAt: 999999 }], 0).map(group => group.link.threadId), ['only']);
});

test('clock, twitchTime and videoUrl', () => {
  assert.equal(clock(1371), '00:22:51');
  assert.equal(clock(4262), '01:11:02');
  assert.equal(twitchTime(1371), '0h22m51s');
  assert.equal(videoUrl('123', 1371), 'https://www.twitch.tv/videos/123?t=0h22m51s');
  assert.equal(videoUrl('123'), 'https://www.twitch.tv/videos/123');
});

const found = [
  { offset: 1371, result: 'defeat', us: 5, them: 6, map: 'Rooftops', file: 'a.png' },
  { offset: 2159, result: 'victory', us: 6, them: 1, map: 'Lithium', file: 'b.png' },
  { offset: 3302, result: 'victory', us: 6, them: 3, map: null, review: true, why: 'map unread', file: 'c.png' },
];

test('series counts wins and losses', () => {
  assert.deepEqual(series(found), { wins: 2, losses: 1 });
});

test('resultsHead and gameText', () => {
  const head = resultsHead({ title: 'NØX vs Other Team 12/27 @ 8pm EST', videoId: '123', games: found, matchedBy: 'title' });
  assert.match(head, /Clan battle results\*\*: NØX vs Other Team/);
  assert.match(head, /Games played: 3 · Series: 2-1/);
  assert.match(head, /need a leader to check/);
  assert.match(resultsHead({ title: null, videoId: '123', games: [], matchedBy: null }), /No final scoreboards were found/);
  assert.match(resultsHead({ title: 'x', videoId: '1', games: found, matchedBy: 'time' }), /matched by the time/);
  assert.equal(gameText(found[0], 1, '123'),
    '**Game 1 — Rooftops**\nDefeat | 5-6\nVOD timestamp: [00:22:51](<https://www.twitch.tv/videos/123?t=0h22m51s>)');
  assert.match(gameText(found[2], 3, '123'), /^\*\*Game 3\*\*\nVictory \| 6-3\n.*\n⚠️ Check this one: map unread\.$/s);
  assert.match(gameText({ offset: 5 }, 1, '1'), /Result unread \| score unread/);
});

test('retryDelay grows to 30 minutes', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(tries => retryDelay(tries) / 60000), [2, 4, 8, 16, 30, 30]);
});

test('uploadLimit by boost level', () => {
  assert.equal(uploadLimit(0), 10 * 1024 * 1024);
  assert.equal(uploadLimit(2), 50 * 1024 * 1024);
  assert.equal(uploadLimit(3), 100 * 1024 * 1024);
});

test('workerApi sends the secret and reads answers', async () => {
  const calls = [];
  const fake = async (url, options) => {
    calls.push([options.method, url, options.headers.Authorization, options.body]);
    if (url.endsWith('/jobs')) return new Response(JSON.stringify({ id: 'j1' }));
    if (url.endsWith('/jobs/gone')) return new Response('', { status: 404 });
    if (url.includes('/files/')) return new Response(new Uint8Array([137, 80, 78, 71]));
    return new Response(JSON.stringify({ state: 'scanning', progress: 'Pass 1: 40%' }));
  };
  const api = workerApi('http://10.0.0.5:8765/', 'shh', fake);
  assert.equal(await api.submit('123', 'https://www.twitch.tv/videos/123'), 'j1');
  assert.deepEqual(calls[0], ['POST', 'http://10.0.0.5:8765/jobs', 'Bearer shh', JSON.stringify({ videoId: '123', url: 'https://www.twitch.tv/videos/123' })]);
  assert.equal((await api.job('j1')).progress, 'Pass 1: 40%');
  assert.equal(await api.job('gone'), null);
  assert.deepEqual([...await api.file('j1', 'a.png')], [137, 80, 78, 71]);
  await assert.rejects(workerApi('http://x', 's', async () => { throw new Error('down'); }).job('j1'), /did not answer/);
});

test('several streamers: the first VOD ready is scanned, the others wait as backups', async () => {
  const { backupPlan, streamersOf } = await import('./scoreboards.mjs');
  assert.deepEqual(streamersOf({ streamer: { login: 'a' } }), [{ login: 'a' }]);
  assert.deepEqual(streamersOf({ streamers: [{ login: 'a' }, { login: 'b' }] }).map(each => each.login), ['a', 'b']);
  assert.deepEqual(streamersOf(null), []);
  const mine = { id: 2, links: [{ threadId: 't1' }] };
  assert.deepEqual(backupPlan(mine, []), { links: [{ threadId: 't1' }], wait: false });
  assert.equal(backupPlan(mine, [{ id: 1, state: 'running', links: [{ threadId: 't1' }] }]).wait, true);
  assert.equal(backupPlan(mine, [{ id: 1, state: 'running', links: [{ threadId: 'other' }] }]).wait, false);
  // the first scan posted: nothing left to do; it found nothing or failed: the backup goes ahead
  assert.deepEqual(backupPlan(mine, [{ id: 1, state: 'done', links: [{ threadId: 't1', posted: true }] }]), { links: [], wait: false });
  assert.deepEqual(backupPlan(mine, [{ id: 1, state: 'done', links: [{ threadId: 't1' }] }]).links, [{ threadId: 't1' }]);
  assert.equal(backupPlan(mine, [{ id: 1, state: 'failed', links: [{ threadId: 't1' }] }]).wait, false);
  // a stream for two games keeps the one not posted yet
  const two = { id: 3, links: [{ threadId: 't1' }, { threadId: 't2' }] };
  assert.deepEqual(backupPlan(two, [{ id: 1, state: 'done', links: [{ threadId: 't1', posted: true }] }]).links, [{ threadId: 't2' }]);
});

test('a reconnect is the rest of the same game: its scan waits for it, and what one posts does not stop the other', () => {
  const link = { threadId: 't' };
  const first = { id: 1, userId: 'u', state: 'waiting', links: [link] };
  const again = { id: 2, userId: 'u', state: 'live', links: [link] };
  assert.equal(reconnected(first, [first, again]), true);
  assert.equal(reconnected(first, [first, { ...again, userId: 'other' }]), false);
  assert.equal(reconnected(first, [first, { ...again, state: 'waiting' }]), false);
  const done = { id: 1, userId: 'u', state: 'done', links: [{ threadId: 't', posted: true }] };
  assert.deepEqual(backupPlan({ id: 2, userId: 'u', links: [link] }, [done]).links, [link]);
  assert.deepEqual(backupPlan({ id: 3, userId: 'x', links: [link] }, [done]).links, []);
});
