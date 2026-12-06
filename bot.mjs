import {
  ChannelType, Client, Events, GatewayIntentBits, GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel,
  MessageFlags, PermissionFlagsBits, Routes, SlashCommandBuilder,
} from 'discord.js';
import { gameTitle, resolveGame, zoneLabel } from './game.mjs';
import { heading, rangeText, resolveDays } from './week.mjs';

const {
  DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York', SLOT_EMOJIS, TEAM_NAME = 'NØX',
  CBL_FORUM_ID, CBL_ROLE, PXL_FORUM_ID, PXL_ROLE,
} = process.env;
if (!DISCORD_TOKEN || !/^\d{17,20}$/.test(DISCORD_GUILD_ID ?? '')) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_GUILD_ID in .env.');
}
new Intl.DateTimeFormat('en-US', { timeZone: POLL_TIMEZONE }); // fail at startup on a bad timezone

// One reaction per hour from 7 PM to midnight, then "can't make it".
// Each entry is a standard emoji, a server emoji pasted as <:name:id>, or just a server emoji's name.
const slots = SLOT_EMOJIS
  ? SLOT_EMOJIS.split(',').map(emoji => emoji.trim())
  // 7️⃣ 8️⃣ 9️⃣ 🔟 are standard. There is no standard 11 or 12, so those are server emojis with these names.
  : ['7️⃣', '8️⃣', '9️⃣', '🔟', 'keycap_11', 'keycap_12', '❌'];
if (slots.length !== 7 || slots.some(emoji => !emoji)) {
  throw new Error('SLOT_EMOJIS needs 7 comma-separated emojis: 7, 8, 9, 10, 11, 12 and unavailable.');
}

// Turns the configured entries into what message.react accepts. Server emojis are looked up first,
// so a wrong name or id is reported before anything is posted.
async function reactions(guild) {
  const pasted = /^<a?:\w+:(\d+)>$/;
  const named = /^[\x21-\x7e]+$/; // plain text, so not a standard emoji
  if (!slots.some(slot => pasted.test(slot) || named.test(slot))) return slots;
  const available = await guild.emojis.fetch();
  return slots.map(slot => {
    const id = pasted.exec(slot)?.[1];
    if (!id && !named.test(slot)) return slot;
    const found = id ? available.get(id) : available.find(emoji => emoji.name === slot);
    if (!found) throw new Error('This server has no emoji matching ' + slot + '. Check SLOT_EMOJIS.');
    return found; // the emoji itself: react needs its name as well as its id
  });
}

// The leagues /game can schedule for: the forum each one's game posts go in, and the role pinged in them.
const leagues = {
  CBL: { forum: CBL_FORUM_ID, role: CBL_ROLE },
  PXL: { forum: PXL_FORUM_ID, role: PXL_ROLE },
};
for (const [league, { forum }] of Object.entries(leagues)) {
  if (forum && !/^\d{17,20}$/.test(forum)) throw new Error(league + '_FORUM_ID must be a channel ID.');
}
const gameLength = 2 * 3600000; // how long the Discord event says a game lasts

const availabilityCommand = new SlashCommandBuilder()
  .setName('availability')
  .setDescription('Post an availability check in this channel (the coming week unless you give dates)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption(option => option.setName('start')
    .setDescription('First day, e.g. 12/14 or friday. Alone, it posts seven days from this date.'))
  .addStringOption(option => option.setName('end')
    .setDescription('Last day, e.g. 12/20 or sunday. Posts every day from start to end.'))
  .addRoleOption(option => option.setName('ping').setDescription('Role to notify'));

const gameCommand = new SlashCommandBuilder()
  .setName('game')
  .setDescription('Schedule a league game: creates a Discord event and opens the lineup post')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption(option => option.setName('league').setDescription('Which league the game is in').setRequired(true)
    .addChoices(...Object.keys(leagues).map(league => ({ name: league, value: league }))))
  .addStringOption(option => option.setName('opponent').setDescription('The other team, e.g. 5*').setRequired(true)
    .setMaxLength(40))
  .addStringOption(option => option.setName('date').setDescription('e.g. 12/12 or saturday').setRequired(true))
  .addStringOption(option => option.setName('time')
    .setDescription('Eastern time, e.g. 9pm, 10:30pm or midnight (midnight counts as the end of that date)').setRequired(true))
  .addStringOption(option => option.setName('note').setDescription('Shown in brackets after the opponent, e.g. Chall')
    .setMaxLength(20));

const needed = [
  PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.AddReactions, PermissionFlagsBits.ReadMessageHistory,
];

