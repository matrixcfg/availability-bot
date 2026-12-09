import assert from 'node:assert/strict';
import test from 'node:test';
import { planSync, liveMessage, offlineGrace, planLive, previewRefresh, readLogin, shownKey, twitchApi } from './twitch.mjs';

const stream = (userId, id = 's1', title = 'Ranked', game = 'Rainbow Six Siege') =>
  ({ id, user_id: userId, title, game_name: game, started_at: '2026-12-06T23:00:00Z', thumbnail_url: 'https://x/live_{width}x{height}.jpg' });
const streamer = (fields = {}) =>
  ({ userId: 'u1', login: 'jflair_wo0', name: 'JFLAiR', messageId: null, streamId: null, shown: null, offlineSince: null, ...fields });
const types = actions => actions.map(action => action.type);

test('logins are read from names, @names and links', () => {
  assert.equal(readLogin('JFLAiR_wo0'), 'jflair_wo0');
  assert.equal(readLogin('@matrixcfg'), 'matrixcfg');
  assert.equal(readLogin('https://www.twitch.tv/ttvnyckuma?sr=a'), 'ttvnyckuma');
  assert.equal(readLogin('twitch.tv/ttvnyckuma/'), 'ttvnyckuma');
  assert.equal(readLogin('no spaces allowed'), null);
  assert.equal(readLogin('ab'), null);
});

test('going live is posted once, and a title or game change redraws it', () => {
  assert.deepEqual(types(planLive([streamer()], [stream('u1')], 0)), ['post']);
  const posted = streamer({ messageId: 'm1', streamId: 's1', shown: shownKey(stream('u1'), 0) });
  assert.deepEqual(planLive([posted], [stream('u1')], 0), []);
  assert.deepEqual(types(planLive([posted], [stream('u1', 's1', 'Scrims')], 0)), ['edit']);
  // and every 10 minutes anyway, for a fresh preview
  assert.deepEqual(types(planLive([posted], [stream('u1')], previewRefresh)), ['edit']);
});

test('the post comes down only after the stream has been gone for the grace time', () => {
  const posted = streamer({ messageId: 'm1', streamId: 's1', shown: shownKey(stream('u1'), 0) });
  assert.deepEqual(types(planLive([posted], [], 1000)), ['missing']);
  const missing = { ...posted, offlineSince: 1000 };
  assert.deepEqual(planLive([missing], [], 1000 + offlineGrace - 1), []);
  assert.deepEqual(types(planLive([missing], [], 1000 + offlineGrace)), ['end']);
  // back within the grace time: the same post carries on
  assert.deepEqual(types(planLive([missing], [stream('u1')], 2000)), ['back']);
});

test('a new stream gets a new post, but a post deleted by hand is not put back', () => {
  const posted = streamer({ messageId: 'm1', streamId: 's1', shown: shownKey(stream('u1'), 0) });
  assert.deepEqual(types(planLive([posted], [stream('u1', 's2')], 0)), ['post']);
  const deleted = { ...posted, messageId: null };
  assert.deepEqual(planLive([deleted], [stream('u1', 's1', 'Scrims')], 0), []);
  assert.deepEqual(planLive([deleted], [], 0), []);
  assert.deepEqual(types(planLive([deleted], [stream('u1', 's2')], 0)), ['post']);
});

test('the live post links the channel and shows a fresh preview', () => {
  const message = liveMessage(streamer({ name: 'J_F*' }), stream('u1'), 42);
  assert.equal(message.content, '🔴 **J\\_F\\*** is live on Twitch!');
  assert.equal(message.embeds[0].url, 'https://www.twitch.tv/jflair_wo0');
  assert.equal(message.embeds[0].image.url, 'https://x/live_1280x720.jpg?t=42');
  assert.deepEqual(message.embeds[0].fields, [{ name: 'Playing', value: 'Rainbow Six Siege', inline: true }]);
  assert.equal(message.components[0].components[0].url, 'https://www.twitch.tv/jflair_wo0');
});

test('the API gets an app token, and a new one when it expires', async () => {
  const calls = [];
  let tokens = 0;
  const fake = async (url, options = {}) => {
    calls.push(url.split('?')[0]);
    if (url.startsWith('https://id.twitch.tv')) return Response.json({ access_token: 't' + ++tokens });
    if (options.headers.Authorization === 'Bearer t1' && url.includes('streams')) return new Response('', { status: 401 });
    return Response.json({ data: [{ url, token: options.headers.Authorization }] });
  };
  const api = twitchApi('id', 'secret', fake);
  assert.deepEqual(await api.users(['a', 'b']), [{ url: 'https://api.twitch.tv/helix/users?login=a&login=b', token: 'Bearer t1' }]);
  assert.equal((await api.streams(['1']))[0].token, 'Bearer t2');
  assert.deepEqual(await api.streams([]), []);
  assert.equal(calls.filter(url => url.startsWith('https://id.twitch.tv')).length, 2);
});

test('planSync adds the players\' channels and drops synced ones nobody gives any more', () => {
  const streamers = [
    { userId: '1', login: 'jflair_wo0', synced: false },
    { userId: '2', login: 'goose_xinc', synced: true },
    { userId: '3', login: 'old_one', synced: true },
    { userId: '4', login: 'manual', synced: false },
  ];
  const plan = planSync(streamers, ['jflair_wo0', 'Goose_xINC', 'kunasaur', 'kunasaur']);
  assert.deepEqual(plan.add, ['kunasaur']);
  assert.deepEqual(plan.drop.map(each => each.login), ['old_one']);
});
