import assert from 'node:assert/strict';
import test from 'node:test';
import { modernWarfarePages, multiplayer, pageMessage, planPatchNotes, readPage, updateMessage } from './patchnotes.mjs';

// Laid out the way callofduty.com writes its patch notes, with its stray characters and uneven headings.
const page = `<html><head><meta property="og:image" content="https://imgs.example/banner.jpg"/></head><body><main>
<h1 class="title">Call of Duty: Modern Warfare 4 Season 1 Patch Notes</h1>
<div class="bylines"><p class="dateline">December 02, 2026</p></div>
<div class="cmp-text">
<h2><span class="line-fade"><a id="dec3"></a>December 3, 2026</span></h2>
<h2>�</h2>
<h2><span class="line-fade">GLOBAL</span></h2>
<h3>UI/UX</h3><ul><li><p>Fixed duplicate rewards.</p></li></ul>
<h1><span class="line-fade">MULTIPLAYER</span></h1>
<h3>WEAPONS</h3><ul><li><p>Fixed JAK 12 stats &amp; values.</p></li></ul>
<h3>GAMEPLAY</h3><ul><li><p>Fixed Equipment near flags.</p></li><li><p>Closed an exploit. </p></li></ul>
<h1><span class="line-fade">DMZ</span></h1>
<h3>GAMEPLAY</h3><ul><li><p>Fixed a Stim issue.</p></li></ul>
<h2><span class="line-fade">LIVE ISSUES</span></h2><p>Track live issues on Trello.</p>
<h2>December 2, 2026</h2>
<h2>DMZ</h2><h3>GAMEPLAY</h3><ul><li>Only DMZ here.</li></ul>
<h2>Season 01 Reloaded</h2>
<h3>NEW WEAPONS</h3><ul><li>Not a mode of its own.</li></ul>
<h2>MULTIPLAYER</h2>
<h3>PLAYLISTS</h3><ul><li>Ranked Preseason<ul><li>4v4</li><li>Friendly fire on</li></ul></li><li>Kill Block 24/7</li></ul>
<h3>WEAPONS</h3><h4>Assault Rifles</h4><ul><li>Axion damage up.</li></ul><h4>SMGs</h4><ul><li>CSG-35 recoil down.</li></ul>
</div>
<div class="top-cta-container"><a>Back to Top</a></div>
<div class="related-wrapper"><ul><li>Some other article</li></ul></div>
</main><footer><ul><li>Legal</li></ul></footer></body></html>`;
const path = '/patchnotes/2026/11/call-of-duty-modern-warfare-4-season-1-patch-notes';

test('the index gives the Modern Warfare pages newest first, never Warzone', () => {
  const index = `<a href="/patchnotes/2026/10/call-of-duty-modern-warfare-4-launch-patch-notes">
    <a href="/patchnotes/2026/12/call-of-duty-mw4-warzone-season-1-reloaded-patch-notes">
    <a href="/patchnotes/2026/11/call-of-duty-modern-warfare-4-season-1-patch-notes">
    <a href="/patchnotes/2027/01/call-of-duty-mw4-season-2-patch-notes">
    <a href="/patchnotes/2025/12/call-of-duty-bo7-warzone-season-01-patch-notes">
    <a href="/patchnotes/2026/11/call-of-duty-modern-warfare-4-season-1-patch-notes">`;
  assert.deepEqual(modernWarfarePages(index), [
    '/patchnotes/2027/01/call-of-duty-mw4-season-2-patch-notes',
    '/patchnotes/2026/11/call-of-duty-modern-warfare-4-season-1-patch-notes',
    '/patchnotes/2026/10/call-of-duty-modern-warfare-4-launch-patch-notes',
  ]);
});