async function post(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const channel = interaction.channel;
  if (!channel?.isSendable() || !interaction.appPermissions.has(needed)) {
    return reply('The bot needs View Channel, Send Messages, Add Reactions and Read Message History here.');
  }
  const role = interaction.options.getRole('ping');
  if (role && !role.mentionable && !interaction.memberPermissions.has(PermissionFlagsBits.MentionEveryone)) {
    return reply('You need Mention Everyone to ping a role that is not mentionable.');
  }
  let days;
  try {
    days = resolveDays(interaction.options.getString('start'), interaction.options.getString('end'), POLL_TIMEZONE);
  } catch (error) {
    return reply(error.message);
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const emojis = await reactions(interaction.guild);

  // Headings first, then the reactions, and the ping last so nobody is called to a half-built post.
  const messages = [];
  for (const day of days) messages.push(await channel.send('## ' + heading(day)));
  for (const message of messages) {
    for (const emoji of emojis) await message.react(emoji);
  }
  await channel.send({
    content: (role ? '<@&' + role.id + '>\n' : '') + 'Availability is up for ' + rangeText(days) + ' so put reacts in!!',
    allowedMentions: { parse: [], roles: role ? [role.id] : [] },
  });
  return interaction.editReply('Availability posted.');
}

// A role setting is an ID or a role name. Returns null when none is set.
// Roles that belong to a bot are skipped when matching by name: in NØX the bot's own role is also called NØX.
async function findRole(guild, setting) {
  if (!setting) return null;
  const roles = await guild.roles.fetch();
  const role = roles.get(setting) ?? roles.find(each => each.name === setting && !each.managed);
  if (!role) throw new Error('This server has no role matching ' + setting + '.');
  return role;
}

// /game: create the Discord event (calendar button and reminder), then the lineup post in that league's forum.
async function game(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const league = interaction.options.getString('league', true);
  const { forum: forumId, role: roleSetting } = leagues[league];
  if (!forumId) return reply('No forum is set up for ' + league + '. Set ' + league + '_FORUM_ID and restart the bot.');
  let when;
  try {
    when = resolveGame(interaction.options.getString('date', true), interaction.options.getString('time', true), POLL_TIMEZONE);
  } catch (error) {
    return reply(error.message);
  }
  const opponent = interaction.options.getString('opponent', true).trim();
  const note = interaction.options.getString('note')?.trim() || null;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const guild = interaction.guild;
  const me = await guild.members.fetchMe();
  if (!me.permissions.any([PermissionFlagsBits.CreateEvents, PermissionFlagsBits.ManageEvents])) {
    return interaction.editReply('The bot needs the Create Events permission.');
  }
  const forum = await guild.channels.fetch(forumId).catch(() => null);
  if (forum?.type !== ChannelType.GuildForum) {
    return interaction.editReply('The bot cannot see the ' + league + ' forum. Check ' + league + '_FORUM_ID and that the bot is allowed in that channel.');
  }
  if (!forum.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.SendMessagesInThreads])) {
    return interaction.editReply('The bot needs View Channel, Create Posts and Send Messages in Posts in <#' + forum.id + '>.');
  }
  const role = await findRole(guild, roleSetting);

  const matchup = TEAM_NAME + ' vs ' + opponent + (note ? ' (' + note + ')' : '');
  const title = gameTitle({ team: TEAM_NAME, opponent, note, ...when, zone: zoneLabel(POLL_TIMEZONE, when.start) });
  const unix = Math.floor(when.start.getTime() / 1000);
  const event = await guild.scheduledEvents.create({
    name: (league + ': ' + matchup).slice(0, 100),
    scheduledStartTime: when.start,
    scheduledEndTime: new Date(when.start.getTime() + gameLength),
    privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
    entityType: GuildScheduledEventEntityType.External,
    entityMetadata: { location: (league + ' · ' + matchup).slice(0, 100) },
    description: league + ' game: ' + matchup + '.',
  });
  let post;
  try {
    post = await forum.threads.create({
      name: title,
      message: {
        content: [
          (role ? '<@&' + role.id + '> ' : '') + 'Lineups!!',
          '**' + league + '** · ' + matchup,
          '<t:' + unix + ':F> (<t:' + unix + ':R>)',
          'Tap **Interested** on the event for a reminder, or use its menu to add it to your calendar: ' + event.url,
        ].join('\n'),
        allowedMentions: { parse: [], roles: role ? [role.id] : [] },
      },
    });
  } catch (error) {
    await event.delete().catch(deleteError => console.error('Could not remove the event:', deleteError.message));
    throw error;
  }
  await event.edit({ description: league + ' game: ' + matchup + '.\nLineups: ' + post.url })
    .catch(error => console.error('Post created, event description not updated:', error.message));
  return interaction.editReply('Scheduled: [' + title + '](' + post.url + ') with an [event](' + event.url + ').');
}

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

client.on(Events.InteractionCreate, interaction => {
  if (interaction.guildId !== DISCORD_GUILD_ID || !interaction.isChatInputCommand()) return;
  const action = { availability: post, game }[interaction.commandName];
  if (!action) return;
  action(interaction).catch(error => {
    console.error('/' + interaction.commandName + ' failed:', error);
    const content = 'That did not finish: ' + error.message;
    (interaction.deferred ? interaction.editReply(content) : interaction.reply({ content, flags: MessageFlags.Ephemeral }))
      .catch(replyError => console.error('Could not report the failure:', replyError.message));
  });
});

client.once(Events.ClientReady, async ready => {
  try {
    // Replaces the server's whole command list, so commands from older versions disappear.
    await client.rest.put(Routes.applicationGuildCommands(ready.application.id, DISCORD_GUILD_ID), {
      body: [availabilityCommand.toJSON(), gameCommand.toJSON()],
    });
    console.log(`Ready as ${ready.user.tag}. Commands: /availability, /game.`);
  } catch (error) {
    console.error('Command registration failed:', error);
    client.destroy();
    process.exitCode = 1;
  }
});

await client.login(DISCORD_TOKEN);
