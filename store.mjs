import { DatabaseSync } from 'node:sqlite';

// Remembers which lineup posts still need their followers cleared, so a restart does not lose them.
// file is a path, or ':memory:' in tests.
export function openStore(file) {
  const db = new DatabaseSync(file);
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
  // The availability weeks the bot posted in each channel, with their messages, so a week is never posted twice
  // and its messages can be removed later even once chat has pushed them out of view.
  db.exec(`CREATE TABLE IF NOT EXISTS availability_week (
    channel_id TEXT NOT NULL,
    monday TEXT NOT NULL,          -- the week's Monday, as 2026-12-07
    message_ids TEXT NOT NULL,     -- JSON: the day posts and the closing line
    PRIMARY KEY (channel_id, monday)
  )`);
  const saveWeek = db.prepare('INSERT OR REPLACE INTO availability_week (channel_id, monday, message_ids) VALUES (?, ?, ?)');
  const getWeeks = db.prepare('SELECT monday, message_ids FROM availability_week WHERE channel_id = ? ORDER BY monday');
  const dropWeek = db.prepare('DELETE FROM availability_week WHERE channel_id = ? AND monday = ?');
  const saveLineup = db.prepare('INSERT OR REPLACE INTO lineup (thread_id, spots, subs, head, foot, quiet) VALUES (?, ?, ?, ?, ?, ?)');
  const getLineup = db.prepare('SELECT spots, subs, head, foot, quiet FROM lineup WHERE thread_id = ?');
  const dropLineup = db.prepare('DELETE FROM lineup WHERE thread_id = ?');
  const add = db.prepare('INSERT OR REPLACE INTO unfollow (thread_id, due, tries) VALUES (?, ?, 0)');
  const due = db.prepare('SELECT thread_id AS threadId, tries FROM unfollow WHERE due <= ? ORDER BY due');
  const done = db.prepare('DELETE FROM unfollow WHERE thread_id = ?');
  const retry = db.prepare('UPDATE unfollow SET tries = tries + 1, due = ? WHERE thread_id = ?');
  return {
    add: (threadId, when) => { add.run(threadId, when); },
    due: now => due.all(now),
    done: threadId => { done.run(threadId); },
    retry: (threadId, when) => { retry.run(when, threadId); },
    saveLineup: (threadId, { spots, subs, head, foot, quiet = false }) => {
      saveLineup.run(threadId, JSON.stringify(spots), JSON.stringify(subs), head, foot, quiet ? 1 : 0);
    },
    // { spots, subs, head, foot, quiet }, or null for a post the bot has no lineup for
    lineup: threadId => {
      const row = getLineup.get(threadId);
      return row
        ? { spots: JSON.parse(row.spots), subs: JSON.parse(row.subs), head: row.head, foot: row.foot, quiet: row.quiet === 1 }
        : null;
    },
    dropLineup: threadId => { dropLineup.run(threadId); },
    // monday is a date string such as '2026-12-07'.
    saveWeek: (channelId, monday, messageIds) => { saveWeek.run(channelId, monday, JSON.stringify(messageIds)); },
    // [{ monday, messageIds }], oldest first
    weeks: channelId => getWeeks.all(channelId)
      .map(row => ({ monday: row.monday, messageIds: JSON.parse(row.message_ids) })),
    dropWeek: (channelId, monday) => { dropWeek.run(channelId, monday); },
    close: () => db.close(),
  };
}