test('a page is read into dated updates split by mode, and multiplayer is picked out', () => {
  const read = readPage(page);
  assert.equal(read.title, 'Call of Duty: Modern Warfare 4 Season 1 Patch Notes');
  assert.equal(read.date, 'December 02, 2026');
  assert.equal(read.image, 'https://imgs.example/banner.jpg');
  assert.deepEqual(read.updates.map(update => update.id), ['2026-12-03', '2026-12-02']);
  assert.deepEqual(multiplayer(read.updates[0]), [
    { heading: 'WEAPONS', items: [{ text: 'Fixed JAK 12 stats & values.', depth: 0 }] },
    { heading: 'GAMEPLAY', items: [{ text: 'Fixed Equipment near flags.', depth: 0 }, { text: 'Closed an exploit.', depth: 0 }] },
  ]);
  const reloaded = read.updates[1];
  assert.equal(reloaded.label, 'Season 01 Reloaded');
  // nested items follow the item they belong to; smaller headings stay inside their group
  assert.deepEqual(multiplayer(reloaded), [
    { heading: 'PLAYLISTS', items: [
      { text: 'Ranked Preseason', depth: 0 }, { text: '4v4', depth: 1 }, { text: 'Friendly fire on', depth: 1 },
      { text: 'Kill Block 24/7', depth: 0 },
    ] },
    { heading: 'WEAPONS', items: [{ text: 'Axion damage up.', depth: 0 }, { text: 'CSG-35 recoil down.', depth: 0 }] },
  ]);
  assert.throws(() => readPage('<html>nothing</html>'), /layout/);
});

test('the first run posts nothing; then new updates with multiplayer changes are posted, oldest first', () => {
  const read = readPage(page);
  const pages = [{ path, page: read }];
  const first = planPatchNotes(pages, new Set());
  assert.deepEqual(first.posts, []);
  assert.deepEqual(first.keys, ['page:' + path, 'update:' + path + '#2026-12-03', 'update:' + path + '#2026-12-02']);

  const before = new Set(['page:' + path]);
  const later = planPatchNotes(pages, before);
  assert.deepEqual(later.posts.map(post => post.key), ['update:' + path + '#2026-12-02', 'update:' + path + '#2026-12-03']);

  // an update with nothing for multiplayer is marked handled, not posted
  const dmzOnly = { ...read, updates: [{ id: '2026-12-04', date: '2026-12-04', label: null, modes: [{ name: 'DMZ', groups: [{ heading: 'GAMEPLAY', items: [{ text: 'x', depth: 0 }] }] }] }] };
  assert.deepEqual(planPatchNotes([{ path, page: dmzOnly }], before), { posts: [], keys: ['update:' + path + '#2026-12-04'] });

  // a new page is one post, covering the updates on it
  const next = '/patchnotes/2027/01/call-of-duty-mw4-season-2-patch-notes';
  const plan = planPatchNotes([{ path: next, page: read }, { path, page: read }], new Set(first.keys));
  assert.deepEqual(plan.posts.map(post => [post.key, post.update]), [['page:' + next, null]]);
  assert.deepEqual(plan.keys, ['update:' + next + '#2026-12-03', 'update:' + next + '#2026-12-02']);
});

test('an update post lists the multiplayer changes, and a long one counts the rest', () => {
  const read = readPage(page);
  const small = updateMessage(path, read, read.updates[0]).embeds[0];
  assert.equal(small.title, 'December 3 update');
  assert.equal(small.author.name, 'Modern Warfare 4 Season 1');
  assert.equal(small.description, '**Weapons**\n• Fixed JAK 12 stats & values.\n\n**Gameplay**\n• Fixed Equipment near flags.\n• Closed an exploit.');

  const long = updateMessage(path, read, read.updates[1], { maxItems: 3 });
  assert.equal(long.embeds[0].title, 'December 2 update: Season 01 Reloaded');
  assert.equal(long.embeds[0].description, '**Playlists**\n• Ranked Preseason\n  ◦ 4v4\n  ◦ Friendly fire on\n\n'
    + '**Also changed**\nPlaylists (1) · Weapons (2)\n\n-# +3 more in the full notes');
  assert.equal(long.components[0].components[0].url, 'https://www.callofduty.com' + path);
});

test('a new page post shows its title, banner and multiplayer headings', () => {
  const read = readPage(page);
  const embed = pageMessage(path, read).embeds[0];
  assert.equal(embed.title, 'Call of Duty: Modern Warfare 4 Season 1 Patch Notes');
  assert.equal(embed.image.url, 'https://imgs.example/banner.jpg');
  assert.equal(embed.description, 'December 02, 2026\n\n**Multiplayer**\nWeapons · Gameplay · Playlists');
});
