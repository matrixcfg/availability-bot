// Scoreboard scans: which Twitch stream was which lineup game, when its VOD is ready, talking to the GPU worker that
// finds the final scoreboards, and what the results post says. Nothing here talks to Discord; bot.mjs does that.

const minute = 60000;
const hour = 60 * minute;
// A stream gone this long has ended: long enough that one missed Twitch check isn't taken as the end, short so the
// scan starts soon. A drop and reconnect after this is a new stream, scanned as a backup (see backupPlan).
export const offlineGrace = 2 * minute;
export const vodWait = 3 * hour; // a VOD that has not shown up this long after the stream is not coming
export const vodPoll = minute;
export const maxTries = 6;

// A Twitch VOD ID from what a leader typed: a twitch.tv/videos link or the number. null if it cannot be one.
export function readVideoId(text) {
  const clean = (text ?? '').trim();
  const match = /^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/videos\/(\d{5,15})(?:[/?#].*)?$/i.exec(clean) ?? /^(\d{5,15})$/.exec(clean);
  return match ? match[1] : null;
}

// Twitch's '1h11m2s' as seconds.
export function durationSeconds(text) {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text ?? '');
  return match && text ? (Number(match[1] ?? 0) * 3600) + (Number(match[2] ?? 0) * 60) + Number(match[3] ?? 0) : null;
}

// Names compared without case, spaces and punctuation: 'Other-Team', 'other team' and 'OTHER TEAM' are the same.
// Letters such as Ø and symbols such as * stay: 'NØX' is not 'NX', and '5*' is not '5'.
export const normal = text => (text ?? '').normalize('NFKC').toLowerCase().replace(/[\s\-_.,:;'"!?|~`]+/g, '');

// The opponent in a lineup post title: '5*' from '[TEST] NØX vs 5* (Chall) 12/5 @ 10pm ET'. null if it has none.
export function threadOpponent(title) {
  const match = /^(?:\[TEST\]\s*)?.+?\s+vs\.?\s+(.+?)(?:\s+\([^()]*\))?\s+\d{1,2}\/\d{1,2}\s+@\s/i.exec(title ?? '');
  return match ? match[1].trim() : null;
}

// The opponent in a stream title: what follows the last 'vs', up to a separator such as ' | ' or ' - '.
// 'NØX vs Other Team | CBL week 3' gives 'Other Team'. null without a 'vs'.
export function streamOpponent(title) {
  const parts = (title ?? '').split(/\s+vs\.?\s+/i);
  if (parts.length < 2) return null;
  return parts.at(-1).split(/\s+[|\-–—•/]\s+|\s*[[(]/)[0].trim() || null;
}

export function titleMatches(streamTitle, threadTitle) {
  const ours = normal(streamOpponent(streamTitle));
  return Boolean(ours) && ours === normal(threadOpponent(threadTitle));
}

// The lineup game a live stream is for, going by its title: games [{ threadId, title, start }]; at: when the title
// was seen. Only a game starting from 6 hours before then to 3 hours after counts; of those, the nearest. null if none.
export function matchByTitle(streamTitle, games, at) {
  const near = games.filter(game => game.start >= at - 6 * hour && game.start <= at + 3 * hour && titleMatches(streamTitle, game.title));
  return near.sort((a, b) => Math.abs(a.start - at) - Math.abs(b.start - at))[0] ?? null;
}

// For a stream whose title named no game: the one game that started while it was on (or up to 30 minutes before
// it began). games: those the streamer could have played in. null when there is none, or more than one.
export function matchByTime({ startedAt, endedAt }, games) {
  const during = games.filter(game => game.start >= startedAt - 30 * minute && game.start <= endedAt);
  return during.length === 1 ? during[0] : null;
}

// Which game each scoreboard belongs to, when one stream was for more than one game (its title changed to the next
// opponent). found: [{ offset }] in seconds from the VOD start; links: [{ threadId, seenAt }] in the order seen.
// A scoreboard goes to the last game whose title was up before it; one before any title, to the first game.
// Returns [{ link, games }] in link order, only links that got a game.
export function assignGames(found, links, startedAt) {
  const groups = links.map(link => ({ link, games: [] }));
  for (const game of found) {
    const at = startedAt + game.offset * 1000;
    const index = Math.max(0, links.findLastIndex(link => link.seenAt <= at));
    groups[index]?.games.push(game);
  }
  return groups.filter(group => group.games.length);
}

// The Twitch channels a server's games are streamed on: [{ userId, login, name }]. Older setups kept one, as streamer.
export const streamersOf = scoreboards => scoreboards?.streamers ?? (scoreboards?.streamer ? [scoreboards.streamer] : []);

// One result per game when more than one teammate streams it: the first VOD ready is scanned, and the others wait as
// backups. scan: one whose VOD is ready; others: the server's other scans. Returns { links, wait }: its games that no
// scan has posted results for yet (none left: it has nothing to do), and whether another scan of one of them is under
// way, so this one waits. A scan that fails or finds no scoreboards marks nothing posted, so a backup then goes ahead.
// The same streamer's other stream is not a backup: it is the rest of the game after a drop and reconnect, so what it
// posted doesn't stop this one.
const sameStreamer = (a, b) => Boolean(a.userId) && a.userId === b.userId;
export function backupPlan(scan, others) {
  const shares = other => other.id !== scan.id && other.links.some(link => scan.links.some(mine => mine.threadId === link.threadId));
  const posted = new Set(others.filter(other => other.id !== scan.id && other.state === 'done' && !sameStreamer(other, scan))
    .flatMap(other => other.links.filter(link => link.posted).map(link => link.threadId)));
  const links = scan.links.filter(link => !posted.has(link.threadId));
  const wait = links.length > 0 && others.some(other => shares(other) && ['queued', 'running', 'posting'].includes(other.state)
    && other.links.some(link => links.some(mine => mine.threadId === link.threadId)));
  return { links, wait };
}

// Whether a stream that has gone offline came back: the same streamer is live again for one of its games (a drop and
// reconnect gives a new stream). Its VOD is then not scanned until the new stream ends too, so it isn't scanned half done.
export function reconnected(scan, others) {
  return others.some(other => other.id !== scan.id && other.state === 'live' && sameStreamer(other, scan)
    && (other.links.length === 0 || other.links.some(link => scan.links.some(mine => mine.threadId === link.threadId))));
}

// 4271 seconds as '01:11:11', and as Twitch's ?t= value '1h11m11s'.
export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(part => String(part).padStart(2, '0')).join(':');
}
export const twitchTime = seconds => {
  const s = Math.max(0, Math.floor(seconds));
  return Math.floor(s / 3600) + 'h' + (Math.floor(s / 60) % 60) + 'm' + (s % 60) + 's';
};
export const videoUrl = (videoId, seconds = null) => 'https://www.twitch.tv/videos/' + videoId + (seconds === null ? '' : '?t=' + twitchTime(seconds));

// Wins and losses: games [{ result: 'victory' | 'defeat' }].
export function series(games) {
  const wins = games.filter(game => game.result === 'victory').length;
  return { wins, losses: games.filter(game => game.result === 'defeat').length };
}

const resultWord = { victory: 'Victory', defeat: 'Defeat' };

// The first message of a results post. title: the lineup post's title, or null for a scan of a VOD alone.
export function resultsHead({ title, videoId, games, matchedBy }) {
  const { wins, losses } = series(games);
  const lines = [
    '🏆 **Clan battle results**' + (title ? ': ' + title : ''),
    'Games played: ' + games.length + (games.length ? ' · Series: ' + wins + '-' + losses : '') + ' · [VOD](<' + videoUrl(videoId) + '>)',
  ];
  if (matchedBy === 'time') lines.push("*The stream title didn't name this game; it was matched by the time it was played.*");
  if (!games.length) lines.push('No final scoreboards were found in the VOD. A leader can check it and run `/scoreboards scan` again.');
  if (games.some(game => game.review)) lines.push('⚠️ Some results need a leader to check them (marked below).');
  return lines.join('\n');
}

// One game's message, which carries its screenshot. number counts from 1.
export function gameText(game, number, videoId) {
  const score = Number.isInteger(game.us) && Number.isInteger(game.them) ? game.us + '-' + game.them : 'score unread';
  const lines = [
    '**Game ' + number + (game.map ? ' — ' + game.map : '') + '**',
    (resultWord[game.result] ?? 'Result unread') + ' | ' + score,
    'VOD timestamp: [' + clock(game.offset) + '](<' + videoUrl(videoId, game.offset) + '>)',
  ];
  if (game.review) lines.push('⚠️ Check this one' + (game.why ? ': ' + game.why : '') + '.');
  return lines.join('\n');
}

// What a scan shows while it runs, in its one progress message.
export function progressText(scan, job = null) {
  const what = scan.title ? '**' + scan.title + '**' : 'VOD ' + scan.videoId;
  const lines = ['🔎 Scoreboard scan #' + scan.id + ' for ' + what];
  if (scan.state === 'queued') lines.push('Waiting for the scanner…');
  else if (scan.state === 'running') lines.push(job?.progress ? job.progress : 'Scanning…');
  else if (scan.state === 'posting') lines.push('Posting the results…');
  else if (scan.state === 'failed') lines.push('❌ Failed: ' + (scan.error ?? 'unknown error') + '. A leader can try again with `/scoreboards retry ' + scan.id + '`.');
  else if (scan.state === 'cancelled') lines.push('Cancelled.');
  else if (scan.state === 'done') lines.push('✅ Done: results below.');
  if (scan.tries && scan.state !== 'failed') lines.push('*(try ' + (scan.tries + 1) + ' of ' + maxTries + ')*');
  return lines.join('\n');
}

// How long to wait before trying a failed step again: 2, 4, 8, 16, 30, 30 minutes.
export const retryDelay = tries => Math.min(30, 2 ** tries) * minute;

// /scoreboards status: one line a scan, newest first.
const stateWord = { live: 'stream live', waiting: 'waiting for the VOD', standby: "backup (another stream's VOD is being scanned)", queued: 'queued', running: 'scanning', posting: 'posting',
  done: 'done', failed: 'failed', cancelled: 'cancelled', novod: 'no VOD', ignored: 'no game' };
export function statusText(scans, now) {
  if (!scans.length) return 'No scoreboard scans yet.';
  return scans.map(scan => '`#' + scan.id + '` ' + (stateWord[scan.state] ?? scan.state) + ' · '
    + (scan.title ?? (scan.videoId ? 'VOD ' + scan.videoId : 'stream ' + scan.streamId))
    + (scan.error && scan.state !== 'done' ? ' · ' + scan.error : '') + ' · <t:' + Math.floor((scan.updated ?? now) / 1000) + ':R>').join('\n');
}

// The GPU worker's HTTP API, on the LAN. Every call carries the shared secret.
//   POST   /jobs                {videoId, url}          -> { id }   (the same videoId again gives the same job)
//   GET    /jobs/:id                                    -> { state: queued|downloading|scanning|done|failed, progress, error,
//                                                            games: [{ offset, result, us, them, map, review, why, file }] }
//   GET    /jobs/:id/files/:name                        -> the PNG, as saved from the video
//   DELETE /jobs/:id                                    -> stops it and removes its files
export function workerApi(baseUrl, secret, fetchImpl = fetch) {
  const call = async (method, path, body) => {
    const response = await fetchImpl(baseUrl.replace(/\/$/, '') + path, {
      method,
      headers: { Authorization: 'Bearer ' + secret, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(method === 'GET' && path.includes('/files/') ? 120000 : 20000),
    }).catch(error => {
      throw new Error('the scanner did not answer (' + (error.name === 'TimeoutError' ? 'timed out' : error.cause?.code ?? error.message) + ')');
    });
    if (response.status === 404 && method !== 'POST') return null;
    if (!response.ok) throw new Error('the scanner answered ' + response.status);
    return response;
  };
  return {
    submit: async (videoId, url) => (await (await call('POST', '/jobs', { videoId, url })).json()).id,
    job: async id => { const response = await call('GET', '/jobs/' + encodeURIComponent(id)); return response ? response.json() : null; },
    file: async (id, name) => {
      const response = await call('GET', '/jobs/' + encodeURIComponent(id) + '/files/' + encodeURIComponent(name));
      return response ? Buffer.from(await response.arrayBuffer()) : null;
    },
    remove: async id => { await call('DELETE', '/jobs/' + encodeURIComponent(id)); },
  };
}

// The biggest file a server takes in one message, by its boost level.
export const uploadLimit = premiumTier => (premiumTier >= 3 ? 100 : premiumTier === 2 ? 50 : 10) * 1024 * 1024;
