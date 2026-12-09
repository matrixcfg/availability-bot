import test from 'node:test';
import assert from 'node:assert/strict';
import { departed, pickerMenus, playerBlock, readActivision, readForm, rosterMessages } from './playerinfo.mjs';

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

test('rosterMessages gives each player a block, A to Z, with the counts at the bottom', () => {
  const messages = rosterMessages([
    { userId: '2', activision: 'yuki#3686092', platform: 'PlayStation', twitch: 'kunasaur' },
    { userId: '1', activision: 'Goose_xINC#4921188', platform: 'PC', twitch: 'goose_xinc' },
    { userId: '3', activision: 'Buhtplug#2034088', platform: 'Xbox', twitch: null },
    { userId: '4', activision: 'JFLAiR#5349069', platform: 'PC', twitch: null },
  ]);
  assert.equal(messages.length, 2);
  assert.match(messages[0].content, /Player info/);
  assert.deepEqual(messages[0].embeds, []);
  assert.equal(messages[1].content, '');
  assert.equal(messages[1].embeds[0].description, [
    '\u200e<@3>',
    '`Buhtplug#2034088`',
    'Xbox',
    '',
    '\u200e<@1>',
    '`Goose_xINC#4921188`',
    'https://www.twitch.tv/goose_xinc',
    'PC',
    '',
    '\u200e<@4>',
    '`JFLAiR#5349069`',
    'PC',
    '',
    '\u200e<@2>',
    '`yuki#3686092`',
    'https://www.twitch.tv/kunasaur',
    'PlayStation',
  ].join('\n'));
  assert.equal(messages[1].embeds[0].footer.text, '4 players · 2 PC · 1 PlayStation · 1 Xbox');
});

test('rosterMessages carries a long list on into more messages, never splitting a player', () => {
  const many = Array.from({ length: 150 }, (_, i) => ({ userId: String(1e17 + i), activision: 'Player' + String(i).padStart(3, '0') + '#1234567', platform: i < 100 ? 'PC' : 'Xbox', twitch: 'player' + i }));
  const [heading, ...messages] = rosterMessages(many);
  assert.match(heading.content, /Player info/);
  assert.ok(messages.length > 2);
  assert.ok(messages.every(message => message.embeds[0].description.length <= 4000));
  assert.equal(messages.filter(message => message.content).length, 0);
  assert.equal(messages.filter(message => message.embeds[0].footer).length, 1);
  assert.equal(messages.at(-1).embeds[0].footer.text, '150 players · 100 PC · 50 Xbox');
  const text = messages.map(message => message.embeds[0].description).join('\n\n');
  assert.equal(text.split('\n').filter(line => line.startsWith('\u200e<@')).length, 150);
  for (const message of messages) assert.match(message.embeds[0].description, /^\u200e<@/);
});

test('rosterMessages shows a platform emoji in place of the name where there is one', () => {
  const [, message] = rosterMessages([
    { userId: '1', activision: 'a#1234', platform: 'PC', twitch: null },
    { userId: '2', activision: 'b#1234', platform: 'Xbox', twitch: null },
  ], { PC: '<:pc:1580038287102443631>' });
  assert.equal(message.embeds[0].description, '\u200e<@1>\n`a#1234`\n<:pc:1580038287102443631>\n\n\u200e<@2>\n`b#1234`\nXbox');
  assert.equal(message.embeds[0].footer.text, '2 players · 1 PC · 1 Xbox');
});

test('rosterMessages with nobody says so', () => {
  assert.match(rosterMessages([])[1].embeds[0].description, /Nobody yet/);
  assert.equal(rosterMessages([])[1].embeds[0].footer.text, '0 players');
});

test('departed picks out the players no longer in the server', () => {
  const entries = [{ userId: '1' }, { userId: '2' }, { userId: '3' }];
  assert.deepEqual(departed(entries, new Set(['1', '3', '9'])), [{ userId: '2' }]);
  assert.deepEqual(departed(entries, new Set(['1', '2', '3'])), []);
});

test('playerBlock lays out one player as in the list, Twitch only when there is one', () => {
  assert.equal(playerBlock({ userId: '1', activision: 'Goose#123', platform: 'PC', twitch: 'goose' }, { PC: '<:pc:9>' }),
    '\u200e<@1>\n`Goose#123`\nhttps://www.twitch.tv/goose\n<:pc:9>');
  assert.equal(playerBlock({ userId: '1', activision: 'Goose#123', platform: 'Xbox', twitch: null }), '\u200e<@1>\n`Goose#123`\nXbox');
});

test('pickerMenus lists by server name A to Z and splits into menus of 25, or gives up past the limit', () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({ userId: 'u' + i, activision: 'P' + String(29 - i).padStart(2, '0') + '#1' }));
  const menus = pickerMenus(entries, { u3: 'goose', u5: 'Alpha' });
  assert.deepEqual(menus.map(each => each.length), [25, 5]);
  assert.deepEqual(menus[0][0], { label: 'Alpha', value: 'u5', description: 'P24#1' });
  assert.deepEqual(menus[0][1], { label: 'goose', value: 'u3', description: 'P26#1' });
  assert.deepEqual(menus[0][2], { label: 'P00#1', value: 'u29' });
  assert.equal(pickerMenus(entries, {}, 1), null);
  assert.deepEqual(pickerMenus([]), []);
});
