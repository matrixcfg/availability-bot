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

// The roster message: everyone's info grouped by platform, as embeds (each one's text stays under Discord's limit).
// entries: [{ userId, activision, platform, twitch }]
export function rosterMessage(entries) {
  const lines = [];
  for (const platform of platforms) {
    const group = entries.filter(each => each.platform === platform)
      .sort((a, b) => a.activision.localeCompare(b.activision, 'en', { sensitivity: 'base' }));
    if (!group.length) continue;
    if (lines.length) lines.push('');
    lines.push('**' + platform + '** (' + group.length + ')');
    for (const each of group) {
      lines.push('<@' + each.userId + '> · `' + each.activision + '`'
        + (each.twitch ? ' · [twitch.tv/' + each.twitch + '](<https://www.twitch.tv/' + each.twitch + '>)' : ''));
    }
  }
  // One message's embeds hold 6000 characters in all, about 60 players; past that the rest are counted, not listed.
  const chunks = [];
  let total = 0;
  const all = lines.length ? lines : ['Nobody yet. Press the button to add yours.'];
  for (const [index, line] of all.entries()) {
    if (total + line.length + 1 > 5800) {
      const left = all.slice(index).filter(each => each.startsWith('<@')).length;
      chunks[chunks.length - 1] += '\n…and ' + left + ' more';
      break;
    }
    total += line.length + 1;
    if (chunks.length && chunks.at(-1).length + line.length + 1 <= 4000) chunks[chunks.length - 1] += '\n' + line;
    else chunks.push(line);
  }
  return {
    content: '## 🎮 Player info\nPress **Add / update my info** to add your Activision ID, platform and Twitch. '
      + 'Only you see the form, and you can change it any time.',
    embeds: chunks.map((text, index) => ({
      description: text,
      color: 0x5865f2,
      ...(index === 0 ? { footer: { text: entries.length + (entries.length === 1 ? ' player' : ' players') } } : {}),
    })),
  };
}
