// Call of Duty patch notes posts: reading callofduty.com, deciding what is new, and what the post looks like.
// Kept apart from Discord so it can be tested; bot.mjs does the fetching and posting.
//
// callofduty.com/patchnotes lists every patch notes page. A new season gets a new page; fixes during the season
// are added to the top of that page as dated updates ('December 3, 2026'), each split by mode
// (GLOBAL, MULTIPLAYER, DMZ…). Only Modern Warfare multiplayer is posted: Warzone pages and other modes are skipped.

export const site = 'https://www.callofduty.com';
export const indexUrl = site + '/patchnotes';

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dateHeading = new RegExp('^(' + months.join('|') + ') (\\d{1,2}), (\\d{4})$');

// The Modern Warfare patch notes pages on the index, newest first: their paths, like
// '/patchnotes/2026/11/call-of-duty-modern-warfare-4-season-1-patch-notes'. Warzone pages are left out.
export function modernWarfarePages(indexHtml) {
  const paths = new Set([...indexHtml.matchAll(/\/patchnotes\/(\d{4})\/(\d{2})\/([a-z0-9-]+)/g)]
    .filter(([, , , slug]) => !slug.includes('warzone') && (slug.includes('modern-warfare') || /(^|-)mw\d/.test(slug)))
    .map(([path]) => path));
  // The path holds the year and month the page went up; the newest season comes first.
  return [...paths].sort((a, b) => b.slice(12, 19).localeCompare(a.slice(12, 19)));
}

const text = html => decode(html.replace(/<[^>]+>/g, ' ')).replace(/[\s �]+/g, ' ').trim();
function decode(html) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };
  return html.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code) => {
    if (code[0] === '#') return String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
    return named[code.toLowerCase()] ?? whole;
  });
}

// Reads a patch notes page into { title, image, date, updates }.
// updates, newest first as on the page: [{ id, date, label, modes: [{ name, groups: [{ heading, items }] }] }]
//   id is the update's date as 2026-12-03 (with -2, -3… if a date comes twice); the notes the page started with,
//   above any dated update, are the update with id 'original' and date null. label is a heading such as
//   'Season 01 Reloaded' that is not a mode. A mode's name is upper case, as the page writes it ('MULTIPLAYER').
export function readPage(html) {
  const start = html.indexOf('class="title"');
  if (start < 0) throw new Error('No title on the patch notes page: callofduty.com may have changed its layout.');
  const ends = ['class="top-cta-container"', 'class="related-wrapper"', '</main>'].map(marker => html.indexOf(marker, start)).filter(at => at > 0);
  const body = html.slice(start, ends.length ? Math.min(...ends) : undefined);
  const title = text(/^class="title">([\s\S]*?)<\/h1>/.exec(body)?.[1] ?? '');
  const image = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1] ?? null;
  const date = text(/class="dateline">([\s\S]*?)</.exec(body)?.[1] ?? '') || null;

  const updates = [];
  const seen = new Map();
  let update = null;
  let mode = null;
  let group = null;
  const newUpdate = (id, when) => {
    update = { id, date: when, label: null, modes: [] };
    updates.push(update);
    mode = null;
    group = null;
  };
  newUpdate('original', null);
  const openItems = []; // the list items being read, innermost last: an item can hold a list of its own
  let heading = null;
  let at = body.indexOf('</h1>') + 5; // after the title
  const tags = /<(\/?)(h[1-4]|li)\b[^>]*>/gi;
  tags.lastIndex = at;
  for (let tag; (tag = tags.exec(body));) {
    const between = body.slice(at, tag.index);
    at = tags.lastIndex;
    if (heading) heading.html += between;
    else if (openItems.length) openItems.at(-1).html += between;
    const [, closing, nameRaw] = tag;
    const name = nameRaw.toLowerCase();
    if (name === 'li') {
      if (!closing) {
        openItems.push({ html: '', depth: openItems.length });
        continue;
      }
      const item = openItems.pop();
      const words = item && text(item.html);
      if (!words || heading) continue;
      if (!mode) {
        mode = { name: '', groups: [] };
        update.modes.push(mode);
      }
      if (!group) {
        group = { heading: '', items: [] };
        mode.groups.push(group);
      }
      // A nested item lands before its parent closes; keep the page's order by putting it after the parent.
      group.items.push({ text: words.slice(0, 300), depth: item.depth, order: group.items.length });
      continue;
    }
    if (!closing) {
      heading = { level: Number(name[1]), html: '' };
      continue;
    }
    if (!heading) continue;
    const words = text(heading.html);
    const level = heading.level;
    heading = null;
    if (!words) continue;
    const day = dateHeading.exec(words);
    if (day) {
      const iso = day[3] + '-' + String(months.indexOf(day[1]) + 1).padStart(2, '0') + '-' + day[2].padStart(2, '0');
      const count = (seen.get(iso) ?? 0) + 1;
      seen.set(iso, count);
      newUpdate(count > 1 ? iso + '-' + count : iso, iso);
    } else if (level <= 2) {
      // GLOBAL, MULTIPLAYER, DMZ… are written in capitals; anything else is a title for the update, like
      // 'Season 01 Reloaded', whose overview is not any one mode.
      const isMode = words === words.toUpperCase();
      if (!isMode && !update.label) update.label = words;
      mode = { name: isMode ? words : '', groups: [] };
      update.modes.push(mode);
      group = null;
    } else {
      if (!mode) {
        mode = { name: '', groups: [] };
        update.modes.push(mode);
      }
      // Smaller headings ('Assault Rifles', 'Axion Weapon Adjustments') split a group up; keep them in it.
      if (level === 4 && group) continue;
      group = { heading: words, items: [] };
      mode.groups.push(group);
    }
  }
  for (const each of updates) {
    for (const eachMode of each.modes) {
      for (const eachGroup of eachMode.groups) {
        eachGroup.items = reorder(eachGroup.items);
      }
    }
  }
  // Notes the page started with come last on the page, under all the dated updates; keep the page's order.
  return { title, image, date, updates: updates.filter(each => each.id !== 'original' || each.modes.length) };
}

