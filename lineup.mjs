// A game's lineup: numbered spots (a member ID, or null when open) and the subs.
// Each change returns { lineup, note, ping }: the new lineup, a short line for the thread, and who that line should ping.
// A change that makes no sense throws an Error with a message for the member. Nothing here talks to Discord.

const numbers = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣'];
const mention = id => '<@' + id + '>';

export function newLineup(size, players) {
  return { spots: Array.from({ length: size }, (_, spot) => players[spot] ?? null), subs: players.slice(size) };
}

export const openSpots = lineup => lineup.spots.filter(id => id === null).length;

// One starter per line, the way leaders post lineups by hand, then the subs together on one line.
export function renderLineup({ spots, subs }) {
  return [
    ...spots.map((id, spot) => numbers[spot] + ' ' + (id ? mention(id) : '*open*')),
    subs.length ? '\n🔄 ' + subs.map(mention).join(' ') : null,
  ].filter(Boolean).join('\n');
}

// Puts a member in the first open spot, moving them up if they were a sub.
export function addPlayer(lineup, id) {
  if (lineup.spots.includes(id)) throw new Error(mention(id) + ' is already in the lineup.');
  const spot = lineup.spots.indexOf(null);
  if (spot < 0) throw new Error('There is no open spot.');
  return {
    lineup: { spots: lineup.spots.with(spot, id), subs: lineup.subs.filter(sub => sub !== id) },
    note: mention(id) + ' is in for spot ' + (spot + 1) + '.',
    ping: [id],
  };
}

// Takes a member out. A starter's spot goes to the first sub, or is left open.
export function removePlayer(lineup, id) {
  const spot = lineup.spots.indexOf(id);
  if (spot < 0) {
    if (!lineup.subs.includes(id)) throw new Error(mention(id) + ' is not in the lineup or the subs.');
    return { lineup: { ...lineup, subs: lineup.subs.filter(sub => sub !== id) }, note: mention(id) + ' is off the subs.', ping: [] };
  }
  const [next, ...subs] = lineup.subs;
  if (!next) {
    return { lineup: { ...lineup, spots: lineup.spots.with(spot, null) }, note: mention(id) + ' is out. Spot ' + (spot + 1) + ' is open.', ping: [] };
  }
  return {
    lineup: { spots: lineup.spots.with(spot, next), subs },
    note: mention(id) + ' is out. ' + mention(next) + ' moves up to spot ' + (spot + 1) + '.',
    ping: [next],
  };
}

// Puts a member at the end of the subs. A starter moving to the subs gives their spot to the first sub, or leaves it open.
export function addSub(lineup, id) {
  if (lineup.subs.includes(id)) throw new Error(mention(id) + ' is already a sub.');
  const spot = lineup.spots.indexOf(id);
  if (spot < 0) {
    return { lineup: { ...lineup, subs: [...lineup.subs, id] }, note: mention(id) + ' is on the subs.', ping: [id] };
  }
  const [next, ...rest] = lineup.subs;
  return {
    lineup: { spots: lineup.spots.with(spot, next ?? null), subs: [...rest, id] },
    note: mention(id) + ' moves to the subs. ' + (next ? mention(next) + ' moves up to spot ' + (spot + 1) + '.' : 'Spot ' + (spot + 1) + ' is open.'),
    ping: next ? [next] : [],
  };
}

// Replaces a starter with someone else in the same spot. A sub who comes in trades places with the starter.
export function swapPlayers(lineup, out, into) {
  const spot = lineup.spots.indexOf(out);
  if (spot < 0) throw new Error(mention(out) + ' is not in the lineup.');
  if (lineup.spots.includes(into)) throw new Error(mention(into) + ' is already in the lineup.');
  const wasSub = lineup.subs.includes(into);
  return {
    lineup: { spots: lineup.spots.with(spot, into), subs: wasSub ? lineup.subs.map(sub => (sub === into ? out : sub)) : lineup.subs },
    note: mention(into) + ' is in for ' + mention(out) + ' at spot ' + (spot + 1) + (wasSub ? ', who moves to the subs.' : '.'),
    ping: [into],
  };
}

// The direct message a player gets when someone else's change puts them in a spot or on the subs.
// note: the change's note; title and link: the lineup post's thread.
export function lineupDirectMessage(note, title, link) {
  return 'Lineup update for **' + title + '**: ' + note + '\n' + link;
}

// Takes out everyone not in keep (a Set or Map of member IDs): people who left the server, or lost the team role.
// Each starter's spot goes to the first sub still in, or is left open. reason says why, in the note.
// null when there is nobody to take out.
export function removeLeavers(lineup, keep, reason = 'left the server') {
  const leavers = [...lineup.spots, ...lineup.subs].filter(id => id !== null && !keep.has(id));
  if (!leavers.length) return null;
  let current = { ...lineup, subs: lineup.subs.filter(id => keep.has(id)) };
  const notes = [];
  const ping = [];
  for (const id of leavers) {
    if (!current.spots.includes(id)) { notes.push(mention(id) + ' is off the subs.'); continue; }
    const result = removePlayer(current, id);
    current = result.lineup;
    notes.push(result.note);
    ping.push(...result.ping);
  }
  const note = notes.join(' ').replaceAll(' is out.', ' ' + reason + '.').replaceAll(' is off the subs.', ' ' + reason + ' and is off the subs.');
  return { lineup: current, note, ping };
}

