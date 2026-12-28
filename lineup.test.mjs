import assert from 'node:assert/strict';
import test from 'node:test';
import { dueReminder, lineupDirectMessage, reminderDirectMessage, reminderDue, removeLeavers, watchAvailability, addPlayer, addSub, newLineup, openSpots, removePlayer, renderLineup, swapPlayers, myGamesText, historyText } from './lineup.mjs';

test('a new lineup fills spots in order and puts the rest on the subs', () => {
  assert.deepEqual(newLineup(6, ['a', 'b', 'c']), { spots: ['a', 'b', 'c', null, null, null], subs: [] });
  assert.deepEqual(newLineup(5, ['a', 'b', 'c', 'd', 'e', 'f', 'g']), { spots: ['a', 'b', 'c', 'd', 'e'], subs: ['f', 'g'] });
  assert.equal(openSpots(newLineup(6, ['a'])), 5);
});

test('the lineup is shown one starter per line with the subs together', () => {
  assert.equal(renderLineup({ spots: ['a', null], subs: ['s', 't'] }), '1️⃣ <@a>\n2️⃣ *open*\n\n🔄 <@s> <@t>');
  assert.equal(renderLineup({ spots: ['a'], subs: [] }), '1️⃣ <@a>');
});

test('adding fills the first open spot and moves a sub up', () => {
  const start = { spots: ['a', null, null], subs: ['s'] };
  assert.deepEqual(addPlayer(start, 'x'), { lineup: { spots: ['a', 'x', null], subs: ['s'] }, note: '<@x> is in for spot 2.', ping: ['x'] });
  assert.deepEqual(addPlayer(start, 's').lineup, { spots: ['a', 's', null], subs: [] });
  assert.throws(() => addPlayer(start, 'a'), /already in the lineup/);
  assert.throws(() => addPlayer({ spots: ['a'], subs: [] }, 'x'), /no open spot/);
});

test('removing a starter gives the spot to the first sub, or leaves it open', () => {
  assert.deepEqual(removePlayer({ spots: ['a', 'b'], subs: ['s', 't'] }, 'a'),
    { lineup: { spots: ['s', 'b'], subs: ['t'] }, note: '<@a> is out. <@s> moves up to spot 1.', ping: ['s'] });
  assert.deepEqual(removePlayer({ spots: ['a', 'b'], subs: [] }, 'b'),
    { lineup: { spots: ['a', null], subs: [] }, note: '<@b> is out. Spot 2 is open.', ping: [] });
  assert.deepEqual(removePlayer({ spots: ['a'], subs: ['s', 't'] }, 't').lineup, { spots: ['a'], subs: ['s'] });
  assert.throws(() => removePlayer({ spots: ['a'], subs: [] }, 'x'), /not in the lineup or the subs/);
});

test('swapping keeps the spot, and a sub trades places with the starter', () => {
  assert.deepEqual(swapPlayers({ spots: ['a', 'b'], subs: ['s'] }, 'b', 'x'),
    { lineup: { spots: ['a', 'x'], subs: ['s'] }, note: '<@x> is in for <@b> at spot 2.', ping: ['x'] });
  assert.deepEqual(swapPlayers({ spots: ['a', 'b'], subs: ['s', 't'] }, 'a', 't').lineup, { spots: ['t', 'b'], subs: ['s', 'a'] });
  assert.throws(() => swapPlayers({ spots: ['a'], subs: [] }, 'x', 'y'), /not in the lineup/);
  assert.throws(() => swapPlayers({ spots: ['a', 'b'], subs: [] }, 'a', 'b'), /already in the lineup/);
});

test('adding a sub puts them at the end of the subs, and a starter gives their spot to the first sub', () => {
  assert.deepEqual(addSub({ spots: ['a', null], subs: ['s'] }, 'x'),
    { lineup: { spots: ['a', null], subs: ['s', 'x'] }, note: '<@x> is on the subs.', ping: ['x'] });
  assert.deepEqual(addSub({ spots: ['a', 'b'], subs: ['s', 't'] }, 'a'),
    { lineup: { spots: ['s', 'b'], subs: ['t', 'a'] }, note: '<@a> moves to the subs. <@s> moves up to spot 1.', ping: ['s'] });
  assert.deepEqual(addSub({ spots: ['a', 'b'], subs: [] }, 'b'),
    { lineup: { spots: ['a', null], subs: ['b'] }, note: '<@b> moves to the subs. Spot 2 is open.', ping: [] });
  assert.throws(() => addSub({ spots: ['a'], subs: ['s'] }, 's'), /already a sub/);
});