// Items were collected as they closed, so a nested item comes before the item it belongs to. Put each parent
// back in front of its own nested items.
function reorder(items) {
  const out = [];
  let waiting = [];
  for (const item of items) {
    if (item.depth > 0) {
      waiting.push(item);
    } else {
      out.push({ text: item.text, depth: 0 }, ...waiting.map(each => ({ text: each.text, depth: each.depth })));
      waiting = [];
    }
  }
  return [...out, ...waiting.map(each => ({ text: each.text, depth: each.depth }))];
}

// The multiplayer part of an update: its groups, or [] if the update has nothing for multiplayer.
export const multiplayer = update => update.modes.filter(mode => mode.name === 'MULTIPLAYER').flatMap(mode => mode.groups)
  .filter(group => group.items.length || group.heading);

// What to post. pages: [{ path, page }] as read, newest first. seen: the keys already handled.
// Returns { posts, keys }: posts in the order to send them, each { key, path, page, update } (update is null for a
// new page), and keys: everything checked that has nothing to post, to mark as handled now.
// With nothing seen yet (the first run), everything up now is marked handled and nothing is posted.
export function planPatchNotes(pages, seen) {
  const first = seen.size === 0;
  const posts = [];
  const keys = [];
  for (const { path, page } of [...pages].reverse()) { // oldest first, so posts go up in order
    const pageKey = 'page:' + path;
    const updateKeys = page.updates.map(update => ({ update, key: 'update:' + path + '#' + update.id }));
    if (first) {
      keys.push(pageKey, ...updateKeys.map(each => each.key));
    } else if (!seen.has(pageKey)) {
      posts.push({ key: pageKey, path, page, update: null });
      keys.push(...updateKeys.map(each => each.key)); // the new page's post covers what is on it
    } else {
      for (const { update, key } of [...updateKeys].reverse()) {
        if (seen.has(key)) continue;
        if (multiplayer(update).length) posts.push({ key, path, page, update });
        else keys.push(key); // nothing for multiplayer
      }
    }
  }
  return { posts, keys };
}

