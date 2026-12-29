// League bonus points for Search and Destroy clan battles: which bonuses exist, which the bot can see on the final
// scoreboards by itself, and the points each league gives. Pure: no Discord here.
//
// A league's bonuses are { [key]: points }, saved in config.scoreboards.bonuses[league name]. Bonuses the bot can't
// see (an ace, a clutch, a ninja defuse) are claimed with the Claim bonus button and approved by a leader.

// auto: found on the final scoreboards (per: 'map' or 'series'). Others are claimed.
export const bonusKinds = {
  kills20: { name: '20 Bomb', about: '20+ kills on a map', auto: 'map' },
  plants4: { name: '4 Bomb Plants', about: 'one player plants 4+ bombs on a map', auto: 'map' },
  donut: { name: 'Donut', about: 'an opponent ends a map with 0 kills', auto: 'map' },
  sixZero: { name: '6-0 Map', about: 'win a map 6-0', auto: 'map' },
  threeZero: { name: '3-0 Series', about: 'win the series 3-0', auto: 'series' },
  flawless: { name: 'Flawless', about: 'win the series 3-0 with every map 6-0', auto: 'series' },
  reverseSweep: { name: 'Reverse Sweep', about: 'win the series after losing the first two maps', auto: 'series' },
  comeback: { name: 'Comeback', about: 'win a map after trailing 0-5' },
  ace: { name: 'Ace', about: 'one player gets every kill in a round' },
  clutch4: { name: '1v4 Clutch', about: 'last alive, win a round against 4' },
  clutch5: { name: '1v5+ Clutch', about: 'last alive, win a round against 5 or more' },
  clutch4plus: { name: '1v4+ Clutch', about: 'last alive, eliminate all 4+ and win the round' },
  ice: { name: 'Ice', about: 'clutch a 1v2+ in round 11' },
  ninjaDefuse: { name: 'Ninja Defuse', about: 'defuse while the other team has more players alive' },
  execution: { name: 'Execution', about: 'finishing move on an enemy' },
  asleep: { name: 'Asleep at the Wheel', about: "the league's Asleep at the Wheel" },
};

// Starting points for the leagues these came from, as their rules said in December 2026.
export const bonusPresets = {
  CBL: { kills20: 2, ace: 2, reverseSweep: 1, flawless: 1, comeback: 1, clutch4plus: 1, ice: 1, ninjaDefuse: 1, execution: 1, donut: 1 },
  PXL: { reverseSweep: 3, kills20: 5, plants4: 5, ninjaDefuse: 5, threeZero: 5, sixZero: 3, clutch4: 4, clutch5: 6, ace: 3, execution: 2, asleep: 5 },
};

// Bonuses a league gives that players claim, as [{ key, name, points }], in the catalogue's order.
export function claimable(points) {
  return Object.entries(bonusKinds).filter(([key, kind]) => !kind.auto && points?.[key] > 0)
    .map(([key, kind]) => ({ key, name: kind.name, points: points[key] }));
}

const tagless = name => String(name ?? '').replace(/^\s*[[({][^\])}]*[\])}]\s*/, '').replace(/[^\p{L}\p{N}_]/gu, '').toLowerCase();

// How alike two strings are, 0 to 1 (twice the longest common run of letters over their total, applied recursively,
// like Python's SequenceMatcher).
function likeness(a, b) {
  const matched = (x, y) => {
    if (!x || !y) return 0;
    let best = 0, at = 0, bt = 0;
    for (let i = 0; i < x.length; i++) for (let j = 0; j < y.length; j++) {
      let k = 0;
      while (x[i + k] && x[i + k] === y[j + k]) k++;
      if (k > best) [best, at, bt] = [k, i, j];
    }
    return best ? best + matched(x.slice(0, at), y.slice(0, bt)) + matched(x.slice(at + best), y.slice(bt + best)) : 0;
  };
  return a.length + b.length ? 2 * matched(a, b) / (a.length + b.length) : 0;
}

