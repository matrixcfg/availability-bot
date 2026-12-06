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
    close: () => db.close(),
  };
}
