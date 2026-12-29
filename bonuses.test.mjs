import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bonusLine, bonusPresets, claimable, findBonuses, total, whoIs } from './bonuses.mjs';

const player = (name, kills, plants = 0, defuses = 0, sure = true) => ({ name, kills, plants, defuses, sure });
const game = (result, us, them, players = null) => ({ result, us, them, players });

test('map bonuses come from the final scoreboard, for the league that gives them', () => {
  const games = [game('victory', 6, 2, { us: [player('[Wo0!]Matrix', 21, 4), player('von', 9)], them: [player('a', 0), player('b', 5)] })];
  const pxl = findBonuses(games, bonusPresets.PXL);
  assert.deepEqual(pxl.maps[0].map(found => found.key), ['kills20', 'plants4']);
  assert.equal(total(pxl.maps[0]), 10);
  const cbl = findBonuses(games, bonusPresets.CBL);
  assert.deepEqual(cbl.maps[0].map(found => [found.key, found.player]), [['kills20', '[Wo0!]Matrix'], ['donut', 'a']]);
  assert.deepEqual(findBonuses(games, null).maps, [[]]);
});

test('a table with impossible numbers (a menu over the scoreboard) gives no bonuses', () => {
  const covered = game('defeat', null, 6, { us: [player('Cholo', 164, 31), player('Matrix', 872, 39604)], them: [player('a', 9)] });
  assert.deepEqual(findBonuses([covered], bonusPresets.PXL).maps, [[]]);
  const plants = game('victory', 6, 0, { us: [player('x', 10, 7)], them: [player('a', 0)] }); // 7 plants in 6 rounds
  assert.deepEqual(findBonuses([plants], bonusPresets.CBL).maps, [[]]);
});

test('an empty cell is not 0 kills, and an unsure read is marked', () => {
  const games = [game('victory', 6, 0, { us: [player('x', 20, 0, 0, false)], them: [player('a', null)] })];
  const found = findBonuses(games, bonusPresets.CBL);
  assert.deepEqual(found.maps[0].map(each => each.key), ['kills20']);
  assert.equal(found.maps[0][0].sure, false);
  assert.match(bonusLine(found.maps[0][0]), /check the screenshot/);
  assert.deepEqual(findBonuses([game('victory', 6, 0)], bonusPresets.PXL).maps[0].map(each => each.key), ['sixZero']);
});

test('series bonuses', () => {
  const sweep = [game('victory', 6, 0), game('victory', 6, 0), game('victory', 6, 0)];
  assert.deepEqual(findBonuses(sweep, bonusPresets.CBL).series.map(found => found.key), ['flawless']);
  assert.deepEqual(findBonuses(sweep, bonusPresets.PXL).series.map(found => found.key), ['threeZero']);
  const reverse = [game('defeat', 2, 6), game('defeat', 3, 6), game('victory', 6, 1), game('victory', 6, 4), game('victory', 6, 5)];
  assert.deepEqual(findBonuses(reverse, bonusPresets.PXL).series.map(found => found.key), ['reverseSweep']);
  assert.deepEqual(findBonuses(reverse.slice(1), bonusPresets.PXL).series, []);
});

test('claimable bonuses are the ones the bot cannot see', () => {
  assert.deepEqual(claimable(bonusPresets.PXL).map(found => found.key), ['ace', 'clutch4', 'clutch5', 'ninjaDefuse', 'execution', 'asleep']);
  assert.deepEqual(claimable({ ace: 0 }), []);
});

test('scoreboard names match Activision names without the clan tag', () => {
  const players = [{ userId: '1', activision: 'Matrix#1234567' }, { userId: '2', activision: 'PhantomKnight#99' }];
  assert.equal(whoIs('[Wo0!]Matrix', players), '1');
  assert.equal(whoIs('(WoO! ]Matrix “', players), '1');
  assert.equal(whoIs('[KINGS ]PhantomKnight', players), '2');
  assert.equal(whoIs('Cpiée', players), null);
  assert.equal(bonusLine({ name: 'Ace', points: 3, player: 'a`b', detail: null, sure: true }), '🎖️ **Ace** +3 — `a\'b`');
});