// Watching the lineup's availability. watch is { seen, flagged } from the last check (null before the first):
// seen, the players marked available for the game's hour at some point; flagged, those already reported as no
// longer available. available: a Set of who is marked available now. Returns { watch, gone }: the new watch, and
// the players to report now. Someone added by hand who never marked the hour is never reported, and nobody is
// reported twice unless they mark it again and then take it off again.
export function watchAvailability(lineup, watch, available) {
  const members = [...lineup.spots, ...lineup.subs].filter(id => id !== null);
  const here = members.filter(id => available.has(id));
  if (!watch) return { watch: { seen: here, flagged: [] }, gone: [] };
  const seen = new Set([...watch.seen, ...here]);
  const flagged = watch.flagged.filter(id => members.includes(id) && !available.has(id));
  const gone = members.filter(id => seen.has(id) && !available.has(id) && !flagged.includes(id));
  return { watch: { seen: members.filter(id => seen.has(id)), flagged: [...flagged, ...gone] }, gone };
}

// Whether to repost a lineup in its thread now, so it is easy to find just before the game: from lead (ms) before
// start until the start, once per start time (a game moved to a new time is reposted again).
export function reminderDue(saved, start, now, lead = 10 * 60000) {
  return Number.isFinite(start) && start - lead <= now && now < start && saved.reminded !== start;
}

// Which reminder is due now: 'soon' from 10 minutes before (as reminderDue; one made later goes at once), 'hour' from an hour before until 15
// minutes before (so a game made late gets the hour one only if there's time for both), or null. Each once per
// start time: saved.reminded and saved.remindedHour hold the start time each was sent for.
export function dueReminder(saved, start, now) {
  if (reminderDue(saved, start, now)) return 'soon';
  if (Number.isFinite(start) && start - 60 * 60000 <= now && now < start - 15 * 60000 && saved.remindedHour !== start) return 'hour';
  return null;
}

// The direct message each player and sub gets with a reminder. spot: their spot number (from 1), or null for a sub.
export function reminderDirectMessage(title, link, unix, spot) {
  return '⏰ **' + title + '** starts <t:' + unix + ':R> (<t:' + unix + ':t>). '
    + (spot ? "You're in the lineup, spot " + spot + '.' : "You're a sub.") + '\n' + link;
}

// What the My games button shows a member, only to them: each game still to come (or under way) that they are in the
// lineup or subs for, soonest first. games: [{ title, url, start (ms), spots, subs }].
export function myGamesText(userId, games, now) {
  const mine = games
    .map(game => ({ ...game, spot: game.spots.indexOf(userId), sub: game.subs.indexOf(userId) }))
    .filter(game => Number.isFinite(game.start) && (game.spot >= 0 || game.sub >= 0))
    .sort((a, b) => a.start - b.start);
  if (!mine.length) return "You're not in any lineups for games coming up.";
  const lines = mine.map(game => {
    const unix = Math.floor(game.start / 1000);
    const role = game.spot >= 0 ? numbers[game.spot] + ' starting' : '🔄 sub ' + (game.sub + 1);
    const when = game.start <= now ? 'started <t:' + unix + ':R>' : '<t:' + unix + ':F> (<t:' + unix + ':R>)';
    return '**[' + game.title + '](' + game.url + ')**\n' + when + ' · ' + role;
  });
  const head = '**Your games** (' + mine.length + ')\n\n';
  // A message holds 2,000 characters: the soonest games come first, and the rest are counted.
  const shown = [];
  for (const line of lines) {
    const rest = lines.length - shown.length - 1;
    if ((head + [...shown, line].join('\n\n') + (rest ? '\n\n…and ' + rest + ' more' : '')).length > 2000) break;
    shown.push(line);
  }
  const more = lines.length - shown.length;
  return head + shown.join('\n\n') + (more ? '\n\n…and ' + more + ' more' : '');
}

// What the History button shows a leader: every change to the lineup, oldest first, each with its time.
// entries: [{ at (ms), text }]. When it outgrows a message, the latest changes are kept and the earlier ones counted.
export function historyText(title, entries) {
  if (!entries.length) return 'No changes saved for **' + title + '** yet. Changes are saved from when the History button was added.';
  const lines = entries.map(entry => '<t:' + Math.floor(entry.at / 1000) + ':f> · ' + entry.text);
  const head = '📜 **' + title + '**: lineup history\n\n';
  const shown = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const earlier = i;
    if ((head + (earlier ? '…' + earlier + ' earlier\n' : '') + [lines[i], ...shown].join('\n')).length > 2000) break;
    shown.unshift(lines[i]);
  }
  const earlier = lines.length - shown.length;
  return head + (earlier ? '…' + earlier + ' earlier\n' : '') + shown.join('\n');
}
