// Player info: each member's Activision ID, platform and Twitch, filled in through a form and listed in one
// message the bot keeps up to date. Kept apart from Discord so it can be tested; bot.mjs does the posting.
import { readLogin } from './twitch.mjs';

export const platforms = ['PC', 'PlayStation', 'Xbox'];

// An Activision ID as typed, tidied: 'Name#1234567'. null if it has no #number on the end.
export function readActivision(text) {
  const id = text.trim().replace(/\s*#\s*/, '#');
  return /^[^#\s][^#]{0,30}#\d{3,10}$/.test(id) ? id : null;
}

// What the form sent, checked: { info } to save, or { error } to show the member.
// twitch may be empty; platform is one of platforms.
export function readForm({ activision, twitch, platform }) {
  const id = readActivision(activision);
  if (!id) return { error: '**' + activision.trim() + '** does not look like an Activision ID. It is your name, #, then the number, e.g. Goose_xINC#4921188.' };
  if (!platforms.includes(platform)) return { error: 'Pick PC, PlayStation or Xbox.' };
  let login = null;
  if (twitch.trim()) {
    login = readLogin(twitch);
    if (!login) return { error: '**' + twitch.trim() + '** does not look like a Twitch name or link. Leave it blank if you do not stream.' };
  }
  return { info: { activision: id, platform, twitch: login } };
}

// The list: one block per player, like #roster (mention, Activision ID, Twitch link, platform), so a block can be
// copied and pasted whole. Sorted A to Z by Activision ID. icons maps a platform to the server emoji shown in place
// of its name, such as { PC: '<:pc:123>' }; a platform without one is shown as text.
// Returns the messages to post, in order, each one embed of at most `size` characters, so the list never runs out
// of room: it carries on in another message. Before them comes the heading, as a message of its own; the last one
// carries the counts.
// entries: [{ userId, activision, platform, twitch }]
export function rosterMessages(entries, icons = {}, size = 4000) {
  const blocks = [...entries]
    .sort((a, b) => a.activision.localeCompare(b.activision, 'en', { sensitivity: 'base' }))
    .map(each => playerBlock(each, icons));
  const texts = [];
  let text = '';
  for (const block of blocks) {
    if (text && text.length + 2 + block.length > size) {
      texts.push(text); // full: carry on in the next message
      text = '';
    }
    text += (text ? '\n\n' : '') + block;
  }
  texts.push(text || 'Nobody yet. Press the button to add yours.');
  const counts = [entries.length + (entries.length === 1 ? ' player' : ' players')]
    .concat(platforms.map(platform => [entries.filter(each => each.platform === platform).length, platform])
      .filter(([count]) => count).map(([count, platform]) => count + ' ' + platform));
  // The heading is a message of its own, so its button sits above the list; bot.mjs puts one under the list too.
  const heading = {
    content: '## 🎮 Player info\nPress **Add / update my info** to add your Activision ID, platform and Twitch. '
      + 'Only you see the form, and you can change it any time.',
    embeds: [],
  };
  return [heading, ...texts.map((description, index) => ({
    content: '',
    embeds: [{
      description,
      color: 0x5865f2,
      ...(index === texts.length - 1 ? { footer: { text: counts.join(' · ') } } : {}),
    }],
  }))];
}

// The entries whose member is not among memberIds (a Set): people who have left the server.
export function departed(entries, memberIds) {
  return entries.filter(each => !memberIds.has(each.userId));
}

// One player's block, as in the list and #roster: mention, Activision ID, Twitch link, platform. Also sent on its
// own as a message to copy, for phones: their Copy Text takes a whole message, and never an embed.
export function playerBlock(entry, icons = {}) {
  // The mention starts with a left-to-right mark: a name in a right-to-left script (Arabic, Hebrew) would
  // otherwise make Discord push that line to the right.
  return ['‎<@' + entry.userId + '>', '`' + entry.activision + '`']
    .concat(entry.twitch ? ['https://www.twitch.tv/' + entry.twitch] : [], [icons[entry.platform] ?? entry.platform]).join('\n');
}

// The pick lists for the copy button: menus of at most 25 players (Discord's limit), at most `menus` of them.
// Each player is shown by their name in the server, A to Z, with their Activision ID under it: { label, value: user
// ID, description }. names maps a user ID to that name; without one, the Activision ID is the label.
// null when the list is too long for that many menus.
export function pickerMenus(entries, names = {}, menus = 5) {
  if (entries.length > menus * 25) return null;
  const options = entries
    .map(each => names[each.userId]
      ? { label: names[each.userId].slice(0, 100), value: each.userId, description: each.activision.slice(0, 100) }
      : { label: each.activision.slice(0, 100), value: each.userId })
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
  const chunks = [];
  for (let i = 0; i < options.length; i += 25) chunks.push(options.slice(i, i + 25));
  return chunks;
}
