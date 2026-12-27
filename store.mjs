import { DatabaseSync } from 'node:sqlite';

// Remembers which lineup posts still need their followers cleared, so a restart does not lose them.
// file is a path, or ':memory:' in tests. home: the server the bot served before it served many (DISCORD_GUILD_ID),
// so the player info, Twitch channels and settings it kept then are moved to that server.
export function openStore(file, { home = null } = {}) {
  const db = new DatabaseSync(file);
  const columns = table => db.prepare('PRAGMA table_info(' + table + ')').all().map(column => column.name);
  // Moving what was kept before servers into home runs as one transaction: stopped half way, nothing has changed.
  const old = ['twitch_streamer', 'player_info'].filter(table => columns(table).length && !columns(table).includes('guild_id'));
  if (old.length && !home) {
    throw new Error('bot.db is from before the bot served many servers. Set DISCORD_GUILD_ID to the server it belonged to, so its '
      + old.join(' and ') + ' move there.');
  }
  db.exec('BEGIN');
  db.exec(`CREATE TABLE IF NOT EXISTS unfollow (
    thread_id TEXT PRIMARY KEY,
    due INTEGER NOT NULL,          -- when to clear it, in ms since 1970
    tries INTEGER NOT NULL DEFAULT 0
  )`);
  // Each lineup post's players, and the fixed top and bottom of its message, so the bot can redraw it after a change.
  db.exec(`CREATE TABLE IF NOT EXISTS lineup (
    thread_id TEXT PRIMARY KEY,
    spots TEXT NOT NULL,          -- JSON: member IDs, null for an open spot
    subs TEXT NOT NULL,           -- JSON: member IDs
    head TEXT NOT NULL,
    foot TEXT NOT NULL,
    quiet INTEGER NOT NULL DEFAULT 0 -- 1 for a test post: changes to it ping nobody
  )`);
  // JSON { seen, flagged }: whose availability for the game's hour the bot is watching (see watchAvailability)
  if (!db.prepare('PRAGMA table_info(lineup)').all().some(column => column.name === 'watch')) {
    db.exec('ALTER TABLE lineup ADD COLUMN watch TEXT');
  }
  // The game start (ms) the lineup was last reposted for, shortly before the game; null before that. A moved game
  // has a new start, so it is reposted again.
  if (!db.prepare('PRAGMA table_info(lineup)').all().some(column => column.name === 'reminded')) {
    db.exec('ALTER TABLE lineup ADD COLUMN reminded INTEGER');
  }
  // Every change to each lineup, for leaders (the History button). Kept 30 days after the change, past the game.
  db.exec(`CREATE TABLE IF NOT EXISTS lineup_history (
    thread_id TEXT NOT NULL,
    at INTEGER NOT NULL,           -- when, in ms since 1970
    text TEXT NOT NULL             -- what changed and who did it, with mentions
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS lineup_history_thread ON lineup_history (thread_id, at)');
  // The availability weeks the bot posted in each channel, with their messages, so a week is never posted twice
  // and its messages can be removed later even once chat has pushed them out of view.
  db.exec(`CREATE TABLE IF NOT EXISTS availability_week (
    channel_id TEXT NOT NULL,
    monday TEXT NOT NULL,          -- the week's Monday, as 2026-12-07
    message_ids TEXT NOT NULL,     -- JSON: the day posts and the closing line
    PRIMARY KEY (channel_id, monday)
  )`);
  // The nudges sent under each week, so each is sent once and the Sunday one can go when Wednesday's is sent.
  db.exec(`CREATE TABLE IF NOT EXISTS availability_nudge (
    channel_id TEXT NOT NULL,
    monday TEXT NOT NULL,          -- the week's Monday, as 2026-12-07
    kind TEXT NOT NULL,            -- 'sunday' or 'wednesday'
    message_id TEXT,               -- null when nobody needed a nudge
    PRIMARY KEY (channel_id, monday, kind)
  )`);
  // The players each nudge also messaged directly, so a restart never messages anyone twice.
  db.exec(`CREATE TABLE IF NOT EXISTS availability_nudge_dm (
    channel_id TEXT NOT NULL,
    monday TEXT NOT NULL,
    kind TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (channel_id, monday, kind, user_id)
  )`);
  const getDms = db.prepare('SELECT user_id AS userId FROM availability_nudge_dm WHERE channel_id = ? AND monday = ? AND kind = ?');
  const saveDm = db.prepare('INSERT OR IGNORE INTO availability_nudge_dm (channel_id, monday, kind, user_id) VALUES (?, ?, ?, ?)');
  const dropOldDms = db.prepare('DELETE FROM availability_nudge_dm WHERE channel_id = ? AND monday < ?');
  const getNudges = db.prepare('SELECT kind, message_id AS messageId FROM availability_nudge WHERE channel_id = ? AND monday = ? ORDER BY kind');
  const saveNudge = db.prepare('INSERT OR REPLACE INTO availability_nudge (channel_id, monday, kind, message_id) VALUES (?, ?, ?, ?)');
  const getLiveNudges = db.prepare(`SELECT monday, kind, message_id AS messageId FROM availability_nudge
    WHERE channel_id = ? AND monday >= ? AND message_id IS NOT NULL ORDER BY monday, kind`);
  const getOldNudges =db.prepare('SELECT message_id AS messageId FROM availability_nudge WHERE channel_id = ? AND monday < ? AND message_id IS NOT NULL');
  const dropOldNudges = db.prepare('DELETE FROM availability_nudge WHERE channel_id = ? AND monday < ?');
  // The Twitch channels whose go-live posts each server's bot makes, and each one's current live post there.
  // Kept per server: two servers can follow the same channel, each with its own post.
  db.exec(`CREATE TABLE IF NOT EXISTS twitch_streamer (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,         -- Twitch's ID for the channel; the login can change
    login TEXT NOT NULL,
    name TEXT NOT NULL,            -- the display name
    avatar TEXT,
    message_id TEXT,               -- the live post, null when there is none
    stream_id TEXT,                -- the stream it was posted for
    shown TEXT,                    -- the title and game it shows
    offline_since INTEGER,         -- when the stream went missing, in ms since 1970
    synced INTEGER NOT NULL DEFAULT 0, -- 1 for a channel that came from player info, 0 for one added by /twitch
    PRIMARY KEY (guild_id, user_id)
  )`);
  // From before servers: one list, with no server column. Moved to home.
  if (old.includes('twitch_streamer')) {
    const synced = columns('twitch_streamer').includes('synced') ? 'synced' : '0';
    db.exec('ALTER TABLE twitch_streamer RENAME TO twitch_streamer_old');
    db.exec(`CREATE TABLE twitch_streamer (guild_id TEXT NOT NULL, user_id TEXT NOT NULL, login TEXT NOT NULL, name TEXT NOT NULL,
      avatar TEXT, message_id TEXT, stream_id TEXT, shown TEXT, offline_since INTEGER, synced INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (guild_id, user_id))`);
    db.prepare(`INSERT INTO twitch_streamer SELECT ?, user_id, login, name, avatar, message_id, stream_id, shown, offline_since, ` + synced
      + ' FROM twitch_streamer_old').run(home);
    db.exec('DROP TABLE twitch_streamer_old');
  }
  const twitchColumns = 'user_id AS userId, login, name, avatar, message_id AS messageId, stream_id AS streamId, shown, offline_since AS offlineSince, synced';
  const getStreamers = db.prepare('SELECT ' + twitchColumns + ' FROM twitch_streamer WHERE guild_id = ? ORDER BY login');
  const getAllStreamers = db.prepare('SELECT DISTINCT user_id AS userId FROM twitch_streamer');
  const addStreamer = db.prepare(`INSERT INTO twitch_streamer (guild_id, user_id, login, name, avatar, synced) VALUES (?, ?, ?, ?, ?, 0)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET login = excluded.login, name = excluded.name, avatar = excluded.avatar, synced = 0`);
  // From player info: a channel already on the list keeps how it got there.
  const syncStreamer = db.prepare(`INSERT INTO twitch_streamer (guild_id, user_id, login, name, avatar, synced) VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET login = excluded.login, name = excluded.name, avatar = excluded.avatar`);
  const setLive = db.prepare('UPDATE twitch_streamer SET message_id = ?, stream_id = ?, shown = ?, offline_since = ? WHERE guild_id = ? AND user_id = ?');
  const dropStreamer = db.prepare('DELETE FROM twitch_streamer WHERE guild_id = ? AND user_id = ?');
  // The patch notes pages and dated updates already handled, so each is posted once.
  db.exec(`CREATE TABLE IF NOT EXISTS patch_note (
    key TEXT PRIMARY KEY,          -- 'page:<path>' or 'update:<path>#<date>'
    handled INTEGER NOT NULL       -- when, in ms since 1970
  )`);
  const getNotes = db.prepare('SELECT key FROM patch_note');
  const addNote = db.prepare('INSERT OR IGNORE INTO patch_note (key, handled) VALUES (?, ?)');
  // Each member's player info from the form, and the message that lists everyone.
  // Each server keeps its own list: a member of two servers can be on both.
  const playerTable = `(
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    activision TEXT NOT NULL,      -- as Name#1234567
    platform TEXT NOT NULL,        -- 'PC', 'PlayStation' or 'Xbox'
    twitch TEXT,                   -- Twitch login, null if they do not stream
    updated INTEGER NOT NULL,      -- when, in ms since 1970
    PRIMARY KEY (guild_id, user_id)
  )`;
  db.exec('CREATE TABLE IF NOT EXISTS player_info ' + playerTable);
  if (old.includes('player_info')) { // from before servers: moved to home
    db.exec('ALTER TABLE player_info RENAME TO player_info_old');
    db.exec('CREATE TABLE player_info ' + playerTable);
    db.prepare('INSERT INTO player_info SELECT ?, user_id, activision, platform, twitch, updated FROM player_info_old').run(home);
    db.exec('DROP TABLE player_info_old');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS setting (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);
  // Settings from before servers, keyed without one: the player list's place and members' open tickets.
  // One already moved (an older version ran again since) keeps the newer value.
  if (home) {
    db.prepare("UPDATE OR IGNORE setting SET key = 'player_panel:' || ? WHERE key = 'player_panel'").run(home);
    db.prepare("UPDATE OR IGNORE setting SET key = 'ticket:' || ? || ':' || substr(key, 8) WHERE key GLOB 'ticket:[0-9]*' AND key NOT GLOB 'ticket:*:*'").run(home);
    db.exec("DELETE FROM setting WHERE key = 'player_panel' OR (key GLOB 'ticket:[0-9]*' AND key NOT GLOB 'ticket:*:*')");
  }
  db.exec('COMMIT');
  // Each server's setup from /setup, as JSON (config.mjs).
  db.exec(`CREATE TABLE IF NOT EXISTS guild_config (
    guild_id TEXT PRIMARY KEY,
    config TEXT NOT NULL
  )`);
  const getConfig = db.prepare('SELECT config FROM guild_config WHERE guild_id = ?');
  const getConfigs = db.prepare('SELECT guild_id AS guildId, config FROM guild_config');
  const saveConfig = db.prepare('INSERT OR REPLACE INTO guild_config (guild_id, config) VALUES (?, ?)');
  const getPlayers = db.prepare('SELECT user_id AS userId, activision, platform, twitch FROM player_info WHERE guild_id = ? ORDER BY activision');
  const getPlayer = db.prepare('SELECT user_id AS userId, activision, platform, twitch FROM player_info WHERE guild_id = ? AND user_id = ?');
  const savePlayer = db.prepare('INSERT OR REPLACE INTO player_info (guild_id, user_id, activision, platform, twitch, updated) VALUES (?, ?, ?, ?, ?, ?)');
  const dropPlayer = db.prepare('DELETE FROM player_info WHERE guild_id = ? AND user_id = ?');
  const getSetting = db.prepare('SELECT value FROM setting WHERE key = ?');
  const saveSetting = db.prepare('INSERT OR REPLACE INTO setting (key, value) VALUES (?, ?)');
  const dropSetting = db.prepare('DELETE FROM setting WHERE key = ?');
  const saveWeek = db.prepare('INSERT OR REPLACE INTO availability_week (channel_id, monday, message_ids) VALUES (?, ?, ?)');
  const getWeeks = db.prepare('SELECT monday, message_ids FROM availability_week WHERE channel_id = ? ORDER BY monday');
  const dropWeek = db.prepare('DELETE FROM availability_week WHERE channel_id = ? AND monday = ?');
  const saveLineup = db.prepare('INSERT OR REPLACE INTO lineup (thread_id, spots, subs, head, foot, quiet, watch, reminded) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const getLineup = db.prepare('SELECT spots, subs, head, foot, quiet, watch, reminded FROM lineup WHERE thread_id = ?');
  const dropLineup = db.prepare('DELETE FROM lineup WHERE thread_id = ?');
  const addHistory = db.prepare('INSERT INTO lineup_history (thread_id, at, text) VALUES (?, ?, ?)');
  const getHistory = db.prepare('SELECT at, text FROM lineup_history WHERE thread_id = ? ORDER BY at, rowid');
  const dropOldHistory = db.prepare('DELETE FROM lineup_history WHERE at < ?');
  const liveLineups = db.prepare('SELECT lineup.thread_id AS threadId FROM lineup JOIN unfollow ON unfollow.thread_id = lineup.thread_id');
  const add = db.prepare('INSERT OR REPLACE INTO unfollow (thread_id, due, tries) VALUES (?, ?, 0)');
  const due = db.prepare('SELECT thread_id AS threadId, tries FROM unfollow WHERE due <= ? ORDER BY due');
  const done = db.prepare('DELETE FROM unfollow WHERE thread_id = ?');
  const retry = db.prepare('UPDATE unfollow SET tries = tries + 1, due = ? WHERE thread_id = ?');
  return {
    add: (threadId, when) => { add.run(threadId, when); },
    due: now => due.all(now),
    done: threadId => { done.run(threadId); },
    retry: (threadId, when) => { retry.run(when, threadId); },
    saveLineup: (threadId, { spots, subs, head, foot, quiet = false, watch = null, reminded = null }) => {
      saveLineup.run(threadId, JSON.stringify(spots), JSON.stringify(subs), head, foot, quiet ? 1 : 0, watch ? JSON.stringify(watch) : null,
        reminded);
    },
    // { spots, subs, head, foot, quiet, watch, reminded }, or null for a post the bot has no lineup for
    lineup: threadId => {
      const row = getLineup.get(threadId);
      return row
        ? { spots: JSON.parse(row.spots), subs: JSON.parse(row.subs), head: row.head, foot: row.foot, quiet: row.quiet === 1,
          watch: row.watch ? JSON.parse(row.watch) : null, reminded: row.reminded ?? null }
        : null;
    },
    dropLineup: threadId => { dropLineup.run(threadId); },
    addHistory: (threadId, at, text) => { addHistory.run(threadId, at, text); },
    // [{ at, text }], oldest first
    history: threadId => getHistory.all(threadId).map(row => ({ ...row })),
    dropOldHistory: before => { dropOldHistory.run(before); },
    // The thread IDs of lineups whose game has not finished yet (their followers are still to be cleared)
    liveLineups: () => liveLineups.all().map(row => row.threadId),
    // monday is a date string such as '2026-12-07'.
    saveWeek: (channelId, monday, messageIds) => { saveWeek.run(channelId, monday, JSON.stringify(messageIds)); },
    // [{ monday, messageIds }], oldest first
    weeks: channelId => getWeeks.all(channelId)
      .map(row => ({ monday: row.monday, messageIds: JSON.parse(row.message_ids) })),
    dropWeek: (channelId, monday) => { dropWeek.run(channelId, monday); },
    // [{ kind, messageId }]: the nudges sent under that week
    nudges: (channelId, monday) => getNudges.all(channelId, monday).map(row => ({ ...row })),
    saveNudge: (channelId, monday, kind, messageId = null) => { saveNudge.run(channelId, monday, kind, messageId); },
    // [{ monday, kind, messageId }]: the nudges up for weeks from the given Monday on
    liveNudges: (channelId, from) => getLiveNudges.all(channelId, from).map(row => ({ ...row })),
    // The message IDs of nudges for weeks before the given Monday, so they can be removed
    oldNudges: (channelId, before) => getOldNudges.all(channelId, before).map(row => row.messageId),
    dropOldNudges: (channelId, before) => { dropOldNudges.run(channelId, before); dropOldDms.run(channelId, before); },
    // The user IDs a nudge messaged directly, as a Set
    nudgeDms: (channelId, monday, kind) => new Set(getDms.all(channelId, monday, kind).map(row => row.userId)),
    saveNudgeDm: (channelId, monday, kind, userId) => { saveDm.run(channelId, monday, kind, userId); },
    // A server's list: [{ userId, login, name, avatar, messageId, streamId, shown, offlineSince, synced }], by login.
    // synced is true for a channel that came from player info
    streamers: guildId => getStreamers.all(guildId).map(row => ({ ...row, synced: row.synced === 1 })),
    // The Twitch IDs any server follows, once each
    allStreamers: () => getAllStreamers.all().map(row => row.userId),
    // Adds a channel to a server's list, or updates its login, name and picture if it is already there.
    addStreamer: (guildId, { userId, login, name, avatar = null }) => { addStreamer.run(guildId, userId, login, name, avatar); },
    // The same, for a channel from player info
    syncStreamer: (guildId, { userId, login, name, avatar = null }) => { syncStreamer.run(guildId, userId, login, name, avatar); },
    setLive: (guildId, userId, { messageId = null, streamId = null, shown = null, offlineSince = null }) => {
      setLive.run(messageId, streamId, shown, offlineSince, guildId, userId);
    },
    dropStreamer: (guildId, userId) => { dropStreamer.run(guildId, userId); },
    // Set of the patch notes keys already handled
    patchNotes: () => new Set(getNotes.all().map(row => row.key)),
    markPatchNotes: keys => { for (const key of keys) addNote.run(key, Date.now()); },
    // A server's list: [{ userId, activision, platform, twitch }]
    players: guildId => getPlayers.all(guildId).map(row => ({ ...row })),
    // { userId, activision, platform, twitch }, or null
    player: (guildId, userId) => { const row = getPlayer.get(guildId, userId); return row ? { ...row } : null; },
    savePlayer: (guildId, userId, { activision, platform, twitch = null }) => {
      savePlayer.run(guildId, userId, activision, platform, twitch, Date.now());
    },
    // true if they had info to remove
    dropPlayer: (guildId, userId) => dropPlayer.run(guildId, userId).changes > 0,
    // A server's setup (config.mjs), or null before /setup
    config: guildId => { const row = getConfig.get(guildId); return row ? JSON.parse(row.config) : null; },
    // [{ guildId, config }]: every server that has one
    configs: () => getConfigs.all().map(row => ({ guildId: row.guildId, config: JSON.parse(row.config) })),
    saveConfig: (guildId, config) => { saveConfig.run(guildId, JSON.stringify(config)); },
    setting: key => getSetting.get(key)?.value ?? null,
    saveSetting: (key, value) => { saveSetting.run(key, value); },
    dropSetting: key => { dropSetting.run(key); },
    close: () => db.close(),
  };
}
