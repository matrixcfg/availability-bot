// A server's setup, as /setup builds it and the store keeps it. Nothing here talks to Discord.
// Roles are kept as IDs (/setup) or, from the old .env settings, as IDs or names; the bot looks both up (findRole).
//
// { team, timezone, leaders: [role], lineupRoles: [role], leagues: [{ name, forum, role, availability }],
//   twitch: { channel, role } | null, patchNotes: { channel, role } | null, slots: [7 emojis] | null,
//   scoreboards: { channel, leagues: { [league name]: channel }, bonuses: { [league name]: { [bonus]: points } },
//     streamers: [{ userId, login, name }] } | null  (older setups have one, as streamer) }
//
// team: the name in game titles ('NØX vs 5*'). leaders: who may use the leader commands, besides Manage Server.
// lineupRoles: roles that may be in any league's lineups besides the league's own (R6, the random 6th).
// slots: the availability reactions (SLOT_EMOJIS), null for the default.
// scoreboards: where scoreboard results go, and the Twitch channel whose streams are the team's games (/scoreboards setup).

export const defaultTimezone = 'America/New_York';
export const maxLeagues = 10;

export function newConfig(serverName) {
  return { team: (serverName || 'Us').slice(0, 30), timezone: defaultTimezone, leaders: [], lineupRoles: [], leagues: [],
    twitch: null, patchNotes: null, slots: null, scoreboards: null };
}

const list = text => (text ?? '').split(',').map(each => each.trim()).filter(Boolean);

// The setup the bot had in its .env before it served many servers, for that one server (DISCORD_GUILD_ID).
export function fromEnv(env) {
  const leagues = [['CBL', 'CBL'], ['PXL', 'PXL']]
    .map(([name, key]) => ({ name, forum: env[key + '_FORUM_ID'] || null, role: env[key + '_ROLE'] || null,
      availability: env[key + '_AVAILABILITY_ID'] || null }))
    .filter(league => league.forum || league.availability);
  return {
    team: env.TEAM_NAME || 'NØX',
    timezone: env.POLL_TIMEZONE || defaultTimezone,
    leaders: list(env.LEADER_ROLE ?? '1573959138742894642, 1579634602094624851'), // CBL Leaders, PXL Leaders
    lineupRoles: list(env.LINEUP_ROLES ?? 'R6'),
    leagues,
    twitch: env.TWITCH_CHANNEL_ID ? { channel: env.TWITCH_CHANNEL_ID, role: env.TWITCH_ROLE || null } : null,
    patchNotes: env.PATCHNOTES_CHANNEL_ID ? { channel: env.PATCHNOTES_CHANNEL_ID, role: env.PATCHNOTES_ROLE || null } : null,
    slots: env.SLOT_EMOJIS ? list(env.SLOT_EMOJIS) : null,
  };
}

// The league with that name, whatever its case, or undefined.
export const findLeague = (config, name) => config.leagues.find(league => league.name.toLowerCase() === (name ?? '').trim().toLowerCase());

// The league whose forum a lineup post is in, or undefined.
export const leagueOfForum = (config, forumId) => config.leagues.find(league => league.forum && league.forum === forumId);

// Adds a league, or changes the one with that name. Throws an Error with a message for the member.
export function saveLeague(config, { name, forum, role, availability }) {
  const clean = (name ?? '').trim();
  if (!/^[\p{L}\p{N} _.\-]{1,20}$/u.test(clean)) throw new Error('A league name is 1 to 20 letters, numbers or spaces, like CBL.');
  const existing = findLeague(config, clean);
  if (!existing && config.leagues.length >= maxLeagues) throw new Error('A server can have up to ' + maxLeagues + ' leagues.');
  const league = { name: existing?.name ?? clean, forum, role, availability: availability ?? null };
  return { ...config, leagues: existing ? config.leagues.map(each => (each === existing ? league : each)) : [...config.leagues, league] };
}

export function dropLeague(config, name) {
  const existing = findLeague(config, name);
  if (!existing) throw new Error('There is no league called ' + name + '.');
  return { ...config, leagues: config.leagues.filter(each => each !== existing) };
}

// Adds a role ID to a list once, or takes it out.
export const withRole = (roles, id) => (roles.includes(id) ? roles : [...roles, id]);
export const withoutRole = (roles, id) => roles.filter(each => each !== id);

export function validTimezone(timezone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

// What /setup show says. A role or channel setting shows as a mention; one kept as a name shows as the name.
export function describe(config) {
  const role = id => (/^\d{17,20}$/.test(id ?? '') ? '<@&' + id + '>' : id ? '**' + id + '**' : '*none*');
  const channel = id => (id ? '<#' + id + '>' : '*none*');
  const roles = ids => (ids.length ? ids.map(role).join(', ') : '*none*');
  return [
    '**Team name:** ' + config.team + ' · **Time zone:** ' + config.timezone,
    '**Leaders:** ' + (config.leaders.length ? roles(config.leaders) + ', and anyone with Manage Server' : 'anyone with Manage Server'),
    '**Also allowed in every lineup:** ' + roles(config.lineupRoles),
    '**Leagues:**' + (config.leagues.length ? '' : ' *none yet: add one with* `/setup league`'),
    ...config.leagues.map(league => '- **' + league.name + '**: lineups in ' + channel(league.forum) + ' for ' + role(league.role)
      + ', availability in ' + channel(league.availability)),
    '**Twitch go-live posts:** ' + (config.twitch ? channel(config.twitch.channel) + ', pinging ' + role(config.twitch.role) : '*off*'),
    '**Patch notes:** ' + (config.patchNotes ? channel(config.patchNotes.channel) + ', pinging ' + role(config.patchNotes.role) : '*off*'),
    ...(config.scoreboards ? ['**Scoreboards:** from ' + (config.scoreboards.streamers ?? [config.scoreboards.streamer]).filter(Boolean)
      .map(each => 'twitch.tv/' + each.login).join(', ') + ', results in the game\'s lineup post and '
      + [...Object.entries(config.scoreboards.leagues ?? {}).map(([name, id]) => channel(id) + ' for ' + name),
        ...(config.scoreboards.channel ? [channel(config.scoreboards.channel) + (Object.keys(config.scoreboards.leagues ?? {}).length ? ' for the rest' : '')] : [])]
        .join(', ')] : []),
  ].join('\n');
}
