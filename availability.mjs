import { DatabaseSync } from 'node:sqlite';

export const slots = ['7 PM', '8 PM', '9 PM', '10 PM', '11 PM', '12 AM'];
export const unavailable = slots.length;

export function weekStart(value, timezone, now = new Date()) {
  if (!value) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      }).formatToParts(now).map(({ type, value }) => [type, value]),
    );
    const today = new Date(parts.year + '-' + parts.month + '-' + parts.day + 'T00:00:00Z');
    today.setUTCDate(today.getUTCDate() + ((8 - today.getUTCDay()) % 7 || 7));
    return today.toISOString().slice(0, 10);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2000-01-01' || value > '2099-12-31') {
    throw new Error('Enter a Monday as YYYY-MM-DD.');
  }
  const day = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== value || day.getUTCDay() !== 1) {
    throw new Error('Enter a valid Monday as YYYY-MM-DD.');
  }
  return value;
}

export function dayLabel(week, day) {
  const date = new Date(week + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + day);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'numeric', day: 'numeric',
  }).format(date).replace(',', '');
}

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS polls (
      id INTEGER PRIMARY KEY,
      channel TEXT NOT NULL,
      week TEXT NOT NULL,
      timezone TEXT NOT NULL,
      UNIQUE (channel, week)
    );
    CREATE TABLE IF NOT EXISTS messages (
      poll INTEGER NOT NULL REFERENCES polls(id),
      day INTEGER NOT NULL CHECK(day BETWEEN 0 AND 6),
      message TEXT NOT NULL,
      PRIMARY KEY (poll, day)
    );
    CREATE TABLE IF NOT EXISTS boards (
      poll INTEGER PRIMARY KEY REFERENCES polls(id),
      message TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS votes (
      poll INTEGER NOT NULL REFERENCES polls(id),
      day INTEGER NOT NULL CHECK(day BETWEEN 0 AND 6),
      slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 6),
      user TEXT NOT NULL,
      PRIMARY KEY (poll, day, user, slot)
    );
  `);
  const find = db.prepare('SELECT * FROM polls WHERE channel = ? AND week = ?');
  const message = db.prepare('SELECT message FROM messages WHERE poll = ? AND day = ?');
  const board = db.prepare('SELECT message FROM boards WHERE poll = ?');
  const saveBoard = db.prepare('INSERT OR REPLACE INTO boards VALUES (?, ?)');
  const votes = db.prepare('SELECT day, slot, user FROM votes WHERE poll = ? ORDER BY day, slot, user');
  const insertPoll = db.prepare('INSERT OR IGNORE INTO polls(channel, week, timezone) VALUES (?, ?, ?)');
  const saveMessage = db.prepare('INSERT OR REPLACE INTO messages VALUES (?, ?, ?)');
  const removeVote = db.prepare('DELETE FROM votes WHERE poll = ? AND day = ? AND user = ? AND slot = ?');
  const clearDay = db.prepare('DELETE FROM votes WHERE poll = ? AND day = ? AND user = ?');
  const insertVote = db.prepare('INSERT INTO votes(poll, day, user, slot) VALUES (?, ?, ?, ?)');
  const getPoll = db.prepare('SELECT * FROM polls WHERE id = ?');
  const latest = db.prepare('SELECT * FROM polls WHERE channel = ? ORDER BY week DESC LIMIT 1');
  return {
    find: (channel, week) => find.get(channel, week),
    latest: channel => latest.get(channel),
    poll: id => getPoll.get(id),
    create(channel, week, timezone) {
      insertPoll.run(channel, week, timezone);
      return find.get(channel, week);
    },
    message: (poll, day) => message.get(poll, day)?.message,
    saveMessage: (poll, day, id) => saveMessage.run(poll, day, id),
    board: poll => board.get(poll)?.message,
    saveBoard: (poll, id) => saveBoard.run(poll, id),
    votes: poll => votes.all(poll),
    toggle(poll, day, user, slot) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const removed = removeVote.run(poll, day, user, slot).changes > 0;
        if (!removed) {
          if (slot === unavailable) clearDay.run(poll, day, user);
          else removeVote.run(poll, day, user, unavailable);
          insertVote.run(poll, day, user, slot);
        }
        db.exec('COMMIT');
        return !removed;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}

export function tally(votes) {
  const days = Array.from({ length: 7 }, () => Array.from({ length: 7 }, () => []));
  for (const { day, slot, user } of votes) days[day][slot].push(user);
  return days;
}

export function boardContent(poll, votes) {
  const counts = tally(votes);
  const headings = ['Day', '7p', '8p', '9p', '10p', '11p', '12a', 'Out'];
  const width = Math.max(3, String(Math.max(...counts.flat().map(users => users.length))).length);
  const line = (day, cells) => day.padEnd(4) + cells.map(cell => String(cell).padStart(width)).join(' ');
  const table = [
    line(headings[0], headings.slice(1)),
    ...counts.map((times, day) => line(dayLabel(poll.week, day).slice(0, 3),
      times.map(users => users.length || '-'))),
  ].join('\n');

  const bestCount = Math.max(...counts.flatMap(day => day.slice(0, slots.length).map(users => users.length)));
  const best = counts.flatMap((times, day) => slots.flatMap((time, slot) =>
    bestCount > 0 && times[slot].length === bestCount
      ? [dayLabel(poll.week, day).slice(0, 3) + ' ' + time] : []));
  const leaders = best.slice(0, 3).join(', ') + (best.length > 3 ? ' +' + (best.length - 3) + ' tied' : '');
  const responses = new Set(votes.map(vote => vote.user)).size;
  const fence = String.fromCharCode(96).repeat(3);
  return [
    '## Availability · ' + dayLabel(poll.week, 0) + ' – ' + dayLabel(poll.week, 6),
    '-# ' + poll.timezone + ' · 12 AM is the end of each evening · Out = unavailable',
    fence + '\n' + table + '\n' + fence,
    (best.length ? '**Most available**  ' + leaders + ' (' + bestCount + ')' : 'No times selected yet.'),
    '-# ' + responses + (responses === 1 ? ' person responded' : ' people responded') +
      ' · Use the dropdown to vote or the button to view names.',
  ].join('\n');
}