test('removeLeavers takes out people who left, moving subs up', () => {
  const lineup = { spots: ['a', 'b', 'c'], subs: ['d', 'e'], head: 'h', foot: 'f', quiet: false };
  const result = removeLeavers(lineup, new Set(['a', 'c', 'e']));
  assert.deepEqual(result.lineup.spots, ['a', 'e', 'c']);
  assert.deepEqual(result.lineup.subs, []);
  assert.equal(result.note, '<@b> left the server. <@e> moves up to spot 2. <@d> left the server and is off the subs.');
  assert.deepEqual(result.ping, ['e']);
  assert.equal(removeLeavers(lineup, new Set(['a', 'b', 'c', 'd', 'e'])), null);
});

test('removeLeavers leaves a spot open when no sub is left', () => {
  const result = removeLeavers({ spots: ['a', 'b'], subs: [] }, new Set(['a']));
  assert.deepEqual(result.lineup.spots, ['a', null]);
  assert.equal(result.note, '<@b> left the server. Spot 2 is open.');
  assert.deepEqual(result.ping, []);
});

test('removeLeavers can give another reason', () => {
  const result = removeLeavers({ spots: ['a', 'b'], subs: ['c'] }, new Set(['a', 'c']), 'no longer has the CBL role');
  assert.deepEqual(result.lineup.spots, ['a', 'c']);
  assert.equal(result.note, '<@b> no longer has the CBL role. <@c> moves up to spot 2.');
});

test('watchAvailability reports players who take their hour off, once', () => {
  const lineup = { spots: ['a', 'b', 'c'], subs: ['d'] };
  let { watch, gone } = watchAvailability(lineup, null, new Set(['a', 'b', 'd']));
  assert.deepEqual(watch, { seen: ['a', 'b', 'd'], flagged: [] });
  assert.deepEqual(gone, []);
  ({ watch, gone } = watchAvailability(lineup, watch, new Set(['a'])));
  assert.deepEqual(gone, ['b', 'd']); // c never marked the hour (added by hand), so is not reported
  ({ watch, gone } = watchAvailability(lineup, watch, new Set(['a'])));
  assert.deepEqual(gone, []);
  ({ watch, gone } = watchAvailability(lineup, watch, new Set(['a', 'b', 'c'])));
  assert.deepEqual(watch, { seen: ['a', 'b', 'c', 'd'], flagged: ['d'] });
  ({ watch, gone } = watchAvailability(lineup, watch, new Set(['a', 'c'])));
  assert.deepEqual(gone, ['b']);
});

test('removeLeavers says why when a player takes their hour off', () => {
  const reason = 'is no longer marked available for 9 PM on [the availability post](<u>)';
  const result = removeLeavers({ spots: ['a', 'b'], subs: ['c', 'd'] }, new Set(['a', 'c']), reason);
  assert.deepEqual(result.lineup, { spots: ['a', 'c'], subs: [] });
  assert.equal(result.note, '<@b> ' + reason + '. <@c> moves up to spot 2. <@d> ' + reason + ' and is off the subs.');
  assert.deepEqual(result.ping, ['c']);
});

test('reminderDue is true in the last 10 minutes before the start, once per start time', () => {
  const start = 1_000_000_000;
  const minute = 60000;
  assert.equal(reminderDue({ reminded: null }, start, start - 11 * minute), false);
  assert.equal(reminderDue({ reminded: null }, start, start - 10 * minute), true);
  assert.equal(reminderDue({ reminded: null }, start, start - 5 * minute), true);
  assert.equal(reminderDue({ reminded: start }, start, start - 5 * minute), false);
  assert.equal(reminderDue({ reminded: start - 60 * minute }, start, start - 5 * minute), true); // the game moved
  assert.equal(reminderDue({ reminded: null }, start, start), false);
  assert.equal(reminderDue({ reminded: null }, NaN, start), false);
});