// The server member a scoreboard name is, from their Activision names (Name#1234567), or null. The clan tag in
// brackets is dropped, and the OCR's reading has to be close: a styled name that reads as other letters gets nobody.
export function whoIs(scoreboardName, players) {
  const read = tagless(scoreboardName);
  if (read.length < 3) return null;
  let best = null;
  for (const player of players) {
    const name = tagless(String(player.activision ?? '').split('#')[0]);
    const score = likeness(read, name);
    if (score >= 0.8 && (!best || score > best.score)) best = { userId: player.userId, score };
  }
  return best?.userId ?? null;
}

// The bonuses the final scoreboards show, for a league's points. games: the scan's games, oldest first, each maybe
// with players { us: [{ name, kills, plants, defuses, sure }], them: [...] }. Returns { maps: [[bonus]] (one list a
// game), series: [bonus] }; a bonus is { key, name, points, player, detail, sure }, player being the scoreboard name.
export function findBonuses(games, points) {
  const gives = key => points?.[key] > 0;
  const bonus = (key, fields = {}) => ({ key, name: bonusKinds[key].name, points: points[key], player: null, detail: null, sure: true, ...fields });
  const maps = games.map(game => {
    const found = [];
    const won = game.result === 'victory';
    // A table where anyone has more than the game allows (a 164-kill game, from a menu over the scoreboard) is junk:
    // no bonuses from it. A game is 11 rounds at most, with one plant or defuse a round and at most 6 kills a round.
    const rounds = Number.isInteger(game.us) && Number.isInteger(game.them) ? game.us + game.them : 11;
    const possible = player => (player.kills ?? 0) <= rounds * 6 && (player.plants ?? 0) <= rounds && (player.defuses ?? 0) <= rounds;
    const junk = ![...game.players?.us ?? [], ...game.players?.them ?? []].every(possible);
    const us = junk ? [] : game.players?.us ?? [];
    const them = junk ? [] : game.players?.them ?? [];
    for (const player of us) {
      if (gives('kills20') && player.kills >= 20) found.push(bonus('kills20', { player: player.name, detail: player.kills + ' kills', sure: player.sure }));
      if (gives('plants4') && player.plants >= 4) found.push(bonus('plants4', { player: player.name, detail: player.plants + ' plants', sure: player.sure }));
    }
    if (gives('donut')) for (const player of them) {
      if (player.kills === 0) found.push(bonus('donut', { player: player.name, detail: 'opponent with 0 kills', sure: player.sure }));
    }
    if (gives('sixZero') && won && game.us === 6 && game.them === 0) found.push(bonus('sixZero'));
    return found;
  });
  const results = games.map(game => game.result);
  const wins = results.filter(result => result === 'victory').length;
  const losses = results.filter(result => result === 'defeat').length;
  const seriesBonuses = [];
  const sweep = wins === 3 && losses === 0 && games.length === 3;
  if (gives('flawless') && sweep && games.every(game => game.us === 6 && game.them === 0)) seriesBonuses.push(bonus('flawless'));
  if (gives('threeZero') && sweep) seriesBonuses.push(bonus('threeZero'));
  if (gives('reverseSweep') && results.join() === 'defeat,defeat,victory,victory,victory') seriesBonuses.push(bonus('reverseSweep'));
  return { maps, series: seriesBonuses };
}

// A bonus as one line of a results message. who: a mention for the player, when known.
export function bonusLine(found, who = null) {
  const person = who ?? (found.player ? '`' + found.player.replace(/`/g, "'") + '`' : null);
  return '🎖️ **' + found.name + '** +' + found.points + (person ? ' — ' + person : '') + (found.detail ? ' (' + found.detail + ')' : '')
    + (found.sure ? '' : ' ⚠️ check the screenshot');
}

// The points of a list of bonuses.
export const total = bonuses => bonuses.reduce((sum, found) => sum + found.points, 0);
