import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { answerText, dayText, ranges, responders, weekFields } from './card.mjs';
import { openStore } from './store.mjs';
import { picker, weekCard } from './views.mjs';

const week = answer => [answer, null, null, null, null, null, null];

test('hours are written as ranges', () => {
  assert.equal(ranges([0, 1, 2, 3, 4, 5]), '7–12');
  assert.equal(ranges([0, 1, 2, 4]), '7–9, 11');
  assert.equal(ranges([3]), '10');
});

test('a day lists who is available and when, who is out, and the busiest hours', () => {
  const votes = { 1: week([0, 1, 2]), 2: week([1, 2, 5]), 3: week('out') };
  assert.equal(dayText(votes, 0), '✅ <@1> 7–9\n✅ <@2> 8–9, 12\n❌ <@3>\nMost overlap: **8–9** (2 players)');
  assert.equal(dayText(votes, 1), 'No responses yet');
  assert.equal(dayText({ 1: week([4]), 2: week([0, 1, 2, 3, 4, 5]) }, 0), '✅ <@1> 11 PM only\n✅ <@2> all night\nMost overlap: **11** (2 players)');
  assert.equal(responders(votes), 3);
  assert.deepEqual([[0, 1, 2, 3], 'out', null].map(answerText), ['7–10', "can't make it", 'no answer']);
  assert.deepEqual(weekFields(['Mon'], votes, ['2', '3']).at(-1), { name: '🔒 Locked in', value: '<@2> <@3>' });
});

test('a week with too many names to fit falls back to counts', () => {
  const titles = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const votes = {};
  for (let user = 0; user < 60; user++) votes[String(100000000000000000n + BigInt(user))] = week([0, 1]);
  const fields = weekFields(titles, votes);
  assert.equal(fields[0].value, '✅ 60 available · ❌ 0 out\nMost overlap: **7–8** (60 players)');
  assert.match(weekFields(titles, { 1: week([0]) })[0].value, /<@1>/);
});

test('answers are saved to disk, cleared answers drop the member, and old cards are forgotten', () => {
  const folder = mkdtempSync(join(tmpdir(), 'availability-bot-'));
  const path = join(folder, 'nested', 'availability.json');
  try {
    let store = openStore(path);
    store.create('100', '2026-11-23', 'America/New_York');
    store.answer('100', 'a', 0, [0, 1]);
    store.answer('100', 'b', 2, 'out');
    store.answer('100', 'b', 2, null);
    store.lock('100', 'a');
    store.lock('100', 'a');
    store = openStore(path);
    assert.deepEqual(store.get('100'), { monday: '2026-11-23', timezone: 'America/New_York', votes: { a: week([0, 1]) }, locked: ['a'] });
    for (let id = 101; id <= 112; id++) store.create(String(id), '2026-11-30');
    assert.equal(store.get('100'), undefined);
    assert.ok(store.get('101'));
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('the card and the picker are valid Discord messages', () => {
  const poll = { monday: '2026-11-23', votes: { 7: week([0, 1]), 8: ['out', null, null, null, null, null, null] } };
  const card = weekCard(poll);
  const embed = card.embeds[0].toJSON();
  assert.match(embed.title, /^Availability · Nov 23/);
  assert.equal(embed.fields.length, 7);
  assert.match(embed.description, /7 PM to midnight ET\? That is <t:1795478400:t> to <t:1795496400:t> your time/);
  assert.equal(embed.fields[0].name, 'Monday, November 23');
  assert.equal(embed.footer.text, '2 players responded');
  assert.equal(card.components[0].toJSON().components[0].custom_id, 'mine');

  const container = picker('555', poll, '7').components[0].toJSON();
  const count = part => 1 + (part.components ?? []).reduce((sum, child) => sum + count(child), 0) + (part.accessory ? 1 : 0);
  assert.ok(count(container) <= 40, 'Discord allows 40 components in a message');
  const menus = container.components.filter(part => part.type === 1).map(row => row.components[0])
    .filter(part => part.custom_id.startsWith('hours:'));
  assert.equal(menus.length, 7);
  assert.equal(menus[0].custom_id, 'hours:555:0');
  assert.deepEqual(menus[0].options.filter(option => option.default).map(option => option.label), ['7 PM ET', '8 PM ET']);
  assert.equal(menus[0].options[0].value, 'all');
  const allNight = { monday: poll.monday, votes: { 7: week([0, 1, 2, 3, 4, 5]) } };
  const allNightMenu = picker('555', allNight, '7').components[0].toJSON().components[2].components[0];
  assert.deepEqual(allNightMenu.options.filter(option => option.default).map(option => option.value), ['all']);
  const outButton =picker('555', poll, '8').components[0].toJSON().components[1].accessory;
  assert.deepEqual([outButton.custom_id, outButton.style], ['out:555:0', 4]);

  const lockButton = view => view.components[0].toJSON().components.at(-1).components[0];
  assert.deepEqual([lockButton(picker('555', poll, '7')).custom_id, lockButton(picker('555', poll, '7')).disabled], ['lock:555', false]);
  const lockedPoll = { ...poll, locked: ['7'] };
  assert.equal(lockButton(picker('555', lockedPoll, '7')).disabled, true);
  const lockedFields = weekCard(lockedPoll).embeds[0].toJSON().fields;
  assert.equal(lockedFields[0].value, '✅ <@7> 7–8\n❌ <@8>');
  assert.deepEqual(lockedFields[7], { name: '🔒 Locked in', value: '<@7>' });
});
