import test from 'node:test';
import assert from 'node:assert/strict';
import { readActivision, readForm, rosterMessage } from './playerinfo.mjs';

test('readActivision takes name#number and tidies spaces round the #', () => {
  assert.equal(readActivision(' Goose_xINC#4921188 '), 'Goose_xINC#4921188');
  assert.equal(readActivision('K-Mart # 3000654'), 'K-Mart#3000654');
  assert.equal(readActivision('Buhtplug'), null);
  assert.equal(readActivision('#1234567'), null);
  assert.equal(readActivision('name#abc'), null);
});

test('readForm checks each field', () => {
  assert.deepEqual(readForm({ activision: 'yuki#3686092', twitch: 'https://twitch.tv/kunasaur', platform: 'PlayStation' }),
    { info: { activision: 'yuki#3686092', platform: 'PlayStation', twitch: 'kunasaur' } });
  assert.deepEqual(readForm({ activision: 'Buhtplug#2034088', twitch: '  ', platform: 'Xbox' }),
    { info: { activision: 'Buhtplug#2034088', platform: 'Xbox', twitch: null } });
  assert.match(readForm({ activision: 'Buhtplug', twitch: '', platform: 'Xbox' }).error, /Activision ID/);
  assert.match(readForm({ activision: 'a#1234', twitch: 'not a name!', platform: 'PC' }).error, /Twitch/);
  assert.match(readForm({ activision: 'a#1234', twitch: '', platform: 'Switch' }).error, /Pick/);
});

test('rosterMessage groups by platform and links Twitch', () => {
  const message = rosterMessage([
    { userId: '2', activision: 'yuki#3686092', platform: 'PlayStation', twitch: 'kunasaur' },
    { userId: '1', activision: 'Goose_xINC#4921188', platform: 'PC', twitch: 'goose_xinc' },
    { userId: '3', activision: 'Buhtplug#2034088', platform: 'Xbox', twitch: null },
  ]);
  assert.equal(message.embeds.length, 1);
  assert.equal(message.embeds[0].description, [
    '**PC** (1)',
    '<@1> · `Goose_xINC#4921188` · [twitch.tv/goose_xinc](<https://www.twitch.tv/goose_xinc>)',
    '',
    '**PlayStation** (1)',
    '<@2> · `yuki#3686092` · [twitch.tv/kunasaur](<https://www.twitch.tv/kunasaur>)',
    '',
    '**Xbox** (1)',
    '<@3> · `Buhtplug#2034088`',
  ].join('\n'));
  assert.equal(message.embeds[0].footer.text, '3 players');
});

test('rosterMessage splits a long list over embeds and counts what does not fit', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ userId: String(1e17 + i), activision: 'Player' + i + '#1234567', platform: 'PC', twitch: 'player' + i }));
  const message = rosterMessage(many);
  assert.ok(message.embeds.length > 1);
  assert.ok(message.embeds.every(embed => embed.description.length <= 4000));
  const text = message.embeds.map(embed => embed.description).join('\n');
  assert.ok(text.length < 6000);
  const shown = text.split('\n').filter(line => line.startsWith('<@')).length;
  assert.match(text, new RegExp('…and ' + (120 - shown) + ' more$'));
});

test('rosterMessage with nobody says so', () => {
  assert.match(rosterMessage([]).embeds[0].description, /Nobody yet/);
});
