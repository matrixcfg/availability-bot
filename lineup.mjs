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

// Takes out everyone not among memberIds (a Set): people who left the server. Each starter's spot goes to the first
// sub still here, or is left open. null when nobody in it has left.
export function removeLeavers(lineup, memberIds) {
  const leavers = [...lineup.spots, ...lineup.subs].filter(id => id !== null && !memberIds.has(id));
  if (!leavers.length) return null;
  let current = { ...lineup, subs: lineup.subs.filter(id => memberIds.has(id)) };
  const notes = [];
  const ping = [];
  for (const id of leavers) {
    if (!current.spots.includes(id)) { notes.push(mention(id) + ' is off the subs.'); continue; }
    const result = removePlayer(current, id);
    current = result.lineup;
    notes.push(result.note);
    ping.push(...result.ping);
  }
  return { lineup: current, note: notes.join(' ').replaceAll(' is out.', ' left the server.').replaceAll(' is off the subs.', ' left the server and is off the subs.'), ping };
}
