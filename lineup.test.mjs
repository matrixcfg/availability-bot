import assert from 'node:assert/strict';
import test from 'node:test';
import { removeLeavers, addPlayer, addSub, newLineup, openSpots, removePlayer, renderLineup, swapPlayers } from './lineup.mjs';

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