test('a player someone else puts in is told by direct message, with a link to the post', () => {
  assert.equal(lineupDirectMessage('<@x> is in for spot 5.', 'NØX vs AH 12/15', 'https://discord.com/channels/1/2'),
    'Lineup update for **NØX vs AH 12/15**: <@x> is in for spot 5.\nhttps://discord.com/channels/1/2');
});

test('myGamesText lists the games a member is starting in or subbing for, soonest first', () => {
  const now = Date.UTC(2026, 11, 27, 12);
  const games = [
    { title: 'NØX vs B', url: 'https://x/b', start: now + 2 * 86400000, spots: ['me', 'a'], subs: [] },
    { title: 'NØX vs A', url: 'https://x/a', start: now + 3600000, spots: ['a', null], subs: ['c', 'me'] },
    { title: 'NØX vs C', url: 'https://x/c', start: now + 7200000, spots: ['a'], subs: [] },
  ];
  const text = myGamesText('me', games, now);
  assert.ok(text.startsWith('**Your games** (2)'));
  assert.ok(text.indexOf('NØX vs A') < text.indexOf('NØX vs B'));
  assert.ok(!text.includes('NØX vs C'));
  assert.match(text, /🔄 sub 2/);
  assert.match(text, /1️⃣ starting/);
  assert.match(text, /\[NØX vs A\]\(https:\/\/x\/a\)/);
});

test('myGamesText says when a game has started, and when there is nothing', () => {
  const now = Date.UTC(2026, 11, 27, 12);
  assert.match(myGamesText('me', [{ title: 'T', url: 'u', start: now - 60000, spots: ['me'], subs: [] }], now), /started <t:/);
  assert.equal(myGamesText('me', [{ title: 'T', url: 'u', start: now, spots: ['a'], subs: [] }], now),
    "You're not in any lineups for games coming up.");
});

test('myGamesText stays under 2,000 characters and counts the games left out', () => {
  const now = Date.UTC(2026, 11, 27, 12);
  const games = Array.from({ length: 40 }, (_, i) => ({ title: 'NØX vs Team ' + i + ' '.repeat(40), url: 'https://discord.com/channels/1/' + i,
    start: now + (i + 1) * 3600000, spots: ['me'], subs: [] }));
  const text = myGamesText('me', games, now);
  assert.ok(text.length <= 2000);
  assert.match(text, /…and \d+ more$/);
});

test('historyText lists the changes oldest first, with their times', () => {
  const text = historyText('NØX vs A', [{ at: 1_000_000, text: 'Posted' }, { at: 2_000_000, text: '<@a> dropped out' }]);
  assert.equal(text, '📜 **NØX vs A**: lineup history\n\n<t:1000:f> · Posted\n<t:2000:f> · <@a> dropped out');
  assert.match(historyText('T', []), /^No changes saved/);
});

test('historyText keeps the latest changes when there are too many for one message', () => {
  const entries = Array.from({ length: 100 }, (_, i) => ({ at: i * 60000, text: 'change number ' + i + ' by <@123456789012345678>' }));
  const text = historyText('T', entries);
  assert.ok(text.length <= 2000);
  assert.match(text, /…\d+ earlier\n/);
  assert.ok(text.endsWith('change number 99 by <@123456789012345678>'));
});

test('dueReminder: an hour before, then in the last 10 minutes, each once per start time', () => {
  const minute = 60000;
  const start = Date.UTC(2026, 11, 29, 2);
  assert.equal(dueReminder({}, start, start - 61 * minute), null);
  assert.equal(dueReminder({}, start, start - 60 * minute), 'hour');
  assert.equal(dueReminder({}, start, start - 16 * minute), 'hour');
  assert.equal(dueReminder({}, start, start - 14 * minute), null);
  assert.equal(dueReminder({ remindedHour: start }, start, start - 50 * minute), null);
  assert.equal(dueReminder({ remindedHour: start }, start, start - 8 * minute), 'soon');
  assert.equal(dueReminder({ remindedHour: start, reminded: start }, start, start - 8 * minute), null);
  assert.equal(dueReminder({ remindedHour: start - 3600000 }, start, start - 40 * minute), 'hour'); // the game moved
  assert.match(reminderDirectMessage('NØX vs NF', 'https://x', 100, 2), /spot 2/);
  assert.match(reminderDirectMessage('NØX vs NF', 'https://x', 100, null), /a sub/);
});
