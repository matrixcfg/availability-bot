import assert from 'node:assert/strict';
import test from 'node:test';
import { describe, dropLeague, findLeague, fromEnv, leagueOfForum, newConfig, saveLeague, validTimezone, withRole, withoutRole } from './config.mjs';

test('the old .env settings become the home server setup', () => {
  const config = fromEnv({ CBL_FORUM_ID: '11', CBL_ROLE: '12', CBL_AVAILABILITY_ID: '13', PXL_FORUM_ID: '21', PXL_ROLE: 'PXL',
    PXL_AVAILABILITY_ID: '23', TWITCH_CHANNEL_ID: '31', PATCHNOTES_CHANNEL_ID: '41' });
  assert.deepEqual(config, {
    team: 'NØX', timezone: 'America/New_York', leaders: ['1573959138742894642', '1579634602094624851'], lineupRoles: ['R6'],
    leagues: [{ name: 'CBL', forum: '11', role: '12', availability: '13' }, { name: 'PXL', forum: '21', role: 'PXL', availability: '23' }],
    twitch: { channel: '31', role: null }, patchNotes: { channel: '41', role: null }, slots: null,
  });
  assert.deepEqual(fromEnv({ CBL_FORUM_ID: '1', LEADER_ROLE: 'Leaders', LINEUP_ROLES: '' }).leagues.map(each => each.name), ['CBL']);
  assert.deepEqual(fromEnv({ LEADER_ROLE: 'Leaders', LINEUP_ROLES: '' }).lineupRoles, []);
});

test('leagues are added, changed by name in any case, found by forum, and removed', () => {
  let config = newConfig('Some Team');
  assert.equal(config.team, 'Some Team');
  config = saveLeague(config, { name: 'CBL', forum: 'f1', role: 'r1' });
  config = saveLeague(config, { name: 'cbl', forum: 'f2', role: 'r1', availability: 'a' });
  assert.deepEqual(config.leagues, [{ name: 'CBL', forum: 'f2', role: 'r1', availability: 'a' }]);
  assert.equal(findLeague(config, ' Cbl ').forum, 'f2');
  assert.equal(leagueOfForum(config, 'f2').name, 'CBL');
  assert.equal(leagueOfForum(config, 'f1'), undefined);
  assert.throws(() => saveLeague(config, { name: '<bad>', forum: 'f' }), /1 to 20/);
  assert.deepEqual(dropLeague(config, 'CBL').leagues, []);
  assert.throws(() => dropLeague(config, 'PXL'), /no league called PXL/);
});

test('role lists hold each role once', () => {
  assert.deepEqual(withRole(withRole(['1'], '2'), '2'), ['1', '2']);
  assert.deepEqual(withoutRole(['1', '2'], '1'), ['2']);
});

test('time zones are checked, and the setup reads back as text', () => {
  assert.equal(validTimezone('Europe/London'), true);
  assert.equal(validTimezone('Mars/Base'), false);
  const text = describe(saveLeague({ ...newConfig('X'), leaders: ['123456789012345678'] }, { name: 'CBL', forum: '9', role: 'PXL' }));
  assert.match(text, /\*\*Leaders:\*\* <@&123456789012345678>, and anyone with Manage Server/);
  assert.match(text, /- \*\*CBL\*\*: lineups in <#9> for \*\*PXL\*\*, availability in \*none\*/);
  assert.match(text, /Twitch go-live posts:\*\* \*off\*/);
});
