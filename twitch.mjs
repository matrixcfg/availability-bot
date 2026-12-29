// Twitch go-live posts: the Twitch API calls, what to do each check, and what the post looks like.
// Kept apart from Discord so the decisions can be tested; bot.mjs does the posting.

// A Twitch login from what a leader typed: 'name', '@name' or a twitch.tv link. null if it cannot be one.
export function readLogin(text) {
  const login = text.trim().replace(/^@/, '').replace(/^(https?:\/\/)?(www\.|m\.)?twitch\.tv\//i, '').replace(/[/?#].*$/, '');
  return /^[a-zA-Z0-9_]{3,25}$/.test(login) ? login.toLowerCase() : null;
}

// Talks to the Twitch API with an app token (client credentials), fetched when first needed and again when it expires.
export function twitchApi(clientId, clientSecret, fetchImpl = fetch) {
  let token = null;
  async function newToken() {
    const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' });
    const response = await fetchImpl('https://id.twitch.tv/oauth2/token', { method: 'POST', body, signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Twitch refused the client ID and secret (' + response.status + '). Check TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET.');
    token = (await response.json()).access_token;
  }
  async function get(path, key, values, extra = '') {
    if (!values.length) return [];
    const url = 'https://api.twitch.tv/helix/' + path + '?' + extra + values.map(value => key + '=' + encodeURIComponent(value)).join('&');
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!token) await newToken();
      const response = await fetchImpl(url, { headers: { 'Client-Id': clientId, Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(30000) });
      if (response.status === 401) { token = null; continue; } // expired: get a new one and try once more
      if (!response.ok) throw new Error('Twitch API ' + path + ' answered ' + response.status + '.');
      return (await response.json()).data;
    }
    throw new Error('Twitch API ' + path + ' kept refusing the app token.');
  }
  return {
    // [{ id, login, display_name, profile_image_url }] for the logins that exist
    users: logins => get('users', 'login', logins),
    // [{ id, user_id, title, game_name, started_at, thumbnail_url }] for those of the user IDs that are live (at most 100).
    // first=100: Twitch answers 20 at a time otherwise, and anyone past 20 would look offline.
    streams: userIds => get('streams', 'user_id', userIds, 'first=100&'),
    // [{ id, stream_id, user_id, user_login, title, created_at, duration, url }]: a channel's latest past broadcasts,
    // newest first. The one for a live stream is there while it runs, and its duration grows.
    archives: userId => get('videos', 'user_id', [userId], 'type=archive&first=10&'),
    // The same, for VOD IDs. One that does not exist (or was deleted) is not in the answer; Twitch answers 404 when
    // none of them exist, which is the same as an empty answer here.
    videos: ids => get('videos', 'id', ids).catch(error => {
      if (/ answered 404\./.test(error.message)) return [];
      throw error;
    }),
  };
}

// How long a streamer has to stay offline before their post comes down. The API can miss a live stream for a
// check or two, and a stream that drops and comes back within this time keeps its post.
export const offlineGrace = 3 * 60000;

// How often a live post's preview picture is refreshed. Twitch often shows a placeholder for the first minute.
export const previewRefresh = 10 * 60000;

// What a live post shows: when the title or game changes, or the preview is due a refresh, the post is redrawn.
export const shownKey = (stream, now) => stream.title + '\n' + stream.game_name + '\n' + Math.floor(now / previewRefresh);

// streamers: as stored, each { userId, messageId, streamId, shown, offlineSince }:
//   messageId is the live post (null if there is none), streamId the stream it is for, shown its shownKey,
//   offlineSince when the stream was first missing (null while live).
// streams: what Twitch says is live now. now: the time, in ms.
// Returns [{ type, streamer, stream }], one per streamer that needs something done:
//   post     a stream that has no post yet (delete the old post first, if there is one: it is for an earlier stream)
//   edit     the title or game changed, or the preview is due a refresh
//   missing  the stream is gone: note the time, the post stays for now
//   back     a missing stream is live again: forget the time
//   end      gone for offlineGrace: delete the post
// A stream whose post was deleted by hand is not posted again; its next stream is.
export function planLive(streamers, streams, now) {
  const live = new Map(streams.map(stream => [stream.user_id, stream]));
  const actions = [];
  for (const streamer of streamers) {
    const stream = live.get(streamer.userId);
    if (stream) {
      if (stream.id !== streamer.streamId) actions.push({ type: 'post', streamer, stream });
      else if (streamer.offlineSince) actions.push({ type: 'back', streamer, stream });
      else if (streamer.messageId && shownKey(stream, now) !== streamer.shown) actions.push({ type: 'edit', streamer, stream });
    } else if (streamer.messageId) {
      if (!streamer.offlineSince) actions.push({ type: 'missing', streamer });
      else if (now - streamer.offlineSince >= offlineGrace) actions.push({ type: 'end', streamer });
    }
  }
  return actions;
}

// The live post: a line naming the streamer, an embed with the title, game and preview, and a Watch button.
// Plain data in Discord's shape, so it can be tested; bot.mjs adds the role ping.
// now makes the preview's link new each time, or Discord shows its first copy of the picture forever.
export function liveMessage(streamer, stream, now = Date.now()) {
  const url = 'https://www.twitch.tv/' + streamer.login;
  const preview = stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720') + '?t=' + now;
  return {
    content: '🔴 **' + escapeMarkdown(streamer.name) + '** is live on Twitch!',
    embeds: [{
      color: 0x9146ff,
      author: { name: streamer.name, url, ...(streamer.avatar ? { icon_url: streamer.avatar } : {}) },
      title: (stream.title || 'Live on Twitch').slice(0, 256),
      url,
      fields: stream.game_name ? [{ name: 'Playing', value: stream.game_name.slice(0, 1024), inline: true }] : [],
      image: { url: preview },
      timestamp: stream.started_at,
      footer: { text: 'Live since' },
    }],
    components: [{ type: 1, components: [{ type: 2, style: 5, label: 'Watch stream', url }] }],
  };
}

const escapeMarkdown = text => text.replace(/[\\*_~`|>]/g, '\\$&');

// Keeping the list in step with player info. streamers: as stored, each with login and synced; logins: the Twitch
// logins players gave. Returns { add, drop }: the logins to look up and add, and the synced streamers no player
// gives any more (a channel added with /twitch is never dropped here).
export function planSync(streamers, logins) {
  const wanted = new Set(logins.map(login => login.toLowerCase()));
  const listed = new Set(streamers.map(each => each.login.toLowerCase()));
  return {
    add: [...wanted].filter(login => !listed.has(login)).sort(),
    drop: streamers.filter(each => each.synced && !wanted.has(each.login.toLowerCase())),
  };
}