const short = title => title.replace(/^Call of Duty:?\s*/i, '').replace(/\s*Patch Notes$/i, '');
const dayName = iso => months[Number(iso.slice(5, 7)) - 1] + ' ' + Number(iso.slice(8, 10));
const button = url => [{ type: 1, components: [{ type: 2, style: 5, label: 'Full patch notes', url }] }];

// A post for one dated update: its multiplayer changes, grouped by heading. A long update shows its first changes
// and then counts the rest, so the post stays short; the button opens the full notes.
export function updateMessage(path, page, update, { maxItems = 10, maxLength = 1800 } = {}) {
  const groups = multiplayer(update);
  const lines = [];
  let shown = 0;
  let length = 0;
  const rest = [];
  for (const group of groups) {
    const room = shown < maxItems && length < maxLength;
    if (!room) {
      rest.push(group);
      continue;
    }
    const groupLines = group.heading ? ['**' + titleCase(group.heading) + '**'] : [];
    let left = 0;
    for (const item of group.items) {
      const line = (item.depth ? '  ◦ ' : '• ') + item.text;
      if (shown < maxItems && length + line.length < maxLength) {
        groupLines.push(line);
        length += line.length + 1;
        shown++;
      } else {
        left++;
      }
    }
    if (groupLines.length > (group.heading ? 1 : 0) || !group.items.length) lines.push(...groupLines, '');
    if (left) rest.push({ ...group, items: group.items.slice(group.items.length - left) });
  }
  const more = rest.reduce((sum, group) => sum + group.items.length, 0);
  const counts = headingCounts(rest);
  if (counts.length) lines.push('**Also changed**', counts.map(([name, count]) => name + ' (' + count + ')').join(' · '), '');
  if (more) lines.push('-# +' + more + ' more in the full notes');
  const label = update.label ? ': ' + update.label : '';
  return {
    content: '📝 New multiplayer patch notes',
    embeds: [{
      color: 0xef9f27,
      author: { name: short(page.title) },
      title: (update.date ? dayName(update.date) + ' update' : 'Patch notes') + label,
      url: site + path,
      description: lines.join('\n').trim().slice(0, 4000),
      footer: { text: 'Multiplayer only' },
    }],
    components: button(site + path),
  };
}

// A post for a brand-new patch notes page: its title, banner, date and the multiplayer headings.
export function pageMessage(path, page) {
  const headings = headingCounts(page.updates.flatMap(multiplayer)).map(([name]) => name);
  const shown = headings.slice(0, 15);
  return {
    content: '🆕 New patch notes are out',
    embeds: [{
      color: 0xef9f27,
      title: page.title.slice(0, 256),
      url: site + path,
      description: [
        page.date ?? '',
        shown.length ? '\n**Multiplayer**\n' + shown.join(' · ') + (headings.length > shown.length ? ' · and more' : '') : '',
      ].join('\n').trim(),
      ...(page.image ? { image: { url: page.image } } : {}),
    }],
    components: button(site + path),
  };
}

// [[heading, changes]] for the groups that list changes, a heading that comes twice counted once. Groups with no
// list (the weapon tuning tables, one heading per weapon) are left out: the full notes have them.
function headingCounts(groups) {
  const counts = new Map();
  for (const group of groups) {
    if (!group.items.length) continue;
    const name = titleCase(group.heading || 'Other');
    const key = name.toLowerCase(); // 'Bug Fixes' and 'BUG FIXES' are one heading
    const [first, count] = counts.get(key) ?? [name, 0];
    counts.set(key, [first, count + group.items.length]);
  }
  return [...counts.values()];
}

// 'NEW WEAPONS' → 'New weapons'; headings already in mixed case, and short ones like 'UI/UX', are left as they are.
function titleCase(heading) {
  if (heading !== heading.toUpperCase() || heading.includes('/') || heading.length <= 4) return heading;
  return heading.charAt(0) + heading.slice(1).toLowerCase();
}
