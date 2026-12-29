import {
  ActionRowBuilder, ApplicationCommandType, AttachmentBuilder, InteractionContextType, ButtonBuilder, ButtonStyle, ChannelType, Client, ContextMenuCommandBuilder, Events, GatewayIntentBits,
  GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel, LabelBuilder, MessageFlags, ModalBuilder,
  PermissionFlagsBits, Routes, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { addPlayer, addSub, dueReminder, lineupDirectMessage, newLineup, openSpots, reminderDirectMessage, removeLeavers, removePlayer, renderLineup, swapPlayers, watchAvailability, myGamesText, historyText } from './lineup.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt } from 'node:crypto';
import { emojiSlot, gameEvening, gameTitle, googleCalendarUrl, icsEvent, mentionsDate, pickLineup, resolveGame, retitle, withOpponent, slotIndex, teamSizes, timeLabel, zonedParts, zoneLabel } from './game.mjs';
import { closingText, isClosing, nudgeDirectMessage, nudgeMessage, planWeeks, postDay, reactedEveryDay, toUnmark, weekPosts } from './availability.mjs';
import { openStore } from './store.mjs';
import {
  defaultTimezone, describe, dropLeague, findLeague, fromEnv, leagueOfForum, newConfig, saveLeague, validTimezone, withRole, withoutRole,
} from './config.mjs';
import { followUpText, openingText, panelText, ticketName, ticketTextLimit } from './tickets.mjs';
import { departed, pickerMenus, playerBlock, platforms, readForm, rosterMessages } from './playerinfo.mjs';
import { liveMessage, planLive, planSync, readLogin, shownKey, twitchApi } from './twitch.mjs';
import {
  assignGames, backupPlan, reconnected, clock, durationSeconds, streamersOf, gameText, matchByTime, matchByTitle, maxTries, normal, offlineGrace, progressText, readVideoId, resultsHead,
  retryDelay, statusText, threadOpponent, uploadLimit, videoUrl, vodPoll, vodWait, workerApi,
} from './scoreboards.mjs';
import { bonusKinds, bonusLine, bonusPresets, claimable, findBonuses, total, whoIs } from './bonuses.mjs';
import { indexUrl, modernWarfarePages, pageMessage, planPatchNotes, readPage, site, updateMessage } from './patchnotes.mjs';
import {
  addDays, comingWeek, heading, mondayOf, nudgeDue, rotation, today, weekDays, weekText,
} from './week.mjs';

const { DISCORD_TOKEN, DISCORD_GUILD_ID, DATA_DIR = 'data', TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET } = process.env;
if (!DISCORD_TOKEN) throw new Error('Set DISCORD_TOKEN in .env.');
// The one server the bot served before each server had its own /setup: its .env settings become that server's setup.
if (DISCORD_GUILD_ID && !/^\d{17,20}$/.test(DISCORD_GUILD_ID)) throw new Error('DISCORD_GUILD_ID must be a server ID.');

// Go-live posts need both the Twitch app's ID and secret; without them /setup says Twitch posts are not available.
const twitch = TWITCH_CLIENT_ID && TWITCH_CLIENT_SECRET ? twitchApi(TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET) : null;
// Scoreboard scans need Twitch, the GPU worker's address and secret, and the servers allowed to use the worker (it
// is the bot owner's, so other servers that invite the bot do not get it). Without all of them /scoreboards is not there.
const { SCOREBOARD_WORKER_URL, SCOREBOARD_WORKER_SECRET, SCOREBOARD_GUILDS = '' } = process.env;
const scanner = twitch && SCOREBOARD_WORKER_URL && SCOREBOARD_WORKER_SECRET ? workerApi(SCOREBOARD_WORKER_URL, SCOREBOARD_WORKER_SECRET) : null;
const scanGuilds = new Set(SCOREBOARD_GUILDS.split(',').map(each => each.trim()).filter(Boolean));
const scansAllowed = guildId => Boolean(scanner) && scanGuilds.has(guildId);
const hour = 3600000;
const gameLength = 2 * hour; // how long the Discord event says a game lasts
const unfollowAfter = 4 * hour; // after the start time, everyone is removed from the lineup post

mkdirSync(DATA_DIR, { recursive: true });
const store = openStore(join(DATA_DIR, 'bot.db'), { home: DISCORD_GUILD_ID || null });
if (DISCORD_GUILD_ID && !store.config(DISCORD_GUILD_ID)) {
  store.saveConfig(DISCORD_GUILD_ID, fromEnv(process.env));
  console.log('Moved the .env settings into the setup of server ' + DISCORD_GUILD_ID + '. From now on, change them with /setup.');
}

// A server's setup (config.mjs), or null for a server that has not run /setup. Read fresh each time: /setup can change it.
const configOf = guildId => store.config(guildId);
const zoneOf = guild => configOf(guild.id ?? guild)?.timezone ?? defaultTimezone;

// One reaction per hour from 7 PM to midnight, then "can't make it".
// Each entry is a standard emoji, a server emoji pasted as <:name:id>, or just a server emoji's name.
// 7️⃣ 8️⃣ 9️⃣ 🔟 are standard. There is no standard 11 or 12: the default uses server emojis named keycap_11 and
// keycap_12. A server without them gets them added from assets/ (the bot needs Create Expressions for that), and
// until it has them the 🕚 and 🕛 clock faces stand in.
const defaultSlots = ['7️⃣', '8️⃣', '9️⃣', '🔟', 'keycap_11', 'keycap_12', '❌'];
const slotFallback = { keycap_11: '🕚', keycap_12: '🕛' };
const emojiAssets = new URL('./assets/', import.meta.url);
const emojiTried = new Set(); // servers the bot already tried adding them to since it started, so it asks once
async function addKeycapEmojis(guild, available) {
  if (emojiTried.has(guild.id)) return;
  emojiTried.add(guild.id); // also without the permission: /setup league clears it, to try again once it is given
  const me = await guild.members.fetchMe();
  if (!me.permissions.any([PermissionFlagsBits.CreateGuildExpressions, PermissionFlagsBits.ManageGuildExpressions])) return;
  for (const name of Object.keys(slotFallback)) {
    if (available.some(emoji => emoji.name === name)) continue;
    try {
      await guild.emojis.create({ attachment: fileURLToPath(new URL(name + '.png', emojiAssets)), name });
      console.log('Added the ' + name + ' emoji to ' + guild.name + '.');
    } catch (error) {
      console.error('Could not add the ' + name + ' emoji to ' + guild.name + ':', error.message);
    }
  }
}

// Turns the server's entries into what message.react accepts. Server emojis are looked up first,
// so a wrong name or id is reported before anything is posted.
async function reactions(guild) {
  const custom = configOf(guild.id)?.slots;
  const slots = custom?.length === 7 ? custom : defaultSlots;
  const pasted = /^<a?:\w+:(\d+)>$/;
  const named = /^[\x21-\x7e]+$/; // plain text, so not a standard emoji
  if (!slots.some(slot => pasted.test(slot) || named.test(slot))) return slots;
  let available = await guild.emojis.fetch();
  if (!custom && Object.keys(slotFallback).some(name => !available.some(emoji => emoji.name === name)) && !emojiTried.has(guild.id)) {
    await addKeycapEmojis(guild, available);
    available = await guild.emojis.fetch();
  }
  return slots.map(slot => {
    const id = pasted.exec(slot)?.[1];
    if (!id && !named.test(slot)) return slot;
    const found = id ? available.get(id) : available.find(emoji => emoji.name === slot);
    if (found) return found; // the emoji itself: react needs its name as well as its id
    if (!custom && slotFallback[slot]) return slotFallback[slot];
    throw new Error('This server has no emoji matching ' + slot + '.');
  });
}

const availabilityCommand = new SlashCommandBuilder()
  .setName('availability')
  .setDescription('Post a Monday-to-Sunday availability week here, unless it is already up')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption(option => option.setName('week')
    .setDescription('Which week (default: this week on a Monday, otherwise next week)')
    .addChoices({ name: 'This week', value: 'this' }, { name: 'Next week', value: 'next' }))
  .addRoleOption(option => option.setName('ping').setDescription('Role to notify'));

const gameCommand = new SlashCommandBuilder()
  .setName('game')
  .setDescription('Schedule a league game: creates a Discord event and opens the lineup post')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption(option => option.setName('league').setDescription('Which league the game is in').setRequired(true)
    .setAutocomplete(true)) // each server's own leagues (/setup league)
  .addStringOption(option => option.setName('opponent').setDescription('The other team, e.g. 5*').setRequired(true)
    .setMaxLength(40))
  .addStringOption(option => option.setName('date').setDescription('e.g. 12/12 or saturday').setRequired(true))
  .addStringOption(option => option.setName('time')
    .setDescription("The server's time zone, e.g. 9pm or 12am. 12/9 12am is the midnight that starts 12/9").setRequired(true))
  .addStringOption(option => option.setName('size').setDescription('Team size: how many available players go in the lineup')
    .setRequired(true).addChoices(...Object.keys(teamSizes).map(size => ({ name: size, value: size }))))
  .addStringOption(option => option.setName('note').setDescription('Shown in brackets after the opponent, e.g. Chall')
    .setMaxLength(20))
  .addBooleanOption(option => option.setName('test')
    .setDescription('Post it marked [TEST] without notifying anyone: no role or player pings'));

const lineupCommand = new SlashCommandBuilder()
  .setName('lineup')
  .setDescription('Change the lineup of the game post you run this in')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(sub => sub.setName('add').setDescription('Put someone in the first open spot (a sub moves up)')
    .addUserOption(option => option.setName('player').setDescription('Who to add').setRequired(true)))
  .addSubcommand(sub => sub.setName('sub').setDescription('Add someone to the subs (a starter moves down; the first sub takes their spot)')
    .addUserOption(option => option.setName('player').setDescription('Who to add as a sub').setRequired(true)))
  .addSubcommand(sub => sub.setName('remove').setDescription('Take a starter or sub out; for a starter, the first sub moves up')
    .addUserOption(option => option.setName('player').setDescription('Who to take out').setRequired(true)))
  .addSubcommand(sub => sub.setName('swap').setDescription('Replace a starter with someone else in the same spot')
    .addUserOption(option => option.setName('out').setDescription('The starter coming out').setRequired(true))
    .addUserOption(option => option.setName('in').setDescription('Who goes in').setRequired(true)))
  .addSubcommand(sub => sub.setName('move').setDescription('Move this game: the title, event, calendar links and reminders follow')
    .addStringOption(option => option.setName('date').setDescription('e.g. 12/12 or saturday').setRequired(true))
    .addStringOption(option => option.setName('time').setDescription("The server's time zone, e.g. 9pm or 10:30pm").setRequired(true)))
  .addSubcommand(sub => sub.setName('opponent').setDescription('Change the other team: the title, event and calendar links follow')
    .addStringOption(option => option.setName('team').setDescription('The other team, e.g. 5*').setRequired(true).setMaxLength(40)))
  .addSubcommand(sub => sub.setName('cancel').setDescription('Cancel this game: deletes its event and marks the post cancelled'));

const twitchCommand = new SlashCommandBuilder()
  .setName('twitch')
  .setDescription('Choose whose Twitch streams get a post when they go live')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(sub => sub.setName('add').setDescription('Post when this Twitch channel goes live')
    .addStringOption(option => option.setName('channel').setDescription('Twitch name or link, e.g. jflair_wo0').setRequired(true)))
  .addSubcommand(sub => sub.setName('remove').setDescription('Stop posting for this Twitch channel')
    .addStringOption(option => option.setName('channel').setDescription('Twitch name or link').setRequired(true)))
  .addSubcommand(sub => sub.setName('list').setDescription('Show the Twitch channels the bot posts for'));

const playerInfoCommand = new SlashCommandBuilder()
  .setName('playerinfo')
  .setDescription('The player info list: Activision IDs, platforms and Twitch')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(sub => sub.setName('post').setDescription('Post the player info list and its button in this channel (moves it if it is elsewhere)'))
  .addSubcommand(sub => sub.setName('edit').setDescription("Add or change someone's info: opens the form for them")
    .addUserOption(option => option.setName('player').setDescription('Whose info to change').setRequired(true)))
  .addSubcommand(sub => sub.setName('remove').setDescription("Take someone's info off the list")
    .addUserOption(option => option.setName('player').setDescription('Whose info to remove').setRequired(true)));

const ticketsCommand = new SlashCommandBuilder()
  .setName('tickets')
  .setDescription('Tickets: members talk to the leaders privately')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(sub => sub.setName('post').setDescription('Post the Open a ticket button in this channel. Tickets open as private threads here'));

const myGamesCommand = new SlashCommandBuilder()
  .setName('mygames')
  .setDescription('My games: each member sees the games they are in a lineup for')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(sub => sub.setName('post').setDescription('Post the My games button in this channel. What it shows, only the member who presses it sees'));

const scoreboardsCommand = new SlashCommandBuilder()
  .setName('scoreboards')
  .setDescription("Final scoreboard screenshots from the Twitch VODs of the team's games")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addSubcommand(sub => sub.setName('setup').setDescription('Whose streams are the games, and where results go (they also go in the lineup post)')
    .addChannelOption(option => option.setName('channel')
      .setDescription("The results channel. A forum gets one post per opposing team, named like the team")
      .setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildForum))
    .addStringOption(option => option.setName('twitch').setDescription('The Twitch channel the games are streamed on (needed the first time)'))
    .addStringOption(option => option.setName('league').setDescription("Only this league's results go there; leave it out for the rest")
      .setMaxLength(20)))
  .addSubcommand(sub => sub.setName('scan').setDescription('Scan a Twitch VOD now')
    .addStringOption(option => option.setName('vod').setDescription('The VOD link, like twitch.tv/videos/123456789').setRequired(true))
    .addChannelOption(option => option.setName('game').setDescription("The game's lineup post, to post the results there too")
      .addChannelTypes(ChannelType.PublicThread)))
  .addSubcommand(sub => sub.setName('status').setDescription('The latest scans and how they are going'))
  .addSubcommand(sub => sub.setName('cancel').setDescription('Stop a scan')
    .addIntegerOption(option => option.setName('scan').setDescription('The scan number, from /scoreboards status').setRequired(true).setMinValue(1)))
  .addSubcommand(sub => sub.setName('retry').setDescription('Run a scan again')
    .addIntegerOption(option => option.setName('scan').setDescription('The scan number, from /scoreboards status').setRequired(true).setMinValue(1)))
  .addSubcommand(sub => sub.setName('bonuses').setDescription("A league's bonus points, posted with its results")
    .addStringOption(option => option.setName('league').setDescription('The league').setRequired(true).setMaxLength(20))
    .addStringOption(option => option.setName('preset').setDescription('Start from these points (replaces the list)')
      .addChoices(...Object.keys(bonusPresets).map(name => ({ name, value: name })), { name: 'None', value: 'none' }))
    .addStringOption(option => option.setName('bonus').setDescription('One bonus to change')
      .addChoices(...Object.entries(bonusKinds).map(([value, kind]) => ({ name: kind.name, value }))))
    .addIntegerOption(option => option.setName('points').setDescription("That bonus's points (0 turns it off)").setMinValue(0).setMaxValue(100)))
  .addSubcommand(sub => sub.setName('unwatch').setDescription("Stop watching one Twitch channel for games")
    .addStringOption(option => option.setName('twitch').setDescription('The Twitch channel').setRequired(true)))
  .addSubcommand(sub => sub.setName('off').setDescription('Stop watching for game streams here'));

// /setup: for members with Manage Server. Each server sets the bot up for itself; nothing else works until it has.
const setupCommand = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Set the bot up for this server: team name, leagues, leaders, Twitch and patch notes')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(sub => sub.setName('show').setDescription('Show how the bot is set up here'))
  .addSubcommand(sub => sub.setName('team').setDescription('The team name in game titles, and the time zone games are in')
    .addStringOption(option => option.setName('name').setDescription('e.g. NØX').setMaxLength(30))
    .addStringOption(option => option.setName('timezone').setDescription('e.g. America/New_York, America/Chicago, Europe/London')
      .setAutocomplete(true)))
  .addSubcommand(sub => sub.setName('league').setDescription('Add a league, or change one: where its lineups and availability go')
    .addStringOption(option => option.setName('name').setDescription('e.g. CBL').setRequired(true).setMaxLength(20).setAutocomplete(true))
    .addChannelOption(option => option.setName('forum').setDescription('The forum its lineup posts go in').setRequired(true)
      .addChannelTypes(ChannelType.GuildForum))
    .addRoleOption(option => option.setName('role').setDescription('Its players: pinged in lineup posts, and the only ones who can be in them')
      .setRequired(true))
    .addChannelOption(option => option.setName('availability')
      .setDescription('Where its weekly availability goes up (lineups are picked from it)').addChannelTypes(ChannelType.GuildText)))
  .addSubcommand(sub => sub.setName('remove-league').setDescription('Remove a league (its posts stay)')
    .addStringOption(option => option.setName('name').setDescription('Which league').setRequired(true).setAutocomplete(true)))
  .addSubcommand(sub => sub.setName('leaders').setDescription('Add or remove a leader role: leaders can use /game, /lineup and the rest')
    .addStringOption(option => option.setName('action').setDescription('Add or remove').setRequired(true)
      .addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }))
    .addRoleOption(option => option.setName('role').setDescription('The role').setRequired(true)))
  .addSubcommand(sub => sub.setName('lineup-role').setDescription("Add or remove a role allowed in every league's lineups, like R6")
    .addStringOption(option => option.setName('action').setDescription('Add or remove').setRequired(true)
      .addChoices({ name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }))
    .addRoleOption(option => option.setName('role').setDescription('The role').setRequired(true)))
  .addSubcommand(sub => sub.setName('twitch').setDescription('Where go-live posts go (then add streamers with /twitch). No channel turns it off')
    .addChannelOption(option => option.setName('channel').setDescription('The channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addRoleOption(option => option.setName('ping').setDescription('Role to notify')))
  .addSubcommand(sub => sub.setName('patchnotes').setDescription('Where Modern Warfare patch notes go. No channel turns them off')
    .addChannelOption(option => option.setName('channel').setDescription('The channel').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
    .addRoleOption(option => option.setName('ping').setDescription('Role to notify')));

// Long-press (or right-click) a person or their message, then Apps: their player info, one piece per message, so
// it can be copied on a phone. For everyone, like the list itself.
const playerInfoUserCommand = new ContextMenuCommandBuilder().setName('Player info').setType(ApplicationCommandType.User);
const playerInfoMessageCommand = new ContextMenuCommandBuilder().setName('Player info').setType(ApplicationCommandType.Message);

const needed = [
  PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.AddReactions, PermissionFlagsBits.ReadMessageHistory,
];

// Missing permissions (from permissionsFor().missing()) as Discord's menus name them. In a forum some have other names.
const shownNames = { ViewChannel: 'View Channel', SendMessages: 'Send Messages', SendMessagesInThreads: 'Send Messages in Threads',
  CreatePrivateThreads: 'Create Private Threads', ManageThreads: 'Manage Threads', EmbedLinks: 'Embed Links', AttachFiles: 'Attach Files',
  ReadMessageHistory: 'Read Message History', AddReactions: 'Add Reactions', ManageMessages: 'Manage Messages' };
const forumNames = { SendMessages: 'Create Posts', SendMessagesInThreads: 'Send Messages in Posts', ManageThreads: 'Manage Posts' };
const permissionList = (missing, channel) => missing
  .map(name => (channel?.type === ChannelType.GuildForum && forumNames[name]) || shownNames[name] || name).join(', ');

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
  const zone = zoneOf(interaction.guild);
  const thisWeek = mondayOf(today(zone));
  const choice = interaction.options.getString('week');
  const monday = choice === 'this' ? thisWeek : choice === 'next' ? addDays(thisWeek, 7) : comingWeek(zone);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { posted, removed } = await oneAtATime(channel.id,
    () => syncAvailability(channel, [monday], rotation(zone).keepFrom, role));
  return interaction.editReply((posted.length ? 'Posted ' : 'Already up in this channel: ') + weekText(monday) + '.'
    + (removed ? ' Removed last week\'s posts.' : ''));
}

// Which availability hour a reaction stands for: 0 to 5 for 7pm to midnight, 6 for can't make it, null for none.
// The configured SLOT_EMOJIS are known for certain; any other reaction is read from the emoji itself (emojiSlot),
// so members' posts using other emojis are understood too.
async function slotReader(guild) {
  const plain = text => (text ?? '').replace(/\uFE0F/g, '');
  const configured = new Map((await reactions(guild).catch(() => []))
    .map((emoji, slot) => [typeof emoji === 'string' ? plain(emoji) : emoji.id, slot]));
  return emoji => configured.get(emoji.id ?? plain(emoji.name)) ?? emojiSlot(emoji);
}

// Runs tasks for the same key one after another, so the weekly rotation and a Leader's /availability
// never post the same week twice.
const queues = new Map();
function oneAtATime(key, task) {
  const run = (queues.get(key) ?? Promise.resolve()).then(task);
  queues.set(key, run.catch(() => {}));
  return run;
}

// Brings an availability channel in line: posts each of the given weeks (their Mondays) that is not up yet,
// then removes the bot's posts for weeks before keepFrom. planWeeks (availability.mjs) decides which.
// Each week posted is recorded in the store, so it is not posted twice however much chat follows it.
// Returns { posted, removed }: the Mondays of the weeks posted, and how many old messages were removed.
async function syncAvailability(channel, weeks, keepFrom, role) {
  const slotOf = await slotReader(channel.guild);
  const messages = [...(await channel.messages.fetch({ limit: 100 })).values()]
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const records = messages.map(message => ({
    id: message.id,
    mine: message.author.id === client.user.id,
    content: message.content,
    hasHours: message.reactions.cache.some(reaction => {
      const slot = slotOf(reaction.emoji);
      return slot !== null && slot < 6;
    }),
  }));
  const plan = planWeeks(records, weeks, keepFrom, today(zoneOf(channel.guild)), store.weeks(channel.id));

  for (const monday of plan.post) {
    const emojis = await reactions(channel.guild);
    // Headings first, then the reactions, and the ping last so nobody is called to a half-built post.
    // If anything fails part way, what was sent is taken down again: a half-posted week would otherwise
    // count as up and never be finished. The next check tries the whole week again.
    const sent = [];
    try {
      for (const day of weekDays(monday)) sent.push(await channel.send('## ' + heading(day)));
      for (const message of sent) {
        for (const emoji of emojis) await message.react(emoji);
      }
      sent.push(await channel.send({
        content: (role ? '<@&' + role.id + '>\n' : '') + 'Availability is up for ' + weekText(monday) + ' ' + closingText,
        allowedMentions: { parse: [], roles: role ? [role.id] : [] },
      }));
      store.saveWeek(channel.id, monday.toISOString().slice(0, 10), sent.map(message => message.id));
    } catch (error) {
      for (const message of sent) await message.delete().catch(() => {});
      throw error;
    }
  }

  // By id, so a recorded week's messages go even when they are no longer among the latest 100.
  // One already deleted (by hand, say) is fine.
  for (const id of plan.remove) {
    await channel.messages.delete(id).catch(error => {
      if (error.code !== 10008) console.error('Could not remove an old availability post:', error.message);
    });
  }
  for (const monday of plan.forget) store.dropWeek(channel.id, monday);
  return { posted: plan.post, removed: plan.remove.length };
}

// Keeps each server's league availability channels on schedule: next week goes up Saturday at noon (pinging the
// league's role) and last week comes down Monday at noon, in the server's time zone. Run every few minutes; it only
// acts when something is due.
const reported = new Set(); // problems already logged, so a missing permission is not logged every few minutes
async function rotate() {
  for (const { guildId, config } of store.configs()) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) continue; // the bot is not in that server (any more)
    const { weeks, keepFrom } = rotation(config.timezone);
    for (const { name, availability, role: roleSetting } of config.leagues) {
      if (!availability) continue;
      await rotateLeague(guild, guild.name + ' ' + name, availability, roleSetting, weeks, keepFrom);
    }
  }
}

async function rotateLeague(guild, league, availability, roleSetting, weeks, keepFrom) {
  try {
    const channel = await guild.channels.fetch(availability);
    if (!channel?.permissionsFor(await guild.members.fetchMe()).has(needed)) {
      throw new Error('The bot needs View Channel, Send Messages, Add Reactions and Read Message History in <#' + availability + '>.');
    }
    const role = await findRole(guild, roleSetting).catch(() => null);
    const { posted, removed } = await oneAtATime(channel.id, () => syncAvailability(channel, weeks, keepFrom, role));
    for (const monday of posted) console.log(league + ' availability posted for ' + weekText(monday) + '.');
    if (removed) console.log(league + ' availability: removed ' + removed + ' old messages.');
    reported.delete(league);
    try {
      const nudged = await oneAtATime(channel.id, () => nudge(channel, role, keepFrom));
      if (nudged !== null) console.log(league + ' availability nudge: ' + nudged + ' players pinged.');
      reported.delete(league + ' nudge');
    } catch (error) {
      if (!reported.has(league + ' nudge')) {
        console.error('Could not nudge ' + league + ' players:', error.code === 50001
          ? 'turn on Server Members Intent for the bot in the Discord Developer Portal.' : error.message);
      }
      reported.add(league + ' nudge');
    }
  } catch (error) {
    if (!reported.has(league)) console.error('Could not update ' + league + ' availability:', error.message);
    reported.add(league);
  }
}

// The day posts of the week starting on monday (a Date): the bot's (as recorded) and any day post, the bot's or a
// member's, among the channel's latest 100 messages. Returns a Map of message ID to message; empty when the week is not up.
async function weekMessages(channel, monday) {
  const slotOf = await slotReader(channel.guild);
  const recent = [...(await channel.messages.fetch({ limit: 100 })).values()];
  const posts = new Map();
  for (const id of store.weeks(channel.id).find(each => each.monday === monday.toISOString().slice(0, 10))?.messageIds ?? []) {
    const message = recent.find(each => each.id === id) ?? await channel.messages.fetch(id).catch(error => {
      if (error.code === 10008) return null; // deleted
      throw error;
    });
    if (message) posts.set(message.id, message);
  }
  for (const id of weekPosts(recent.map(message => dayRecord(message, slotOf)), monday, today(zoneOf(channel.guild)))) {
    posts.set(id, recent.find(message => message.id === id));
  }
  return posts;
}

// A message as availability.mjs reads it: { id, mine, content, hasHours }.
function dayRecord(message, slotOf) {
  return {
    id: message.id,
    mine: message.author.id === client.user.id,
    content: message.content,
    hasHours: message.reactions.cache.some(reaction => {
      const slot = slotOf(reaction.emoji);
      return slot !== null && slot < 6;
    }),
  };
}

// Everyone who reacted with anything (an hour or ❌) on every day still to come of the week starting on monday,
// given that week's day posts (weekMessages).
async function reactedTo(channel, posts, monday) {
  const slotOf = await slotReader(channel.guild);
  const days = [];
  for (const message of posts.values()) {
    const day = postDay(dayRecord(message, slotOf), monday, today(zoneOf(channel.guild)));
    if (!day) continue;
    const reacted = new Set();
    for (const reaction of message.reactions.cache.values()) {
      for (let after; ;) {
        const users = await reaction.users.fetch({ limit: 100, after });
        for (const userId of users.keys()) reacted.add(userId);
        if (users.size < 100) break;
        after = users.lastKey();
      }
    }
    days.push({ day, reacted });
  }
  return reactedEveryDay(days, today(zoneOf(channel.guild)));
}

// Takes the reactions of people who left the server, or no longer have a role that may play in the league, off this
// week's and next week's availability posts. Run with the other checks every 5 minutes.
async function unmark() {
  for (const { guildId, config } of store.configs()) {
    const guild = client.guilds.cache.get(guildId);
    const channels = new Map(); // availability channel ID -> its leagues (leagues can share one)
    for (const league of config.leagues) {
      if (league.availability) channels.set(league.availability, [...(channels.get(league.availability) ?? []), league]);
    }
    if (!guild || !channels.size) continue;
    try {
      const here = await members(guildId);
      for (const [channelId, leagues] of channels) {
        const problem = 'unmark ' + channelId;
        await oneAtATime(channelId, () => unmarkChannel(guild, channelId, leagues, here)).then(() => reported.delete(problem), error => {
          if (!reported.has(problem)) console.error('Could not take reactions off in ' + guild.name + ':', error.message);
          reported.add(problem);
        });
      }
    } catch (error) {
      console.error('Could not check the reactions in ' + guild.name + ':', error.message);
    }
  }
}

// The reactions are only read again when their counts, or who may play, have changed since the last look.
const unmarkLooks = new Map(); // availability channel ID -> what it was last checked for
async function unmarkChannel(guild, channelId, leagues, here) {
  const channel = await guild.channels.fetch(channelId);
  const monday = mondayOf(today(zoneOf(guild)));
  const posts = new Map([...await weekMessages(channel, monday), ...await weekMessages(channel, addDays(monday, 7))]);
  // A league whose role cannot be found: nobody is taken off for their roles.
  const found = await Promise.all(leagues.map(league => lineupRoles(guild, league)));
  const roles = found.every(Boolean) ? [...new Set(found.flat().map(role => role.id))] : null;
  const allowed = [...here].filter(([, theirs]) => !roles || theirs.some(id => roles.includes(id))).map(([id]) => id).sort();
  const look = JSON.stringify([roles, allowed, [...posts.values()].map(post => [post.id, post.reactions.cache.map(each => each.count)])]);
  if (unmarkLooks.get(channelId) === look) return;

  const marks = []; // { reaction, userId }
  for (const post of posts.values()) {
    for (const reaction of post.reactions.cache.values()) {
      for (let after; ;) {
        const users = await reaction.users.fetch({ limit: 100, after });
        for (const user of users.values()) if (!user.bot) marks.push({ reaction, userId: user.id });
        if (users.size < 100) break;
        after = users.lastKey();
      }
    }
  }
  const { left, strays, unsure } = toUnmark(new Set(marks.map(each => each.userId)), here, roles);
  if (unsure) {
    console.error('Most people who reacted in #' + channel.name + ' (' + guild.name + ') do not have its league\'s role, so their reactions were left on. Check the role with /setup show.');
  }
  const off = new Set([...left, ...strays]);
  if (off.size) {
    if (!channel.permissionsFor(await guild.members.fetchMe()).has(PermissionFlagsBits.ManageMessages)) {
      throw new Error('The bot needs Manage Messages in #' + channel.name + '.');
    }
    for (const { reaction, userId } of marks) {
      if (!off.has(userId)) continue;
      await reaction.users.remove(userId).catch(error => {
        if (error.code !== 10008 && error.code !== 10014) throw error; // the post or reaction is already gone
      });
    }
    console.log('Availability in #' + channel.name + ' (' + guild.name + '): took off the reactions of ' + left.length
      + ' who left the server and ' + strays.length + ' without the role.');
  }
  unmarkLooks.set(channelId, look);
}

// The member IDs with the role, bots left out. Listing members needs Server Members Intent turned on in the
// Developer Portal (not in the client's intents).
async function rolePlayers(guild, role) {
  const players = [];
  for (let after = '0'; ;) {
    const page = await guild.members.list({ limit: 1000, after });
    for (const member of page.values()) if (!member.user.bot && member.roles.cache.has(role.id)) players.push(member.id);
    if (page.size < 1000) break;
    after = page.lastKey();
  }
  return players;
}

// Pings the league's players (members with its role) who have not reacted on any day of the week a nudge is due
// for: Sunday evening for the coming week, Wednesday evening for this one (nudgeDue, week.mjs). Each nudge is sent
// once; Wednesday's replaces Sunday's, and a nudge is removed once its week is over (keepFrom, as the rotation keeps).
// In between, the nudge that is up drops each player as they react, and goes once all of them have.
// Returns how many were pinged, or null when none was due.
async function nudge(channel, role, keepFrom) {
  const before = keepFrom.toISOString().slice(0, 10);
  for (const id of store.oldNudges(channel.id, before)) {
    await channel.messages.delete(id).catch(error => {
      if (error.code !== 10008) throw error;
    });
  }
  store.dropOldNudges(channel.id, before);
  if (!role) return null;
  await refreshNudges(channel, role, before);

  const due = nudgeDue(zoneOf(channel.guild));
  if (!due) return null;
  const monday = due.monday.toISOString().slice(0, 10);
  const sent = store.nudges(channel.id, monday);
  if (sent.some(each => each.kind === due.kind)) return null;

  const posts = await weekMessages(channel, due.monday);
  if (!posts.size) return null; // the week is not up
  // A week only just posted (by hand, or after the bot was down) gives players a few hours first.
  if (Date.now() - Math.min(...[...posts.values()].map(message => message.createdTimestamp)) < 6 * 3600000) return null;

  const message = nudgeMessage(await rolePlayers(channel.guild, role), await reactedTo(channel, posts, due.monday), weekText(due.monday), role.name);
  let messageId = null;
  if (message) {
    const posted = await channel.send({ content: message.content, allowedMentions: { users: message.missing.slice(0, 100) } });
    messageId = posted.id;
    await messagePlayers(channel, monday, due.kind, message.missing, posts, role);
  }
  for (const each of sent) if (each.messageId) await channel.messages.delete(each.messageId).catch(() => {});
  store.saveNudge(channel.id, monday, due.kind, messageId);
  return message ? message.missing.length : 0;
}

// Redraws each nudge that is up (for weeks from keepFrom, a '2026-12-07' key) without the players who have reacted
// since, and removes it once all of them have. An edit pings nobody. The reactions are only read again when the
// week's reaction counts have changed since the last look, so a quiet week costs one fetch every few minutes.
const nudgeLooks = new Map(); // nudge message ID -> the reaction counts it was last drawn for
async function refreshNudges(channel, role, keepFrom) {
  for (const { monday, kind, messageId } of store.liveNudges(channel.id, keepFrom)) {
    const posts = await weekMessages(channel, new Date(monday + 'T00:00:00Z'));
    const look = today(zoneOf(channel.guild)).toISOString().slice(0, 10) + ' ' + [...posts.values()].map(post => post.id + ':' + post.reactions.cache.map(r => r.count).join(',')).join(' ');
    if (nudgeLooks.get(messageId) === look) continue;
    const shown = await channel.messages.fetch(messageId).catch(error => {
      if (error.code === 10008) return null; // deleted by hand
      throw error;
    });
    const pinged = shown ? [...shown.content.matchAll(/<@!?(\d+)>/g)].map(match => match[1]) : [];
    const message = shown && nudgeMessage(await rolePlayers(channel.guild, role), await reactedTo(channel, posts, new Date(monday + 'T00:00:00Z')),
      weekText(new Date(monday + 'T00:00:00Z')), role.name, pinged);
    if (!message) {
      if (shown) await shown.delete().catch(() => {});
      store.saveNudge(channel.id, monday, kind, null);
      nudgeLooks.delete(messageId);
      continue;
    }
    if (message.content !== shown.content) await shown.edit({ content: message.content, allowedMentions: { parse: [] } });
    await messagePlayers(channel, monday, kind, message.missing, posts, role);
    nudgeLooks.set(messageId, look);
  }
}

// Sends each player a nudge names a direct message too, once per nudge (the store remembers who got one, even
// across restarts). A player who has direct messages from server members turned off is skipped.
async function messagePlayers(channel, monday, kind, players, posts, role) {
  const done = store.nudgeDms(channel.id, monday, kind);
  const first = [...posts.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp)[0];
  if (!first) return;
  const content = nudgeDirectMessage(weekText(new Date(monday + 'T00:00:00Z')), role.name, first.url);
  let sent = 0, closed = 0;
  for (const userId of players) {
    if (done.has(userId)) continue;
    try {
      await client.users.send(userId, { content });
      sent++;
    } catch (error) {
      if (error.code !== 50007) console.error('Could not message ' + userId + ' about availability:', error.message);
      closed++;
    }
    store.saveNudgeDm(channel.id, monday, kind, userId);
  }
  if (sent || closed) {
    console.log(role.name + ' availability nudge: messaged ' + sent + ' players directly'
      + (closed ? ', ' + closed + ' could not be messaged (direct messages off).' : '.'));
  }
}

// A role setting is an ID or a role name. Returns null when none is set.
// Roles that belong to a bot are skipped when matching by name: in NØX the bot's own role is also called NØX.
async function findRole(guild, setting) {
  if (!setting) return null;
  // The gateway keeps the cached roles current, so Discord is only asked when the role isn't there (a button has 3 seconds).
  const pick = roles => roles.get(setting) ?? roles.find(each => each.name === setting && !each.managed);
  const role = pick(guild.roles.cache) ?? pick(await guild.roles.fetch());
  if (!role) throw new Error('This server has no role matching ' + setting + '.');
  return role;
}

// Who reacted to the game's hour on that day's availability post (the bot's or a member's), leaving out anyone who also reacted ❌,
// in random order: the first ones fill the lineup and the rest are subs.
// Returns { picked, source }: those member IDs, and a short note on where they came from (or why there are none;
// null when no availability channel is set). Never throws, so /game goes ahead even when availability cannot be read.
// The availability post for a date: { day, who } where who(slot) gives a Set of the members who reacted for that
// slot (read once, then kept), or { problem } saying why there is none.
async function readDay(guild, channelId, date) {
    const slotOf = await slotReader(guild);

    // The day's post can be the bot's or anyone's: the newest message that names the date as M/D
    // and has at least one hour reaction.
    const channel = await guild.channels.fetch(channelId);
    const messages = [...(await channel.messages.fetch({ limit: 100 })).values()]
      .sort((a, b) => b.createdTimestamp - a.createdTimestamp);
    const day = messages.find(message => mentionsDate(message.content, date) && !isClosing(message.content)
      && message.reactions.cache.some(reaction => slotOf(reaction.emoji) !== null && slotOf(reaction.emoji) < 6));
    if (!day) {
      // Without the Message Content intent, Discord hides the text of other people's messages from the bot.
      const hidden = messages.some(message => !message.author.bot && !message.content && !message.embeds.length
        && !message.attachments.size && !message.stickers.size);
      return { problem: 'No availability post for ' + heading(date) + ' in <#' + channelId + '>'
        + (hidden ? ' (the bot cannot read members\' posts: turn on Message Content Intent)' : '') };
    }
    // Everyone who reacted with any emoji for the slot. Never a bot: the bot seeds its own posts' reactions.
    const read = new Map();
    const who = slot => {
      if (!read.has(slot)) {
        read.set(slot, (async () => {
          const ids = new Set();
          for (const reaction of day.reactions.cache.values()) {
            if (slotOf(reaction.emoji) !== slot) continue;
            const users = await reaction.users.fetch();
            for (const user of users.values()) if (!user.bot && user.id !== client.user.id) ids.add(user.id);
          }
          return ids;
        })());
      }
      return read.get(slot);
    };
    return { day, who };
}

// roles: only members with one of them are picked (from lineupRoles; when nobody has the first, the league's own,
// the setting is taken to be wrong and nobody is left out for their roles).
async function availablePlayers(guild, channelId, date, minutes, size, roles) {
  const none = source => ({ picked: [], source });
  if (!channelId) return none(null);
  const index = slotIndex(minutes);
  if (index === null) return none('Availability covers 7pm to midnight, so nobody was picked for ' + timeLabel(minutes));
  try {
    const found = await readDay(guild, channelId, date);
    if (found.problem) return none(found.problem);
    const { day, who } = found;
    const out = await who(6);
    const here = await members(guild.id);
    const team = roles && [...here.values()].some(each => each.includes(roles[0].id)) ? roles : null;
    // Not people who have left, nor anyone without the league's role or R6
    const players = [...await who(index)].filter(id => !out.has(id) && here.has(id)
      && (!team || team.some(role => here.get(id).includes(role.id))));
    const { lineup, subs } = pickLineup(players, teamSizes[size], randomInt);
    return {
      picked: [...lineup, ...subs],
      // The hour as text: a member's post may use emojis from another server, which the bot cannot show.
      source: size + ' · picked at random from ' + timeLabel(Math.floor(minutes / 60) * 60) + ' reacts on ['
        + heading(date) + '](<' + day.url + '>)',
    };
  } catch (error) {
    console.error('Could not read availability:', error.message);
    return none('Could not read availability: ' + error.message);
  }
}

// /game: create the Discord event (calendar button and reminder), then the lineup post in that league's forum.
async function game(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const config = configOf(interaction.guildId);
  const found = findLeague(config, interaction.options.getString('league', true));
  if (!found) {
    return reply(config.leagues.length ? 'There is no league called that here. Pick one of: ' + config.leagues.map(each => each.name).join(', ') + '.'
      : 'This server has no leagues yet. Someone with Manage Server adds one with `/setup league`.');
  }
  const { name: league, forum: forumId, role: roleSetting, availability } = found;
  const zone = config.timezone;
  let when;
  try {
    when = resolveGame(interaction.options.getString('date', true), interaction.options.getString('time', true), zone);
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
    return interaction.editReply('The bot cannot see the ' + league + ' forum. Check it with `/setup show`, and that the bot is allowed in that channel.');
  }
  if (!forum.permissionsFor(me).has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.SendMessagesInThreads])) {
    return interaction.editReply('The bot needs View Channel, Create Posts and Send Messages in Posts in <#' + forum.id + '>.');
  }
  const role = await findRole(guild, roleSetting);
  const size = interaction.options.getString('size', true);
  const quiet = interaction.options.getBoolean('test') ?? false;
  const { picked, source } = await availablePlayers(guild, availability, when.evening.date, when.evening.minutes, size,
    await lineupRoles(guild, found));
  const lineup = newLineup(teamSizes[size], picked);

  const tag = quiet ? '[TEST] ' : '';
  const matchup = config.team + ' vs ' + opponent + (note ? ' (' + note + ')' : '');
  const title = (tag + gameTitle({ team: config.team, opponent, note, ...when, zone: zoneLabel(zone, when.start) }))
    .slice(0, 100);
  const unix = Math.floor(when.start.getTime() / 1000);
  const event = await guild.scheduledEvents.create({
    name: (tag + league + ': ' + matchup).slice(0, 100),
    scheduledStartTime: when.start,
    scheduledEndTime: new Date(when.start.getTime() + gameLength),
    privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
    entityType: GuildScheduledEventEntityType.External,
    entityMetadata: { location: (league + ' · ' + matchup).slice(0, 100) },
    description: league + ' game: ' + matchup + '.',
  });
  const game = {
    title: tag + league + ': ' + matchup,
    start: when.start,
    end: new Date(when.start.getTime() + gameLength),
    details: league + ' game: ' + matchup + '. Lineup in #' + forum.name + ' on Discord. Event: ' + event.url,
    location: league + ' · ' + matchup,
  };
  const calendar = googleCalendarUrl(game);
  // On a phone the Google link opens Discord's browser, signed out of Google, so the post also carries a calendar
  // file: opening it offers to add the game to the phone's own calendar. Edits to the post keep the file.
  const canAttach = forum.permissionsFor(me).has(PermissionFlagsBits.AttachFiles);
  const files = canAttach
    ? [new AttachmentBuilder(Buffer.from(icsEvent({ ...game, uid: event.id + '@availability-bot' })), { name: 'add-to-calendar.ics' })]
    : [];
  // The post's title already names the matchup, so the message keeps to the time, the players and the links.
  // Links are wrapped in <> so Discord adds no preview cards under the post.
  const saved = {
    ...lineup,
    quiet,
    watch: { seen: picked, flagged: [] }, // they were all marked available when picked
    head: (quiet ? '**[TEST]** No one is notified about this post.\n' : '')
      + '**Lineups!!** ' + (role ? '<@&' + role.id + '>' : '') + '\n**' + league + '** · <t:' + unix + ':F> (<t:' + unix + ':R>)',
    // Small print on two lines: where the lineup came from, then the calendar links.
    foot: [
      source,
      '📅 ' + (canAttach ? 'Phone: open the file below · Computer: ' : '') + '[Google Calendar](<' + calendar + '>)'
        + ' · [Discord event](<' + event.url + '>)',
    ].filter(Boolean).map(line => '-# ' + line).join('\n'),
  };
  let post;
  try {
    post = await forum.threads.create({
      name: title,
      message: {
        ...lineupMessage(saved),
        files,
        // A test shows the same mentions but notifies nobody.
        allowedMentions: quiet ? { parse: [] } : { parse: [], roles: role ? [role.id] : [], users: picked },
      },
    });
  } catch (error) {
    await event.delete().catch(deleteError => console.error('Could not remove the event:', deleteError.message));
    throw error;
  }
  await event.edit({ description: league + ' game: ' + matchup + '.\nLineups: ' + post.url })
    .catch(error => console.error('Post created, event description not updated:', error.message));
  store.add(post.id, when.start.getTime() + unfollowAfter);
  store.saveLineup(post.id, saved);
  store.addHistory(post.id, Date.now(), 'Posted by <@' + interaction.user.id + '>: ' + lineupSummary(saved) + '.');
  const warning = (forum.permissionsFor(me).has(PermissionFlagsBits.ManageThreads) ? ''
    : '\nThe bot needs Manage Posts in <#' + forum.id + '> to remove followers ' + unfollowAfter / hour + ' hours after the start.')
    + (canAttach ? '' : '\nThe bot needs Attach Files in <#' + forum.id + '> to add the calendar file for phones.');
  return interaction.editReply('Scheduled for <t:' + unix + ':F>: [' + title + '](' + post.url + ') with an [event](' + event.url + ').' + warning);
}

// Every member sees it on the post; only leaders get the history when they press it.
const historyButton = () => new ButtonBuilder().setCustomId('lineup:history').setLabel('History').setEmoji('📜').setStyle(ButtonStyle.Secondary);

// A lineup on one line, for the history: the starters in order (open spots included), then the subs.
const lineupSummary = saved => saved.spots.map(id => (id ? '<@' + id + '>' : 'open')).join(', ')
  + (saved.subs.length ? ' · subs: ' + saved.subs.map(id => '<@' + id + '>').join(', ') : '');

// The lineup post's message: the saved top and bottom around the current lineup, with the buttons under it.
// Take open spot shows while a spot is open, Join subs once the lineup is full; Drop out is always there.
function lineupMessage(saved) {
  const buttons = [
    openSpots(saved) ? new ButtonBuilder().setCustomId('lineup:take').setLabel('Take open spot').setStyle(ButtonStyle.Success) : null,
    openSpots(saved) ? null : new ButtonBuilder().setCustomId('lineup:sub').setLabel('Join subs').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('lineup:drop').setLabel('Drop out').setStyle(ButtonStyle.Secondary),
    historyButton(),
  ].filter(Boolean);
  return {
    content: [saved.head, '', renderLineup(saved), '', saved.foot].join('\n'),
    components: [new ActionRowBuilder().addComponents(buttons)],
  };
}

// Applies a lineup change to a post: saves it, redraws the post, and tells the member who made it what changed.
// change(lineup) returns { lineup, note, ping } or throws an Error with a message for the member.
// /lineup move: the game moves, and its title, event, calendar links, file and follower clearing go with it.
async function moveGame(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const thread = interaction.channel;
  const saved = thread?.isThread() ? store.lineup(thread.id) : null;
  if (!saved) return reply('This only works in a lineup post made by /game.');
  let when;
  try {
    when = resolveGame(interaction.options.getString('date', true), interaction.options.getString('time', true), zoneOf(thread.guild));
  } catch (error) {
    return reply(error.message);
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const was = Math.floor(gameStart(saved) / 1000);
  const unix = Math.floor(when.start.getTime() / 1000);
  const end = new Date(when.start.getTime() + gameLength);
  const eventId = /events\/\d+\/(\d+)/.exec(saved.foot)?.[1];
  const event = eventId ? await thread.guild.scheduledEvents.fetch(eventId).catch(() => null) : null;
  if (event) await event.edit({ scheduledStartTime: when.start, scheduledEndTime: end });
  const game = {
    title: event?.name ?? thread.name,
    start: when.start,
    end,
    details: (event?.description?.split('\n')[0] ?? '') + ' Lineup: ' + thread.url + (event ? ' · Event: ' + event.url : ''),
    location: event?.entityMetadata?.location ?? '',
  };
  const calendar = googleCalendarUrl(game);
  const head = saved.head.replace(/<t:\d+:/g, '<t:' + unix + ':');
  const foot = saved.foot.split('\n')
    .map(line => line.replace(/\[Google Calendar\]\(<[^>]*>\)/, '[Google Calendar](<' + calendar + '>)')).join('\n');
  // Saved from a fresh read, so a button press while the event was being moved is kept. Cancelled meanwhile: left so.
  const current = store.lineup(thread.id);
  if (!current) return interaction.editReply('The game was cancelled while it was being moved, so it stays cancelled.');
  const updated = { ...current, head, foot, watch: current.watch && { seen: current.watch.seen, flagged: [] } };
  store.saveLineup(thread.id, updated);
  store.add(thread.id, when.start.getTime() + unfollowAfter);
  store.addHistory(thread.id, Date.now(), 'Moved from <t:' + was + ':f> to <t:' + unix + ':f> *(by <@' + interaction.user.id + '>)*.');
  const starter = await thread.messages.fetch(thread.id);
  const hasFile = starter.attachments.some(file => file.name.endsWith('.ics'));
  await starter.edit({
    ...lineupMessage(updated),
    allowedMentions: { parse: [] },
    // The old calendar file goes and a new one takes its place.
    ...(hasFile ? { attachments: [], files: [new AttachmentBuilder(Buffer.from(icsEvent({ ...game, uid: (eventId ?? thread.id) + '@availability-bot' })), { name: 'add-to-calendar.ics' })] } : {}),
  });
  const players = [...updated.spots, ...updated.subs].filter(Boolean);
  await thread.send({
    content: '🕒 Moved from <t:' + was + ':F> to **<t:' + unix + ':F>** (<t:' + unix + ':R>).' + (players.length ? ' ' + players.map(id => '<@' + id + '>').join(' ') : ''),
    allowedMentions: { parse: [], users: updated.quiet ? [] : players },
  });
  await interaction.editReply('Moved to <t:' + unix + ':F>.' + (event ? '' : ' (Its Discord event was not found, so only the post changed.)'));
  rename(thread, retitle(titleOf(thread), { ...when, zone: zoneLabel(zoneOf(thread.guild), when.start) }));
}

// A post's title as it will be once any rename still held by Discord's limit (about 2 per 10 minutes) goes through,
// so a move and then an opponent change both stick, whichever order Discord lets them through.
const pendingNames = new Map(); // thread ID -> the name last asked for
const titleOf = thread => pendingNames.get(thread.id) ?? thread.name;
function rename(thread, name) {
  const was = titleOf(thread);
  pendingNames.set(thread.id, name);
  // Not waited for: a held rename should not hold up the rest.
  thread.setName(name)
    .catch(error => console.error('Could not rename "' + was + '":', error.message))
    .finally(() => { if (pendingNames.get(thread.id) === name) pendingNames.delete(thread.id); });
}

// /lineup opponent: the other team changes in the post's title, its event and its calendar links.
async function changeOpponent(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const thread = interaction.channel;
  const saved = thread?.isThread() ? store.lineup(thread.id) : null;
  if (!saved) return reply('This only works in a lineup post made by /game.');
  const team = interaction.options.getString('team', true).trim().replace(/\s+/g, ' ');
  if (!team) return reply('Give the other team, e.g. `5*`.');
  const title = withOpponent(titleOf(thread), team);
  if (title === titleOf(thread)) return reply(/\bvs\b/i.test(titleOf(thread)) ? 'The other team is **' + team + '** already.' : 'This post has no "vs" in its title to change.');
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const eventId = /events\/\d+\/(\d+)/.exec(saved.foot)?.[1];
  let event = eventId ? await thread.guild.scheduledEvents.fetch(eventId).catch(() => null) : null;
  if (event) {
    event = await event.edit({ name: withOpponent(event.name, team), description: event.description?.split('\n').map(line => withOpponent(line, team)).join('\n') });
  }
  const start = new Date(gameStart(saved));
  const game = {
    title: event?.name ?? title,
    start,
    end: new Date(start.getTime() + gameLength),
    details: (event?.description?.split('\n')[0] ?? '') + ' Lineup: ' + thread.url + (event ? ' · Event: ' + event.url : ''),
    location: event?.entityMetadata?.location ?? '',
  };
  const calendar = googleCalendarUrl(game);
  const current = store.lineup(thread.id);
  if (!current) return interaction.editReply('The game was cancelled meanwhile, so it was left as it is.');
  const updated = { ...current, foot: current.foot.split('\n')
    .map(line => line.replace(/\[Google Calendar\]\(<[^>]*>\)/, '[Google Calendar](<' + calendar + '>)')).join('\n') };
  store.saveLineup(thread.id, updated);
  store.addHistory(thread.id, Date.now(), 'Opponent changed to **' + team.replace(/[*_`~|]/g, '\\$&') + '** *(by <@' + interaction.user.id + '>)*.');
  const starter = await thread.messages.fetch(thread.id);
  const hasFile = starter.attachments.some(file => file.name.endsWith('.ics'));
  await starter.edit({
    ...lineupMessage(updated),
    allowedMentions: { parse: [] },
    ...(hasFile ? { attachments: [], files: [new AttachmentBuilder(Buffer.from(icsEvent({ ...game, uid: (eventId ?? thread.id) + '@availability-bot' })), { name: 'add-to-calendar.ics' })] } : {}),
  });
  await interaction.editReply('The other team is now **' + team + '**.' + (event ? '' : ' (Its Discord event was not found, so only the post changed.)'));
  rename(thread, title);
}

// /lineup cancel: the event goes, the post says so and loses its buttons, and the lineup stops changing.
async function cancelGame(interaction) {
  const thread = interaction.channel;
  const saved = thread?.isThread() ? store.lineup(thread.id) : null;
  if (!saved) return interaction.reply({ content: 'This only works in a lineup post made by /game.', flags: MessageFlags.Ephemeral });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  store.dropLineup(thread.id); // first, so no button press changes it now
  store.addHistory(thread.id, Date.now(), 'Cancelled *(by <@' + interaction.user.id + '>)*.');
  const eventId = /events\/\d+\/(\d+)/.exec(saved.foot)?.[1];
  if (eventId) {
    await thread.guild.scheduledEvents.delete(eventId).catch(error => {
      if (error.code !== 10070) console.error('Could not delete the event for "' + thread.name + '":', error.message); // 10070: already gone
    });
  }
  const starter = await thread.messages.fetch(thread.id);
  await starter.edit({
    content: '❌ **This game is cancelled.**\n\n' + lineupMessage(saved).content,
    components: [new ActionRowBuilder().addComponents(historyButton())], // only the history is left
    allowedMentions: { parse: [] },
  });
  const players = [...saved.spots, ...saved.subs].filter(Boolean);
  await thread.send({
    content: '❌ This game is cancelled.' + (players.length ? ' ' + players.map(id => '<@' + id + '>').join(' ') : ''),
    allowedMentions: { parse: [], users: saved.quiet ? [] : players },
  });
  await interaction.editReply('Cancelled' + (eventId ? ', and its Discord event is deleted.' : '.'));
  if (!titleOf(thread).startsWith('[CANCELLED]')) rename(thread, ('[CANCELLED] ' + titleOf(thread)).slice(0, 100));
}

// A reply only the member sees, whether or not the interaction was deferred first.
const answer = (interaction, options) => (interaction.deferred || interaction.replied
  ? interaction.editReply(options) : interaction.reply({ ...options, flags: MessageFlags.Ephemeral }));

// Redraws a lineup post from the saved lineup as it is when the edit goes, one edit at a time per post, so a quick run
// of changes always ends showing the latest.
const redraws = new Map(); // thread ID -> the redraw under way
function redrawLineup(thread) {
  const next = (redraws.get(thread.id) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const saved = store.lineup(thread.id);
    if (!saved) return; // cancelled or cleared meanwhile: that left the post as it should be
    const starter = await thread.messages.fetch(thread.id);
    await starter.edit({ ...lineupMessage(saved), allowedMentions: { parse: [] } });
  });
  redraws.set(thread.id, next);
  next.finally(() => { if (redraws.get(thread.id) === next) redraws.delete(thread.id); }).catch(() => {});
  return next;
}

async function changeLineup(interaction, change) {
  const thread = interaction.channel;
  const saved = thread?.isThread() ? store.lineup(thread.id) : null;
  if (!saved) return answer(interaction, { content: 'This only works in a lineup post made by /game.' });
  let result;
  try {
    result = change(saved);
  } catch (error) {
    return answer(interaction, { content: error.message, allowedMentions: { parse: [] } });
  }
  const updated = { ...saved, ...result.lineup };
  store.saveLineup(thread.id, updated); // saved before any await, so two quick taps cannot both take the same spot
  store.addHistory(thread.id, Date.now(), result.note + (interaction.isButton() ? ' *(button)*' : ' *(by <@' + interaction.user.id + '> with /lineup)*'));
  // Only the member who pressed the button or ran the command sees what changed; the post itself shows everyone.
  // Answered before the post is redrawn: with several taps at once, the redraws queue and Discord waits only 3 seconds.
  await answer(interaction, { content: result.note, allowedMentions: { parse: [] } }).catch(error => console.error('Could not answer a lineup change:', error.message));
  await redrawLineup(thread);
  // Anyone else the change puts in (added by a leader, or a sub moving up) is told by direct message instead of a
  // ping in the thread. Not on a test post. A member with direct messages turned off is skipped.
  if (updated.quiet) return;
  const content = lineupDirectMessage(result.note, thread.name, thread.url);
  for (const id of result.ping.filter(id => id !== interaction.user.id)) {
    await client.users.send(id, { content }).catch(error => {
      if (error.code !== 50007) console.error('Could not message ' + id + ' about a lineup change:', error.message);
    });
  }
}

// The league a lineup post belongs to, from the forum it is in ({ name, forum, role, availability }), or undefined.
const leagueOf = thread => thread?.guildId && leagueOfForum(configOf(thread.guildId) ?? { leagues: [] }, thread.parentId);

// Why a member cannot be in this post's lineup (they lack the league's role), or null when they can.
async function notOnTeam(thread, userId) {
  const league = leagueOf(thread);
  const roles = league && await lineupRoles(thread.guild, league);
  if (!roles) return null; // no role to check against
  const member = await thread.guild.members.fetch(userId).catch(() => null);
  if (!member) return '<@' + userId + '> is not in the server.';
  return roles.some(role => member.roles.cache.has(role.id)) ? null
    : '<@' + userId + '> does not have the ' + roleNames(roles) + ' role, so cannot be in a ' + league.name + ' lineup.';
}

// The roles that let a member into a league's lineups: the league's own role first, then the server's extra ones (R6).
// null when the league's role cannot be found, so nothing is checked against a wrong setting.
async function lineupRoles(guild, league) {
  const role = await findRole(guild, league?.role).catch(() => null);
  if (!role) return null;
  const extra = [];
  for (const setting of configOf(guild.id)?.lineupRoles ?? []) {
    const found = await findRole(guild, setting).catch(() => null);
    if (found && found.id !== role.id) extra.push(found);
  }
  return [role, ...extra];
}
const roleNames = roles => roles.map(role => '**' + role.name + '**').join(' or ');

// The start of a lineup post's game, in ms, from the time in its message.
const gameStart = saved => Number(/<t:(\d+):F>/.exec(saved?.head ?? '')?.[1]) * 1000;

async function lineupButton(interaction) {
  const id = interaction.user.id;
  if (interaction.customId === 'lineup:history') return lineupHistory(interaction);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // the role check below asks Discord
  if (interaction.customId === 'lineup:take' || interaction.customId === 'lineup:sub') {
    const problem = await notOnTeam(interaction.channel, id);
    if (problem) return answer(interaction, { content: problem.replace('<@' + id + '> does', 'You do').replace('<@' + id + '> is', 'You are') });
  }
  if (interaction.customId === 'lineup:take') return changeLineup(interaction, lineup => addPlayer(lineup, id));
  if (interaction.customId === 'lineup:sub') return changeLineup(interaction, lineup => addSub(lineup, id));
  if (interaction.customId === 'lineup:drop') return changeLineup(interaction, lineup => removePlayer(lineup, id));
}

// The History button: every change to this lineup, only to the leader who pressed it. Works after the game too.
async function lineupHistory(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!await isLeader(interaction)) return reply('Only ' + await leaderNames(interaction.guild) + ' can see the lineup history.');
  return reply(historyText(interaction.channel.name, store.history(interaction.channel.id)));
}

// Posts made before the History button get it on start, once: the next redraw would add it anyway.
async function addHistoryButtons() {
  for (const threadId of store.liveLineups()) {
    const saved = store.lineup(threadId);
    if (!saved) continue;
    try {
      const thread = await client.channels.fetch(threadId);
      const starter = await thread.messages.fetch(thread.id);
      if (starter.components.some(row => row.components?.some(button => button.customId === 'lineup:history'))) continue;
      await starter.edit({ ...lineupMessage(store.lineup(threadId) ?? saved), allowedMentions: { parse: [] } });
    } catch (error) {
      if (!gone.has(error.code)) console.error('Could not add the History button to ' + threadId + ':', error.message);
    }
  }
}

// /lineup add, sub, remove and swap: a leader changing the lineup of the post they run it in.
async function lineup(interaction) {
  const player = name => interaction.options.getUser(name, true);
  const sub = interaction.options.getSubcommand();
  if (sub === 'move') return moveGame(interaction);
  if (sub === 'cancel') return cancelGame(interaction);
  if (sub === 'opponent') return changeOpponent(interaction);
  for (const name of sub === 'swap' ? ['out', 'in'] : ['player']) {
    if (player(name).bot) return interaction.reply({ content: 'Bots cannot be in a lineup.', flags: MessageFlags.Ephemeral });
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }); // the role check below asks Discord
  const joining = { add: 'player', sub: 'player', swap: 'in' }[sub]; // taking someone out never needs the role
  const problem = joining && await notOnTeam(interaction.channel, player(joining).id);
  if (problem) return answer(interaction, { content: problem, allowedMentions: { parse: [] } });
  if (sub === 'add') return changeLineup(interaction, saved => addPlayer(saved, player('player').id));
  if (sub === 'sub') return changeLineup(interaction, saved => addSub(saved, player('player').id));
  if (sub === 'remove') return changeLineup(interaction, saved => removePlayer(saved, player('player').id));
  return changeLineup(interaction, saved => swapPlayers(saved, player('out').id, player('in').id));
}

// Removes everyone but the bot from a lineup post, so finished games drop out of members' thread lists.
// Archived posts are reopened for this and archived again afterwards.
async function clearFollowers(thread) {
  const archived = thread.archived;
  if (archived) await thread.setArchived(false);
  const members = await thread.members.fetch();
  for (const id of members.keys()) {
    if (id !== client.user.id) await thread.members.remove(id);
  }
  if (archived) await thread.setArchived(true);
  return members.size;
}

const gone = new Set([10003, 10008]); // Unknown Channel, Unknown Message: the post was deleted
let sweeping = false;
async function sweep() {
  if (sweeping) return;
  sweeping = true;
  try {
    for (const { threadId, tries } of store.due(Date.now())) {
      try {
        const thread = await client.channels.fetch(threadId);
        if (!thread?.isThread()) throw Object.assign(new Error('not a thread'), { code: 10003 });
        const count = await clearFollowers(thread);
        console.log('Cleared ' + count + ' followers from "' + thread.name + '".');
        store.done(threadId);
        store.dropLineup(threadId); // the game is over: its buttons and /lineup stop working
      } catch (error) {
        if (gone.has(error.code)) {
          store.done(threadId);
          store.dropLineup(threadId);
        } else if (tries >= 4) {
          console.error('Giving up on clearing followers from ' + threadId + ':', error.message);
          store.done(threadId);
        } else {
          console.error('Could not clear followers from ' + threadId + ', trying again in an hour:', error.message);
          store.retry(threadId, Date.now() + hour);
        }
      }
    }
  } finally {
    sweeping = false;
  }
}

// /twitch add, remove and list.
async function twitchSetup(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId;
  const streamers = store.streamers(guildId);
  const postsIn = configOf(guildId)?.twitch?.channel;
  if (sub === 'list') {
    if (!streamers.length) return reply('No Twitch channels yet. Add one with `/twitch add`.');
    const lines = streamers.map(each => '- [' + each.name + '](<https://www.twitch.tv/' + each.login + '>)'
      + (each.synced ? ' · from player info' : '') + (each.messageId ? ' 🔴 live' : ''));
    const where = postsIn ? 'Go-live posts go in <#' + postsIn + '>:' : 'Go-live posts are off until a channel is set with `/setup twitch`:';
    return reply(where + '\n' + lines.join('\n'));
  }
  const login = readLogin(interaction.options.getString('channel', true));
  if (!login) return reply('That is not a Twitch name: use the name from the channel link, like `jflair_wo0`.');
  if (sub === 'remove') {
    const streamer = streamers.find(each => each.login === login);
    if (!streamer) return reply('**' + login + '** is not on the list.');
    if (streamer.messageId && postsIn) await deleteMessage(postsIn, streamer.messageId);
    store.dropStreamer(guildId, streamer.userId);
    return reply('Removed **' + streamer.name + '**' + (streamer.messageId ? ', and took down their live post.' : '.'));
  }
  if (!twitch) return reply('Twitch posts are not available: TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET need setting where the bot runs.');
  if (!postsIn) return reply('Pick the channel for go-live posts first, with `/setup twitch`.');
  if (streamers.length >= 100) return reply('The list is full (100 channels). Remove someone first.');
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const [user] = await twitch.users([login]);
  if (!user) return interaction.editReply('There is no Twitch channel called **' + login + '**.');
  store.addStreamer(guildId, { userId: user.id, login: user.login, name: user.display_name, avatar: user.profile_image_url });
  await checkLive().catch(() => {}); // posts now if they are live
  const problem = liveProblems.get(guildId);
  return interaction.editReply('Added **' + user.display_name + '**. When they go live it is posted in <#' + postsIn + '>.'
    + (problem ? '\n⚠️ But posting is not working yet: ' + problem : ''));
}

// Deletes a message, ignoring one that is already gone.
// Player info: a message listing everyone's Activision ID, platform and Twitch, with a button that opens a form.
// Anyone can fill in their own; /playerinfo is for leaders. The message's place is kept as 'channelId/messageId'.
// The list's messages, in order: the heading and the last one carry the button, so it is above and below the list.
// The server emojis named pc, playstation and xbox, shown in place of the platform names: { PC: GuildEmoji }.
// Looked up each time, so an emoji added or renamed later is picked up without a restart; cached skips the lookup
// and returns the result straight away, from what the bot already knows.
function platformEmojis(guild, cached = false) {
  if (cached) return pickPlatformEmojis(guild.emojis.cache);
  return guild.emojis.fetch().then(pickPlatformEmojis);
}

function pickPlatformEmojis(emojis) {
  const found = {};
  for (const platform of platforms) {
    const emoji = emojis.find(each => each.name.toLowerCase() === platform.toLowerCase());
    if (emoji) found[platform] = emoji;
  }
  return found;
}

async function playerPanel(guild) {
  const emojis = await platformEmojis(guild).catch(() => ({}));
  const icons = Object.fromEntries(Object.entries(emojis).map(([platform, emoji]) => [platform, emoji.toString()]));
  const button = new ButtonBuilder().setCustomId('player:edit').setLabel('Add / update my info').setEmoji('🎮').setStyle(ButtonStyle.Primary);
  const copy = new ButtonBuilder().setCustomId('player:copy').setLabel("Copy someone's info").setEmoji('📋').setStyle(ButtonStyle.Secondary);
  const messages = rosterMessages(store.players(guild.id), icons);
  return messages.map((message, index) => ({
    ...message,
    components: index === 0 || index === messages.length - 1 ? [new ActionRowBuilder().addComponents(button, copy)] : [],
  }));
}

// Where a server's list is: { channelId, messageIds }, or null before /playerinfo post.
function panelPlace(guildId) {
  const [channelId, ids] = store.setting('player_panel:' + guildId)?.split('/') ?? [];
  return ids ? { channelId, messageIds: ids.split(',') } : null;
}

// Redraws the list after a change, adding messages when it outgrows them and removing ones it no longer needs.
// Runs one at a time so quick changes in a row cannot draw an older list last.
function refreshPlayerPanel(guildId) {
  syncTwitch(guildId).catch(error => console.error('Twitch sync failed:', error.message));
  return oneAtATime('player-panel:' + guildId, async () => {
    const place = panelPlace(guildId);
    if (!place) return;
    let channel;
    try {
      channel = await client.channels.fetch(place.channelId);
    } catch (error) {
      if (!gone.has(error.code)) throw error;
      return console.error('The player info channel was deleted. Post the list again with /playerinfo post.');
    }
    const messages = await playerPanel(channel.guild);
    const ids = [];
    for (const [index, message] of messages.entries()) {
      const id = place.messageIds[index];
      if (id) {
        try {
          await channel.messages.edit(id, message);
          ids.push(id);
          continue;
        } catch (error) {
          if (!gone.has(error.code)) throw error; // deleted by hand: post it again below
        }
      }
      ids.push((await channel.send({ ...message, content: message.content || null })).id);
    }
    for (const id of place.messageIds.slice(messages.length)) await deleteMessage(channel.id, id);
    store.saveSetting('player_panel:' + guildId, channel.id + '/' + ids.join(','));
  });
}

// The form, filled in with saved info. forUser is the member a leader is editing (from /playerinfo edit);
// without it, the form is for whoever pressed the button.
function playerForm(saved, emojis = {}, forUser = null) {
  const activision = new TextInputBuilder().setCustomId('activision').setStyle(TextInputStyle.Short)
    .setPlaceholder('Name#1234567').setMinLength(3).setMaxLength(40).setRequired(true);
  const twitch = new TextInputBuilder().setCustomId('twitch').setStyle(TextInputStyle.Short)
    .setPlaceholder('twitch.tv/yourname, or leave blank').setMaxLength(60).setRequired(false);
  if (saved) activision.setValue(saved.activision);
  if (saved?.twitch) twitch.setValue('twitch.tv/' + saved.twitch);
  const platform = new StringSelectMenuBuilder().setCustomId('platform').setPlaceholder('PC, PlayStation or Xbox')
    .setRequired(true).addOptions(platforms.map(each => ({
      label: each, value: each, default: saved?.platform === each,
      ...(emojis[each] ? { emoji: { id: emojis[each].id, name: emojis[each].name } } : {}),
    })));
  const title = forUser ? ('Player info: ' + forUser.displayName).slice(0, 45) : 'Player info';
  return new ModalBuilder().setCustomId(forUser ? 'player:form:' + forUser.id : 'player:form').setTitle(title).addLabelComponents(
    new LabelBuilder().setLabel('Activision ID').setDescription('Your name, #, then the number').setTextInputComponent(activision),
    new LabelBuilder().setLabel('Platform').setStringSelectMenuComponent(platform),
    new LabelBuilder().setLabel('Twitch').setDescription('Only if you stream').setTextInputComponent(twitch),
  );
}

// A lineup's 5-minute check. Anyone who left the server comes out (until the followers are cleared). Before the
// game starts, anyone without the league's role comes out too, and so do players who take the game's hour off their
// availability (or react ❌). here: from members(), for the thread's server. days: availability posts already read.
async function checkLineup(thread, here, days) {
  const threadId = thread.id;
  await takeOut(thread, saved => removeLeavers(saved, here));
  const start = gameStart(store.lineup(threadId));
  const league = leagueOf(thread);
  if (!(start > Date.now()) || !league) return;
  const allowed = await lineupRoles(thread.guild, league);
  const has = (roles, role) => roles.includes(role.id);
  // Never when nobody has the league's role: that is a wrong setting, not a team that has left.
  if (allowed && [...here.values()].some(roles => has(roles, allowed[0]))) {
    const team = new Set([...here].filter(([, roles]) => allowed.some(role => has(roles, role))).map(([id]) => id));
    await takeOut(thread, saved => removeLeavers(saved, team, 'no longer has the ' + roleNames(allowed) + ' role'));
  }

  const channelId = league.availability;
  if (!channelId) return;
  const evening = gameEvening(...Object.values(zonedParts(new Date(start), zoneOf(thread.guild))));
  const slot = slotIndex(evening.minutes);
  if (slot === null) return;
  const key = channelId + ' ' + evening.date.toISOString();
  if (!days.has(key)) days.set(key, readDay(thread.guild, channelId, evening.date).catch(() => ({ problem: 'unreadable' })));
  const found = await days.get(key);
  if (found.problem) return; // nothing to compare with: never take that as nobody being available
  const out = await found.who(6);
  const available = new Set([...await found.who(slot)].filter(id => !out.has(id)));
  const saved = store.lineup(threadId);
  const { watch, gone: notAvailable } = watchAvailability(saved, saved.watch, available);
  if (JSON.stringify(watch) === JSON.stringify(saved.watch)) return;
  store.saveLineup(threadId, { ...store.lineup(threadId), watch });
  if (!notAvailable.length) return;
  const hourLabel = timeLabel(Math.floor(evening.minutes / 60) * 60);
  // Everyone gone at once looks like the hour's reactions were cleared or misread: say so, but take nobody out.
  const members = [...saved.spots, ...saved.subs].filter(Boolean);
  if (notAvailable.length >= 3 && !members.some(id => available.has(id))) {
    await thread.send({
      content: '⚠️ ' + notAvailable.map(id => '<@' + id + '>').join(' ') + ' are no longer marked available for ' + hourLabel
        + ' on [the availability post](<' + found.day.url + '>). Nobody in the lineup is, so the bot left it as it is.',
      allowedMentions: { parse: [] },
    });
    console.log('Lineup ' + thread.name + ': ' + notAvailable.length + ' no longer available, all at once, so nobody was taken out.');
    return;
  }
  // They come out the same way as /lineup remove: a starter's spot goes to the first sub.
  await takeOut(thread, current => removeLeavers(current,
    new Set([...current.spots, ...current.subs].filter(id => id !== null && !notAvailable.includes(id))),
    'is no longer marked available for ' + hourLabel + ' on [the availability post](<' + found.day.url + '>)'));
}

// Applies a change that takes players out (removeLeavers), redraws the post and says so in it.
async function takeOut(thread, change) {
  const saved = store.lineup(thread.id);
  const result = saved && change(saved);
  if (!result) return;
  const updated = { ...saved, ...result.lineup };
  store.saveLineup(thread.id, updated);
  store.addHistory(thread.id, Date.now(), result.note + ' *(automatic)*');
  await redrawLineup(thread);
  await thread.send({ content: result.note, allowedMentions: { parse: [], users: updated.quiet ? [] : result.ping } });
  console.log('Lineup ' + thread.name + ': ' + result.note.replace(/<@\d+>/g, 'someone'));
  // A sub moved up is told by direct message too, as with a change by a button or /lineup. Not on a test post.
  if (updated.quiet) return;
  const content = lineupDirectMessage(result.note, thread.name, thread.url);
  for (const id of result.ping) {
    await client.users.send(id, { content }).catch(error => {
      if (error.code !== 50007) console.error('Could not message ' + id + ' about a lineup change:', error.message);
    });
  }
}

// Reposts each lineup in its thread an hour before the game and again 10 minutes before (the check runs every 20
// seconds), so it does not have to be found above the chat. Pings the players and subs and messages each of them
// directly, except on a test post. A member with direct messages turned off is skipped.
const reminderFailed = new Map(); // thread ID -> when its reminder last failed: tried again 5 minutes later, not every run
async function remindLineups() {
  for (const threadId of store.liveLineups()) {
    const saved = store.lineup(threadId);
    const start = gameStart(saved);
    const due = dueReminder(saved, start, Date.now());
    if (!due || Date.now() - (reminderFailed.get(threadId) ?? 0) < 5 * 60000) continue;
    try {
      const thread = await client.channels.fetch(threadId);
      const players = [...saved.spots, ...saved.subs].filter(Boolean);
      const unix = Math.floor(start / 1000);
      await thread.send({
        content: '⏰ **Game starts <t:' + unix + ':R>** (<t:' + unix + ':t>). The lineup:\n\n' + renderLineup(saved),
        allowedMentions: { parse: [], users: saved.quiet ? [] : players },
      });
      // Saved before the messages go, so a restart part way through doesn't send the post twice. Cancelled meanwhile:
      // nothing to save, and no messages.
      const current = store.lineup(threadId);
      if (!current) continue;
      store.saveLineup(threadId, { ...current, ...(due === 'hour' ? { remindedHour: start } : { reminded: start }) });
      let closed = 0;
      if (!saved.quiet) {
        for (const id of players) {
          const spot = saved.spots.indexOf(id);
          await client.users.send(id, { content: reminderDirectMessage(thread.name, thread.url, unix, spot >= 0 ? spot + 1 : null) }).catch(error => {
            if (error.code !== 50007) console.error('Could not message ' + id + ' about ' + thread.name + ':', error.message);
            closed++;
          });
        }
      }
      console.log('Lineup ' + thread.name + ': reposted ' + (due === 'hour' ? 'an hour' : 'just') + ' before the game'
        + (saved.quiet ? '.' : ', messaged ' + (players.length - closed) + ' of ' + players.length + ' players directly.'));
    } catch (error) {
      if (gone.has(error.code)) continue; // the post was deleted: the follower check drops it
      reminderFailed.set(threadId, Date.now());
      console.error('Could not repost lineup ' + threadId + ':', error.message);
    }
  }
}

// Everyone in a server: a Map of member ID to their role IDs.
async function members(guildId, pick = member => member.roles) {
  const here = new Map();
  let after = '0';
  for (;;) {
    const page = await client.rest.get(Routes.guildMembers(guildId), { query: new URLSearchParams({ limit: '1000', after }) });
    for (const member of page) here.set(member.user.id, pick(member));
    if (page.length < 1000) break;
    after = page.at(-1).user.id;
  }
  if (!here.size) throw new Error('Discord listed no members.'); // never treat everyone as gone on a bad answer
  return here;
}

// Takes people who have left each server off its player info list, and checks the lineups of games still to come.
// Run with the other checks every 5 minutes.
async function dropLeavers() {
  const byGuild = new Map(); // server ID -> its lineup posts of games still to come
  for (const threadId of store.liveLineups()) {
    const thread = await client.channels.fetch(threadId).catch(error => {
      if (!gone.has(error.code)) console.error('Lineup check for ' + threadId + ' failed:', error.message);
      return null; // a deleted post is dropped by the follower check
    });
    if (thread?.guildId) byGuild.set(thread.guildId, [...(byGuild.get(thread.guildId) ?? []), thread]);
  }
  for (const { guildId } of store.configs()) if (!byGuild.has(guildId) && store.players(guildId).length) byGuild.set(guildId, []);
  for (const [guildId, threads] of byGuild) {
    if (!client.guilds.cache.has(guildId)) continue;
    await dropServerLeavers(guildId, threads).catch(error => console.error('Leaver check for server ' + guildId + ' failed:', error.message));
  }
}

async function dropServerLeavers(guildId, threads) {
  const here = await members(guildId);
  const days = new Map(); // availability posts read in this check, so each is read once
  for (const thread of threads) {
    await checkLineup(thread, here, days).catch(error => {
      if (!gone.has(error.code)) console.error('Lineup check for ' + thread.id + ' failed:', error.message);
    });
  }
  const leavers = departed(store.players(guildId), here);
  for (const each of leavers) {
    store.dropPlayer(guildId, each.userId);
    console.log('Player info: took ' + each.activision + ' off the list (left the server).');
  }
  if (leavers.length) await refreshPlayerPanel(guildId);
}

// The copy button: pick lists of everyone on the list. Picking someone sends their info to copy (copyPlayer).
async function copyPicker(interaction) {
  const entries = store.players(interaction.guildId);
  if (!entries.length) return interaction.reply({ content: 'Nobody is on the list yet.', flags: MessageFlags.Ephemeral });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  // Players are listed by their name in the server: the bot keeps no member list, so it asks Discord.
  const named = await members(interaction.guildId, member => member.nick ?? member.user.global_name ?? member.user.username)
    .catch(error => { console.error('Could not look up names for the copy list:', error.message); return new Map(); });
  const menus = pickerMenus(entries, Object.fromEntries(named));
  if (!menus) return interaction.editReply('The list is too long to pick from. Long-press the person instead, then Apps → **Player info**.');
  await interaction.editReply({
    content: 'Whose info do you want to copy?',
    components: menus.map((options, index) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId('player:pick:' + index)
      .setPlaceholder(menus.length > 1 ? 'Pick a player (' + (index + 1) + ' of ' + menus.length + ')' : 'Pick a player')
      .addOptions(options))),
  });
}

// One player's block from the list, only to whoever asked, as a message of its own: on a phone, long-press it and
// Copy Text copies just that player, ready to paste in #roster. Nothing else is in it, so nothing extra is copied.
async function copyPlayer(interaction, userId) {
  const entry = store.player(interaction.guildId, userId);
  const quiet = { allowedMentions: { parse: [] }, flags: MessageFlags.Ephemeral | MessageFlags.SuppressEmbeds };
  if (!entry) return interaction.reply({ content: '<@' + userId + "> hasn't added their info yet.", ...quiet });
  const icons = Object.fromEntries(Object.entries(platformEmojis(interaction.guild, true)).map(([platform, emoji]) => [platform, emoji.toString()]));
  await interaction.reply({ content: playerBlock(entry, icons), ...quiet });
}

async function playerFormSent(interaction) {
  const { info, error } = readForm({
    activision: interaction.fields.getTextInputValue('activision'),
    twitch: interaction.fields.getTextInputValue('twitch') ?? '',
    platform: interaction.fields.getStringSelectValues('platform')[0] ?? '',
  });
  const forId = interaction.customId.split(':')[2]; // set when a leader is editing someone else
  if (forId && !await isLeader(interaction)) {
    return interaction.reply({ content: 'Only ' + await leaderNames(interaction.guild) + " can change someone else's info.", flags: MessageFlags.Ephemeral });
  }
  const again = forId ? ' Run /playerinfo edit again to fix it.' : ' Press the button to try again.';
  if (error) return interaction.reply({ content: error + again, flags: MessageFlags.Ephemeral });
  store.savePlayer(interaction.guildId, forId ?? interaction.user.id, info);
  await interaction.reply({
    content: (forId ? 'Saved for <@' + forId + '>: `' : 'Saved: `') + info.activision + '` on ' + info.platform + (info.twitch ? ', streaming at twitch.tv/' + info.twitch : '') + '.',
    flags: MessageFlags.Ephemeral,
  });
  await refreshPlayerPanel(interaction.guildId);
}

async function playerInfo(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (interaction.options.getSubcommand() === 'edit') {
    const member = interaction.options.getMember('player');
    if (!member) return reply('That person is not in the server.');
    return interaction.showModal(playerForm(store.player(interaction.guildId, member.id), platformEmojis(interaction.guild, true), member));
  }
  if (interaction.options.getSubcommand() === 'remove') {
    const user = interaction.options.getUser('player');
    if (!store.dropPlayer(interaction.guildId, user.id)) return reply('<@' + user.id + '> is not on the list.');
    await refreshPlayerPanel(interaction.guildId);
    return reply('Took <@' + user.id + '> off the list.');
  }
  const channel = interaction.channel;
  const missing = channel.permissionsFor(interaction.guild.members.me)
    ?.missing([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]) ?? [];
  if (missing.length) return reply('I need ' + permissionList(missing, channel) + ' in this channel.');
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const old = panelPlace(interaction.guildId);
  await oneAtATime('player-panel:' + interaction.guildId, async () => {
    const ids = [];
    for (const message of await playerPanel(interaction.guild)) ids.push((await channel.send({ ...message, content: message.content || null })).id);
    store.saveSetting('player_panel:' + interaction.guildId, channel.id + '/' + ids.join(','));
    for (const id of old?.messageIds ?? []) await deleteMessage(old.channelId, id).catch(() => {});
  });
  return interaction.editReply('Posted the player info list' + (old ? ' and removed the old one.' : '.'));
}

// Keeps the go-live list in step with player info: each Twitch channel a player gives is added, and one that came
// from player info goes when no player gives it any more (with its live post). Channels added with /twitch stay.
// Runs with the 5-minute checks and after each player info change.
const unknownLogins = new Set(); // logins Twitch has no channel for, so they are looked up once, not every check
function syncTwitch(guildId) {
  return oneAtATime('twitch-sync:' + guildId, async () => {
    const postsIn = configOf(guildId)?.twitch?.channel;
    if (!twitch || !postsIn) return;
    const logins = store.players(guildId).map(each => each.twitch).filter(Boolean);
    const { add, drop } = planSync(store.streamers(guildId), logins);
    for (const streamer of drop) {
      if (streamer.messageId) await deleteMessage(postsIn, streamer.messageId);
      store.dropStreamer(guildId, streamer.userId);
      console.log('Twitch: removed ' + streamer.name + ' (no longer in player info).');
    }
    const lookup = add.filter(login => !unknownLogins.has(login)).slice(0, 100 - store.streamers(guildId).length);
    if (!lookup.length) return;
    const found = await twitch.users(lookup);
    for (const user of found) {
      store.syncStreamer(guildId, { userId: user.id, login: user.login, name: user.display_name, avatar: user.profile_image_url });
      console.log('Twitch: added ' + user.display_name + ' from player info.');
    }
    for (const login of lookup) if (!found.some(user => user.login === login)) unknownLogins.add(login);
  });
}

async function deleteMessage(channelId, messageId) {
  try {
    const channel = await client.channels.fetch(channelId);
    await channel.messages.delete(messageId);
  } catch (error) {
    if (!gone.has(error.code)) throw error;
  }
}

// Posts in each server's go-live channel when a streamer on its list goes live, redraws the post when the title or
// game changes (and every 10 minutes, for a fresh preview), and deletes it a few minutes after the stream ends.
// Twitch is asked once for everyone any server follows. Run every minute.
let checkingLive = null;
const liveFailures = new Set(); // 'server streamer' posts that keep failing, so each is logged once, not every minute
const liveProblems = new Map(); // server ID -> why its go-live posts cannot be made (missing permissions), for /twitch add
function checkLive() {
  checkingLive ??= updateLive().finally(() => { checkingLive = null; });
  return checkingLive;
}
async function updateLive() {
  if (!twitch) return;
  const ids = [...new Set([...store.allStreamers(), ...scoreboardStreamers().map(({ streamer }) => streamer.userId)])];
  if (!ids.length) return;
  const streams = [];
  let streamsError = null;
  try {
    for (let at = 0; at < ids.length; at += 100) streams.push(...await twitch.streams(ids.slice(at, at + 100)));
  } catch (error) {
    streamsError = error;
  }
  const now = Date.now();
  // Scans under way keep going while Twitch's live list can't be read; only what depends on it waits.
  if (!streamsError) await watchGameStreams(streams, now).catch(error => console.error('Scoreboard stream check failed:', error));
  await runScans(now).catch(error => console.error('Scoreboard scans failed:', error));
  if (streamsError) throw streamsError;
  for (const { guildId, config } of store.configs()) {
    if (!config.twitch?.channel || !client.guilds.cache.has(guildId)) continue;
    await updateServerLive(guildId, config.twitch, streams, now).then(() => liveProblems.delete(guildId), error => {
      if (liveProblems.get(guildId) !== error.message) console.error('Twitch posts for server ' + guildId + ' failed:', error.message);
      liveProblems.set(guildId, error.message);
    });
  }
}

async function updateServerLive(guildId, { channel: channelId, role: roleSetting }, streams, now) {
  const streamers = store.streamers(guildId);
  const actions = planLive(streamers, streams.filter(stream => streamers.some(each => each.userId === stream.user_id)), now);
  if (!actions.length) return;
  const channel = await client.channels.fetch(channelId);
  const me = await channel.guild.members.fetchMe();
  const can = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  if (!channel.permissionsFor(me).has(can)) {
    throw new Error('The bot needs View Channel, Send Messages and Embed Links in <#' + channelId + '>.');
  }
  for (const { type, streamer, stream } of actions) {
    const keep = { messageId: streamer.messageId, streamId: streamer.streamId, shown: streamer.shown };
    const failure = guildId + ' ' + streamer.userId;
    try {
      if (type === 'post') {
        if (streamer.messageId) await deleteMessage(channel.id, streamer.messageId); // from an earlier stream
        const role = await findRole(channel.guild, roleSetting).catch(() => null);
        const message = liveMessage(streamer, stream);
        const sent = await channel.send({
          ...message,
          content: (role ? '<@&' + role.id + '> ' : '') + message.content,
          allowedMentions: { roles: role ? [role.id] : [] },
        });
        store.setLive(guildId, streamer.userId, { messageId: sent.id, streamId: stream.id, shown: shownKey(stream, now) });
        console.log(streamer.name + ' went live: posted in ' + channel.guild.name + '.');
      } else if (type === 'edit') {
        const { content, ...rest } = liveMessage(streamer, stream);
        try {
          await channel.messages.edit(streamer.messageId, rest); // the content, with any role ping, stays as sent
          store.setLive(guildId, streamer.userId, { ...keep, shown: shownKey(stream, now) });
        } catch (error) {
          if (!gone.has(error.code)) throw error;
          store.setLive(guildId, streamer.userId, { ...keep, messageId: null }); // deleted by hand: leave it gone
        }
      } else if (type === 'missing') {
        store.setLive(guildId, streamer.userId, { ...keep, offlineSince: now });
      } else if (type === 'back') {
        store.setLive(guildId, streamer.userId, keep);
      } else if (type === 'end') {
        await deleteMessage(channel.id, streamer.messageId);
        store.setLive(guildId, streamer.userId, { streamId: streamer.streamId });
        console.log(streamer.name + ' went offline: post removed in ' + channel.guild.name + '.');
      }
      liveFailures.delete(failure);
    } catch (error) {
      if (!liveFailures.has(failure)) console.error('Twitch post for ' + streamer.name + ' (' + type + ') failed:', error.message);
      liveFailures.add(failure); // tried again next minute
    }
  }
}

// Scoreboard scans. Each minute, with the go-live check: a stream of a server's scoreboard channel is matched to a
// lineup game by its title; once it has been offline for 10 minutes and Twitch's VOD of it has stopped growing, the
// GPU worker scans it, and the bot posts the final scoreboards in the game's lineup post and the results channel.
// A scan's progress is one message, edited as it goes. Everything is in the store, so a restart picks up where it was.
const scanShown = new Map(); // scan ID -> the progress text last shown, so an unchanged one is not edited again
const scanFailing = new Set(); // scan IDs whose step keeps failing, logged once

const scoreboardStreamers = () => store.configs()
  .filter(({ guildId }) => scansAllowed(guildId) && client.guilds.cache.has(guildId))
  .flatMap(({ guildId, config }) => streamersOf(config.scoreboards).map(streamer => ({ guildId, streamer })));

const scanTitle = scan => scan.links[0]?.title ?? null;

// A server's lineup games starting from `before` to `after` ms around at: [{ threadId, title, start }]. player: a
// Twitch login; when a player has it in player info, only games with them in the lineup.
async function lineupGames(guildId, at, { before = 6 * hour, after = 3 * hour, player = null } = {}) {
  const linked = player ? store.players(guildId).filter(each => each.twitch?.toLowerCase() === player.toLowerCase()).map(each => each.userId) : [];
  const games = [];
  for (const threadId of store.lineupThreads()) {
    const saved = store.lineup(threadId);
    const start = gameStart(saved);
    if (!(start >= at - before && start <= at + after)) continue;
    if (linked.length && ![...saved.spots, ...saved.subs].some(id => linked.includes(id))) continue;
    const thread = await client.channels.fetch(threadId).catch(() => null);
    if (thread?.guildId === guildId) games.push({ threadId, title: thread.name, start });
  }
  return games;
}

async function watchGameStreams(streams, now) {
  for (const { guildId, streamer } of scoreboardStreamers()) {
    const stream = streams.find(each => each.user_id === streamer.userId);
    // A stream of theirs that is not the one live now has ended, or is between a drop and a reconnect.
    for (const scan of store.activeScans()) {
      if (scan.guildId !== guildId || scan.userId !== streamer.userId || scan.state !== 'live' || scan.streamId === stream?.id) continue;
      if (!scan.offlineSince) store.updateScan(scan.id, { offlineSince: now });
      else if (now - scan.offlineSince >= offlineGrace) await streamEnded(scan, streamer);
    }
    if (!stream) continue;
    let scan = store.scanByStream(stream.id);
    if (!scan) {
      scan = store.scan(store.addScan({ guildId, streamId: stream.id, userId: streamer.userId, startedAt: Date.parse(stream.started_at), state: 'live' }));
    }
    if (scan.state !== 'live') continue;
    if (scan.offlineSince) store.updateScan(scan.id, { offlineSince: null });
    const game = matchByTitle(stream.title, await lineupGames(guildId, now), now);
    if (game && !scan.links.some(link => link.threadId === game.threadId)) {
      store.updateScan(scan.id, { links: [...scan.links, { ...game, seenAt: now }], matchedBy: scan.matchedBy ?? 'title' });
      console.log('Scoreboards: stream ' + stream.id + ' is for "' + game.title + '".');
    }
  }
}

// A stream is over: without a game from its title, the one game played while it was on, if there is just one.
async function streamEnded(scan, streamer) {
  let { links, matchedBy } = scan;
  if (!links.length) {
    const ended = scan.offlineSince;
    const games = await lineupGames(scan.guildId, ended, { before: ended - scan.startedAt + hour, after: 0, player: streamer.login });
    const game = matchByTime({ startedAt: scan.startedAt, endedAt: ended }, games);
    if (game) {
      links = [{ ...game, seenAt: scan.startedAt }];
      matchedBy = 'time';
    }
  }
  if (!links.length) {
    store.updateScan(scan.id, { state: 'ignored' });
    return;
  }
  store.updateScan(scan.id, { state: 'waiting', links, matchedBy, nextAt: 0 });
  console.log('Scoreboards: stream ' + scan.streamId + ' ended; waiting for its VOD.');
}

async function runScans(now) {
  if (!scanner) return;
  for (const scan of store.activeScans()) {
    if (scan.state === 'posting') { // the bot stopped while posting: what was posted stays, and nothing is posted twice
      store.updateScan(scan.id, { state: 'failed', error: 'the bot restarted while posting the results' });
      await showProgress(store.scan(scan.id)).catch(() => {});
      continue;
    }
    if (scan.nextAt > now || !['waiting', 'standby', 'queued', 'running'].includes(scan.state)) continue;
    if (!scansAllowed(scan.guildId) || !client.guilds.cache.has(scan.guildId)) continue;
    await scanStep(scan, now).then(() => scanFailing.delete(scan.id), async error => {
      if (!scanFailing.has(scan.id)) console.error('Scoreboard scan #' + scan.id + ' (' + scan.state + ') failed:', error.message);
      scanFailing.add(scan.id);
      if (scan.state === 'waiting') return store.updateScan(scan.id, { nextAt: now + vodPoll }); // Twitch: just look again
      const tries = scan.tries + 1;
      if (tries >= maxTries) {
        if (scan.jobId) await scanner.remove(scan.jobId).catch(() => {});
        store.updateScan(scan.id, { state: 'failed', tries, error: error.message, jobId: null });
      } else {
        store.updateScan(scan.id, { tries, error: error.message, nextAt: now + retryDelay(tries) });
      }
      await showProgress(store.scan(scan.id)).catch(() => {});
    });
  }
}

// A scan whose VOD is ready, before it is sent: drops games another stream's VOD has posted already, and waits as a
// backup while another scan of the same game is under way. Returns false when it isn't to be sent now.
function goAhead(scan, now) {
  const others = store.activeScans().concat(store.recentScans(scan.guildId, 50)).filter(other => other.guildId === scan.guildId);
  const { links, wait } = backupPlan(scan, others);
  if (!links.length) {
    store.updateScan(scan.id, { state: 'ignored', error: "another stream's VOD already has this game's results" });
    console.log('Scoreboards: scan #' + scan.id + ' not needed: its game was posted from another VOD.');
    return false;
  }
  if (links.length !== scan.links.length) store.updateScan(scan.id, { links });
  if (wait) {
    if (scan.state !== 'standby') console.log('Scoreboards: scan #' + scan.id + ' waits as a backup: another VOD of its game is being scanned.');
    store.updateScan(scan.id, { state: 'standby', nextAt: now + vodPoll });
    return false;
  }
  return true;
}

async function scanStep(scan, now) {
  if (scan.state === 'standby') {
    if (!goAhead(scan, now)) return;
    store.updateScan(scan.id, { state: 'queued', nextAt: 0 });
    scan = store.scan(scan.id);
  }
  if (scan.state === 'waiting') {
    if (reconnected(scan, store.activeScans().filter(other => other.guildId === scan.guildId))) {
      return store.updateScan(scan.id, { nextAt: now + vodPoll });
    }
    const video = (await twitch.archives(scan.userId)).find(each => each.stream_id === scan.streamId);
    if (!video) {
      if (now - scan.offlineSince < vodWait) return store.updateScan(scan.id, { nextAt: now + vodPoll });
      store.updateScan(scan.id, { state: 'novod', error: 'Twitch has no VOD of the stream' });
      return tellGames(scan, '⚠️ No scoreboards: Twitch never posted a VOD of the stream for this game. Is **Store past broadcasts** on? '
        + 'A leader can scan a VOD by hand with `/scoreboards scan`.');
    }
    const seconds = durationSeconds(video.duration);
    if (seconds !== scan.duration) return store.updateScan(scan.id, { duration: seconds, nextAt: now + vodPoll }); // still growing
    const other = store.scanByVideo(video.id);
    if (other) return store.updateScan(scan.id, { state: 'ignored', error: 'VOD already scanned as #' + other.id });
    store.updateScan(scan.id, { videoId: video.id });
    if (!goAhead(store.scan(scan.id), now)) return;
    store.updateScan(scan.id, { state: 'queued', nextAt: 0 });
    scan = store.scan(scan.id);
  }
  if (scan.state === 'queued') {
    const jobId = await scanner.submit(scan.videoId, videoUrl(scan.videoId));
    store.updateScan(scan.id, { jobId, state: 'running', nextAt: now + 60000 });
    console.log('Scoreboards: scan #' + scan.id + ' sent to the worker (VOD ' + scan.videoId + ').');
    return progressNote(store.scan(scan.id));
  }
  const job = await scanner.job(scan.jobId);
  if (!job) { // the worker lost it: send again, counted as a try so it can't go round forever
    store.updateScan(scan.id, { state: 'queued', jobId: null });
    throw new Error('the scanner lost the job');
  }
  if (job.state === 'failed') {
    await scanner.remove(scan.jobId).catch(() => {});
    store.updateScan(scan.id, { state: 'queued', jobId: null });
    throw new Error(job.error || 'the scan failed');
  }
  if (job.state !== 'done') {
    store.updateScan(scan.id, { nextAt: now + 60000 });
    return progressNote(scan, job);
  }
  // From the first message on, a failure is not tried again: that would post the results a second time.
  await checkResultsChannels(scan);
  store.updateScan(scan.id, { state: 'posting' });
  try {
    await postResults(scan, job);
  } catch (error) {
    store.updateScan(scan.id, { state: 'failed', error: 'the results were only partly posted (' + error.message + ')' });
    await showProgress(store.scan(scan.id)).catch(() => {});
    throw error;
  }
  // The games that got results, so a backup VOD of them isn't scanned too. No scoreboards found: a backup goes ahead.
  const postedTo = new Set((job.games?.length ? assignGames(job.games, scan.links, scan.startedAt ?? 0) : []).map(group => group.link.threadId));
  store.updateScan(scan.id, { state: 'done', error: null, jobId: null,
    links: scan.links.map(link => (postedTo.has(link.threadId) ? { ...link, posted: true } : link)) });
  console.log('Scoreboards: scan #' + scan.id + ' done, ' + (job.games?.length ?? 0) + ' games.');
  await progressNote(store.scan(scan.id));
  await scanner.remove(scan.jobId).catch(error => console.error('Could not clear scoreboard job ' + scan.jobId + ':', error.message));
}

// showProgress for a scan under way: a progress message that can't be shown (a Discord hiccup, a missing permission)
// never counts against the scan itself. Logged once per scan until it works again.
const progressFailing = new Set();
const progressNote = (scan, job = null) => showProgress(scan, job).then(() => progressFailing.delete(scan.id), error => {
  if (!progressFailing.has(scan.id)) console.error('Could not show scoreboard scan #' + scan.id + "'s progress:", error.message);
  progressFailing.add(scan.id);
});

// The scan's one progress message: in its game's lineup post, or for a VOD given alone, the results channel.
async function showProgress(scan, job = null) {
  const content = progressText({ ...scan, title: scanTitle(scan) }, job);
  if (scanShown.get(scan.id) === content) return;
  let channelId = scan.channelId ?? scan.links[0]?.threadId;
  if (!channelId) {
    const place = await resultsPlace(scan.guildId, null);
    if (!place) return;
    channelId = place.id;
  }
  const channel = await client.channels.fetch(channelId);
  if (scan.messageId && scan.channelId === channelId) {
    try {
      await channel.messages.edit(scan.messageId, { content });
      scanShown.set(scan.id, content);
      return;
    } catch (error) {
      if (!gone.has(error.code)) throw error; // deleted by hand: post a new one
    }
  }
  const sent = await channel.send({ content, allowedMentions: { parse: [] } });
  store.updateScan(scan.id, { channelId, messageId: sent.id });
  scanShown.set(scan.id, content);
}

async function tellGames(scan, content) {
  for (const { threadId } of scan.links) {
    const thread = await client.channels.fetch(threadId).catch(() => null);
    await thread?.send({ content, allowedMentions: { parse: [] } }).catch(error => console.error('Could not post in a lineup post:', error.message));
  }
}

// Where a game's results go besides its lineup post: its league's results channel, or the server's. null if none.
async function resultsChannelId(guildId, link) {
  const config = configOf(guildId);
  if (!config?.scoreboards) return null;
  if (link) {
    const thread = await client.channels.fetch(link.threadId).catch(() => null);
    const league = thread ? leagueOfForum(config, thread.parentId) : null;
    if (league && config.scoreboards.leagues?.[league.name]) return config.scoreboards.leagues[league.name];
  }
  return config.scoreboards.channel ?? null;
}

// The channel to post a game's results in: a text channel as it is, or in a forum, the post for that opposing team
// (named like the team, whatever its case or spacing), made if there is none yet. A VOD scanned without a game goes
// in a post called Scoreboards. link: the game, or null.
async function resultsPlace(guildId, link) {
  const channelId = await resultsChannelId(guildId, link);
  if (!channelId) return null;
  const channel = await client.channels.fetch(channelId);
  if (channel.type !== ChannelType.GuildForum) return channel;
  const name = (link && threadOpponent(link.title)) || 'Scoreboards';
  const same = thread => normal(thread.name) === normal(name);
  const active = await channel.threads.fetchActive();
  let post = active.threads.find(same);
  if (!post) {
    const archived = await channel.threads.fetchArchived({ limit: 100 });
    post = archived.threads.find(same);
    if (post?.archived) await post.setArchived(false);
  }
  if (!post) {
    post = await channel.threads.create({ name: name.slice(0, 100), message: { content: 'Results vs **' + name + '**', allowedMentions: { parse: [] } } });
    console.log('Scoreboards: made the results post "' + name + '".');
  }
  return post;
}

// Before posting anything: every place the results go must take messages with files, so a missing permission stops
// the scan (to be tried again) before half the results are up.
async function checkResultsChannels(scan) {
  const ids = new Set(scan.links.map(link => link.threadId));
  for (const link of scan.links.length ? scan.links : [null]) ids.add(await resultsChannelId(scan.guildId, link));
  ids.delete(null);
  for (const channelId of ids) {
    const channel = await client.channels.fetch(channelId);
    const me = await channel.guild.members.fetchMe();
    const needs = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.AttachFiles, ...(channel.isThread()
      ? [PermissionFlagsBits.SendMessagesInThreads]
      : channel.type === ChannelType.GuildForum
        ? [PermissionFlagsBits.SendMessages, PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ReadMessageHistory]
        : [PermissionFlagsBits.SendMessages])];
    const missing = channel.permissionsFor(me)?.missing(needs) ?? ['ViewChannel'];
    if (missing.length) throw new Error('the bot needs ' + missing.join(', ') + ' in <#' + channelId + '>');
  }
}

// The results: a first message, then one message a game with its screenshot as the worker saved it, untouched.
// In each game's lineup post and in the results channel (in a forum, the opposing team's post).
async function postResults(scan, job) {
  const found = [...(job.games ?? [])].sort((a, b) => a.offset - b.offset);
  const files = new Map();
  for (const game of found) if (game.file) files.set(game.file, await scanner.file(scan.jobId, game.file));
  const groups = scan.links.length
    ? (found.length ? assignGames(found, scan.links, scan.startedAt ?? 0) : [{ link: scan.links[0], games: [] }])
    : [{ link: null, games: found }];
  const players = store.players(scan.guildId);
  for (const { link, games } of groups) {
    const points = link ? await leaguePoints(scan.guildId, link.threadId) : null;
    const found = points ? findBonuses(games, points) : { maps: games.map(() => []), series: [] };
    const all = [...found.series, ...found.maps.flat()];
    const line = bonus => bonusLine(bonus, bonus.player && whoIs(bonus.player, players) ? '<@' + whoIs(bonus.player, players) + '>' : null);
    const claims = points ? claimable(points) : [];
    const places = [];
    if (link) places.push(await client.channels.fetch(link.threadId));
    const results = await resultsPlace(scan.guildId, link);
    if (results && !places.some(place => place.id === results.id)) places.push(results);
    for (const channel of places) {
      const limit = uploadLimit(channel.guild.premiumTier);
      let head = resultsHead({ title: link?.title ?? null, videoId: scan.videoId, games, matchedBy: scan.matchedBy });
      if (points) {
        head += '\n**Bonuses:** ' + (all.length ? '+' + total(all) + ' pts' : 'none found on the scoreboards')
          + (found.series.length ? '\n' + found.series.map(line).join('\n') : '')
          + (claims.length ? '\n*Got one the scoreboard can\'t show (' + claims.map(each => each.name).join(', ') + ')? Claim it below.*' : '');
      }
      // The Claim bonus button only in the lineup post, so claims and their approvals are in one place.
      const claimRow = claims.length && link && channel.id === link.threadId
        ? [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('bonus:claim:' + scan.id).setLabel('Claim bonus')
          .setEmoji('🎖️').setStyle(ButtonStyle.Secondary))] : [];
      await channel.send({ content: head.slice(0, 2000), components: claimRow, allowedMentions: { parse: [] } });
      for (const [index, game] of games.entries()) {
        const file = game.file ? files.get(game.file) : null;
        const fits = file && file.length <= limit;
        const note = file && !fits ? '\n*(The screenshot is ' + (file.length / 1048576).toFixed(1) + ' MB, more than this server takes in one message.)*'
          : game.file && !file ? '\n*(The screenshot could not be fetched from the scanner.)*' : '';
        await channel.send({
          content: (gameText(game, index + 1, scan.videoId) + note
            + (found.maps[index].length ? '\n' + found.maps[index].map(line).join('\n') : '')).slice(0, 2000),
          files: fits ? [new AttachmentBuilder(file, { name: 'game-' + (index + 1) + '.png' })] : [],
          allowedMentions: { parse: [] },
        });
      }
    }
  }
}

// A game's league bonus points, from its lineup post's forum: { [bonus]: points }, or null.
async function leaguePoints(guildId, threadId) {
  const config = configOf(guildId);
  const thread = await client.channels.fetch(threadId).catch(() => null);
  const league = thread ? leagueOfForum(config, thread.parentId) : null;
  return league ? config.scoreboards?.bonuses?.[league.name] ?? null : null;
}

// The Claim bonus button on a results post: which bonus, then a form for the game and the moment.
async function bonusClaim(interaction, scanId) {
  const scan = store.scan(scanId);
  const points = scan?.guildId === interaction.guildId ? await leaguePoints(scan.guildId, interaction.channelId) : null;
  const claims = points ? claimable(points) : [];
  if (!claims.length) return interaction.reply({ content: 'There are no bonuses to claim for this game.', flags: MessageFlags.Ephemeral });
  const menu = new StringSelectMenuBuilder().setCustomId('bonus:pick:' + scanId).setPlaceholder('Which bonus?')
    .addOptions(claims.map(each => ({ label: each.name + ' (+' + each.points + ')', value: each.key, description: bonusKinds[each.key].about.slice(0, 100) })));
  return interaction.reply({ content: 'Pick the bonus, then say which game and when, so a leader can check it in the VOD.',
    components: [new ActionRowBuilder().addComponents(menu)], flags: MessageFlags.Ephemeral });
}

function bonusForm(scanId, key) {
  const input = (id, style, placeholder, required, length) => new TextInputBuilder().setCustomId(id).setStyle(style)
    .setRequired(required).setMaxLength(length).setPlaceholder(placeholder);
  return new ModalBuilder().setCustomId('bonus:form:' + scanId + ':' + key).setTitle(('Claim: ' + bonusKinds[key].name).slice(0, 45))
    .addLabelComponents(
      new LabelBuilder().setLabel('Game number').setTextInputComponent(input('game', TextInputStyle.Short, 'e.g. 2', true, 2)),
      new LabelBuilder().setLabel('When in the VOD').setTextInputComponent(input('time', TextInputStyle.Short, 'e.g. 41:20 or 1:05:10', false, 8)),
      new LabelBuilder().setLabel('Who, and anything else').setTextInputComponent(input('note', TextInputStyle.Paragraph, 'e.g. my ace in round 7', false, 300)));
}

// '41:20' or '1:05:10' as seconds, or null.
const readClock = text => {
  const parts = String(text ?? '').trim().split(':').map(Number);
  if (!parts.length || parts.length > 3 || parts.some(part => !Number.isInteger(part) || part < 0)) return null;
  return parts.reduce((sum, part) => sum * 60 + part, 0);
};

// A sent claim: posted in the lineup post for a leader to approve or turn down.
async function bonusFormSent(interaction, scanId, key) {
  const scan = store.scan(scanId);
  const points = scan?.guildId === interaction.guildId ? await leaguePoints(scan.guildId, interaction.channelId) : null;
  if (!points?.[key]) return interaction.reply({ content: 'That bonus is not given for this game.', flags: MessageFlags.Ephemeral });
  const number = Number(interaction.fields.getTextInputValue('game'));
  if (!Number.isInteger(number) || number < 1 || number > 9) return interaction.reply({ content: 'The game number is like `2`.', flags: MessageFlags.Ephemeral });
  const typed = interaction.fields.getTextInputValue('time');
  const at = typed ? readClock(typed) : null;
  if (typed && at === null) return interaction.reply({ content: 'The time is like `41:20` or `1:05:10`.', flags: MessageFlags.Ephemeral });
  const note = interaction.fields.getTextInputValue('note').trim();
  const lines = ['🙋 **Bonus claim: ' + bonusKinds[key].name + '** +' + points[key] + ' — from <@' + interaction.user.id + '>',
    'Game ' + number + (at !== null ? ' · [' + clock(at) + '](<' + videoUrl(scan.videoId, at) + '>)' : ' · [VOD](<' + videoUrl(scan.videoId) + '>)'),
    ...(note ? ['> ' + note.replace(/\n+/g, ' ')] : []), '*Waiting for a leader.*'];
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bonus:ok').setLabel('Approve').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('bonus:no').setLabel('Turn down').setStyle(ButtonStyle.Secondary));
  await interaction.channel.send({ content: lines.join('\n'), components: [buttons], allowedMentions: { users: [interaction.user.id] } });
  return interaction.reply({ content: 'Claim posted. A leader will check it.', flags: MessageFlags.Ephemeral });
}

// Approve or Turn down on a claim, for leaders.
async function bonusDecide(interaction, approve) {
  if (!await isLeader(interaction)) {
    return interaction.reply({ content: 'Only ' + await leaderNames(interaction.guild) + ' can approve bonuses.', flags: MessageFlags.Ephemeral });
  }
  const lines = interaction.message.content.split('\n').filter(line => line !== '*Waiting for a leader.*');
  lines[0] = lines[0].replace('🙋', approve ? '✅' : '❌');
  lines.push((approve ? '**Approved**' : '**Turned down**') + ' by <@' + interaction.user.id + '>');
  return interaction.update({ content: lines.join('\n'), components: [], allowedMentions: { parse: [] } });
}

// /scoreboards, for leaders, on the servers the worker is for.
async function scoreboards(interaction) {
  const reply = content => (interaction.deferred ? interaction.editReply(content) : interaction.reply({ content, flags: MessageFlags.Ephemeral }));
  const guildId = interaction.guildId;
  if (!scansAllowed(guildId)) return reply('Scoreboard scans are not available on this server.');
  const sub = interaction.options.getSubcommand();
  const config = configOf(guildId);
  const own = id => { const scan = store.scan(id); return scan?.guildId === guildId ? scan : null; };
  if (sub === 'setup') {
    const channel = interaction.options.getChannel('channel', true);
    const typed = interaction.options.getString('twitch');
    const leagueName = interaction.options.getString('league');
    const league = leagueName ? findLeague(config, leagueName) : null;
    if (leagueName && !league) return reply('There is no league called **' + leagueName + '**. `/setup show` lists them.');
    const login = typed ? readLogin(typed) : null;
    if (typed && !login) return reply('That is not a Twitch name: use the name from the channel link.');
    if (!login && !streamersOf(config.scoreboards).length) return reply('Give the Twitch channel the games are streamed on, with `twitch:`.');
    const me = await interaction.guild.members.fetchMe();
    const needs = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.AttachFiles,
      ...(channel.type === ChannelType.GuildForum ? [PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ReadMessageHistory] : [])];
    const missing = channel.permissionsFor(me)?.missing(needs) ?? ['ViewChannel'];
    if (missing.length) return reply('The bot needs ' + missing.join(', ') + ' in <#' + channel.id + '>.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let streamers = streamersOf(config.scoreboards);
    if (login) {
      const [user] = await twitch.users([login]);
      if (!user) return reply('There is no Twitch channel called **' + login + '**.');
      if (!streamers.some(each => each.userId === user.id)) {
        if (streamers.length >= 10) return reply('That is 10 Twitch channels already. Remove one with `/scoreboards unwatch`.');
        streamers = [...streamers, { userId: user.id, login: user.login, name: user.display_name }];
      }
    }
    const { streamer: _old, ...before } = config.scoreboards ?? { channel: null, leagues: {} };
    const scoreboardsConfig = league
      ? { ...before, streamers, leagues: { ...before.leagues, [league.name]: channel.id } }
      : { ...before, streamers, channel: channel.id };
    store.saveConfig(guildId, { ...config, scoreboards: scoreboardsConfig });
    const where = channel.type === ChannelType.GuildForum ? '<#' + channel.id + '> (in the opposing team\'s post)' : '<#' + channel.id + '>';
    return reply('Watching ' + streamers.map(each => '**' + each.name + '**').join(', ') + "'s streams"
      + (streamers.length > 1 ? ' (when more than one streams a game, the first VOD ready is scanned; the others are backups)' : '') + '. When a stream titled like the lineup post (`'
      + config.team + ' vs Other Team`) ends and its VOD is up, the final scoreboards go in that lineup post and in '
      + where + (league ? ' for ' + league.name + ' games' : '') + '.\n'
      + 'The bot needs Send Messages in Posts and Attach Files in the lineup forums too.\n\n' + describe(configOf(guildId)).split('\n').filter(line => line.startsWith('**Scoreboards')).join('\n'));
  }
  if (sub === 'bonuses') {
    const league = findLeague(config, interaction.options.getString('league', true));
    if (!league) return reply('There is no league called **' + interaction.options.getString('league') + '**. `/setup show` lists them.');
    if (!config.scoreboards) return reply('Set up scoreboards first with `/scoreboards setup`.');
    const preset = interaction.options.getString('preset');
    const key = interaction.options.getString('bonus');
    const points = interaction.options.getInteger('points');
    if ((key === null) !== (points === null)) return reply('Give a bonus and its points together.');
    let list = { ...(config.scoreboards.bonuses?.[league.name] ?? {}) };
    if (preset) list = preset === 'none' ? {} : { ...bonusPresets[preset] };
    if (key) list[key] = points;
    list = Object.fromEntries(Object.entries(list).filter(([, value]) => value > 0));
    if (preset || key) {
      store.saveConfig(guildId, { ...config, scoreboards: { ...config.scoreboards, bonuses: { ...config.scoreboards.bonuses, [league.name]: list } } });
    }
    const entries = Object.entries(bonusKinds).filter(([name]) => list[name]);
    return reply('**' + league.name + ' bonuses**' + (entries.length ? '' : ': none, so no bonuses are posted.') + '\n'
      + entries.map(([name, kind]) => '• ' + kind.name + ' +' + list[name] + ' — ' + kind.about + (kind.auto ? ' *(found by the bot)*' : ' *(claimed)*')).join('\n')
      + '\nChange one with `bonus:` and `points:`; 0 turns it off.');
  }
  if (sub === 'unwatch') {
    const login = readLogin(interaction.options.getString('twitch', true));
    const streamers = streamersOf(config.scoreboards);
    const gone = streamers.find(each => each.login === login);
    if (!gone) return reply('**' + (login ?? interaction.options.getString('twitch')) + '** is not watched. Watched: '
      + (streamers.map(each => each.login).join(', ') || 'nobody') + '.');
    const { streamer: _old, ...rest } = config.scoreboards;
    store.saveConfig(guildId, { ...config, scoreboards: { ...rest, streamers: streamers.filter(each => each !== gone) } });
    return reply('No longer watching **' + gone.name + '**. Scans of their streams already under way finish.');
  }
  if (sub === 'off') {
    store.saveConfig(guildId, { ...config, scoreboards: null });
    return reply('No longer watching for game streams. Scans already running finish.');
  }
  if (sub === 'status') {
    const scans = store.recentScans(guildId).map(scan => ({ ...scan, title: scanTitle(scan) }));
    return reply(statusText(scans, Date.now()));
  }
  if (sub === 'scan') {
    const videoId = readVideoId(interaction.options.getString('vod', true));
    if (!videoId) return reply('That is not a Twitch VOD link: it looks like `https://www.twitch.tv/videos/123456789`.');
    const existing = store.scanByVideo(videoId);
    if (existing) return reply('That VOD is scan #' + existing.id + ' already. Run it again with `/scoreboards retry ' + existing.id + '`.');
    const thread = interaction.options.getChannel('game');
    // Any post in a league's forum: the bot forgets a lineup 4 hours after the game, and the post is still the game's.
    if (thread && !leagueOfForum(config, thread.parentId)) return reply('<#' + thread.id + '> is not a lineup post.');
    if (!thread && !config.scoreboards?.channel) return reply('Pick a results channel first with `/scoreboards setup` (without a league), or give the game.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const [video] = await twitch.videos([videoId]);
    if (!video) return reply('Twitch has no VOD ' + videoId + '. It may be deleted, or still processing.');
    const links = thread ? [{ threadId: thread.id, title: thread.name, start: gameStart(store.lineup(thread.id)) || null, seenAt: 0 }] : [];
    const id = store.addScan({ guildId, videoId, userId: video.user_id, startedAt: Date.parse(video.created_at), links,
      matchedBy: thread ? 'leader' : null, state: 'queued', requestedBy: interaction.user.id });
    console.log('Scoreboards: scan #' + id + ' of VOD ' + videoId + ' asked for by ' + interaction.user.id + '.');
    checkLive().catch(() => {});
    return reply('Scan #' + id + ' is queued. Its progress shows in ' + (thread ? '<#' + thread.id + '>' : 'the results channel') + '.');
  }
  // After any scan step under way, so this change isn't overwritten by it; from here, nothing awaits before the change.
  await checkingLive?.catch(() => {});
  const scan = own(interaction.options.getInteger('scan', true));
  if (!scan) return reply('There is no scan with that number here. `/scoreboards status` lists them.');
  if (sub === 'cancel') {
    if (!['live', 'waiting', 'standby', 'queued', 'running'].includes(scan.state)) return reply('Scan #' + scan.id + ' is not running.');
    store.updateScan(scan.id, { state: 'cancelled', jobId: null });
    if (scan.jobId) await scanner.remove(scan.jobId).catch(error => console.error('Could not stop scoreboard job:', error.message));
    await showProgress(store.scan(scan.id)).catch(() => {});
    return reply('Scan #' + scan.id + ' cancelled.');
  }
  // retry
  if (['live', 'waiting', 'standby', 'queued', 'running', 'posting'].includes(scan.state)) return reply('Scan #' + scan.id + ' is still going.');
  if (!scan.videoId && !scan.streamId) return reply('Scan #' + scan.id + ' has no VOD to scan.');
  if (!scan.videoId && !scan.links.length) return reply('Scan #' + scan.id + "'s stream wasn't for a game. Scan its VOD with `/scoreboards scan` and give the game.");
  store.updateScan(scan.id, scan.videoId
    ? { state: 'queued', tries: 0, jobId: null, error: null, messageId: null, nextAt: 0 }
    : { state: 'waiting', tries: 0, error: null, offlineSince: Date.now(), nextAt: 0 });
  scanShown.delete(scan.id);
  checkLive().catch(() => {});
  return reply('Scan #' + scan.id + ' will run again.');
}

// Posts new Modern Warfare multiplayer patch notes from callofduty.com in each server's patch notes channel.
// Run every 30 minutes. Reads the two newest Modern Warfare pages: the current season's, where dated updates are
// added, and a new one. What is new is decided once for all servers, and kept up to date even while no server has
// patch notes on: a server that turns them on later gets the ones after that, not a backlog.
async function checkPatchNotes() {
  const servers = store.configs().filter(({ guildId, config }) => config.patchNotes?.channel && client.guilds.cache.has(guildId));
  const get = async url => {
    // A 30 second limit: without one, a site that takes the connection and never answers holds the check for 5 minutes.
    // Node's own User-Agent: since December 2026 callofduty.com never answers one naming the bot.
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) }).catch(error => {
      const why = error.name === 'TimeoutError' ? 'no answer in 30 seconds' : error.cause?.code ?? error.cause?.message ?? error.message;
      throw new Error(url + ': ' + why + '. Trying again in 30 minutes.');
    });
    if (!response.ok) throw new Error(url + ' answered ' + response.status + '.');
    return response.text();
  };
  const paths = modernWarfarePages(await get(indexUrl)).slice(0, 2);
  if (!paths.length) throw new Error('No Modern Warfare pages on ' + indexUrl + ': callofduty.com may have changed its layout.');
  const pages = [];
  for (const path of paths) pages.push({ path, page: readPage(await get(site + path)) });
  const seen = store.patchNotes();
  const { posts, keys } = planPatchNotes(pages, seen);
  store.markPatchNotes(keys);
  if (!seen.size) console.log('Patch notes: noted what is up now; new ones from here on get posted.');
  if (!posts.length) return;
  // A flood of "new" updates would mean the page changed shape, not that Call of Duty patched ten times:
  // post the newest few and mark the rest handled.
  const sending = posts.slice(-3);
  store.markPatchNotes(posts.map(post => post.key)); // marked first, so a server that fails does not make the others post twice
  for (const { guildId, config } of servers) {
    await postPatchNotes(config.patchNotes, sending)
      .catch(error => console.error('Patch notes for server ' + guildId + ' failed:', error.message));
  }
}

async function postPatchNotes({ channel: channelId, role: roleSetting }, sending) {
  const channel = await client.channels.fetch(channelId);
  const me = await channel.guild.members.fetchMe();
  const can = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  if (!channel.permissionsFor(me).has(can)) {
    throw new Error('The bot needs View Channel, Send Messages and Embed Links in <#' + channelId + '>.');
  }
  const role = await findRole(channel.guild, roleSetting).catch(() => null);
  for (const { path, page, update } of sending) {
    const message = update ? updateMessage(path, page, update) : pageMessage(path, page);
    await channel.send({
      ...message,
      content: (role ? '<@&' + role.id + '> ' : '') + message.content,
      allowedMentions: { roles: role ? [role.id] : [] },
    });
    console.log('Patch notes posted in ' + channel.guild.name + ': ' + page.title + (update ? ', ' + (update.date ?? 'notes') : '') + '.');
  }
}

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

// Tickets. A member presses Open a ticket on the panel, types their question or issue, and gets a private thread in the
// panel's channel with every leader added and pinged. A leader presses I've got this so the others know, and
// either side closes it (locked and archived, never deleted). What members type is never stored or logged.
// Open tickets are kept as settings 'ticket:<server>:<member>' = thread and 'ticket-thread:<thread>' = member.
const ticketNeeds = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads];

// The leader roles the server has: [Role].
async function leaderRoleList(guild) {
  const found = [];
  for (const setting of configOf(guild.id)?.leaders ?? []) {
    const role = await findRole(guild, setting).catch(() => null);
    if (role) found.push(role);
  }
  return found;
}
// The leader roles by name, for messages: 'CBL Leaders or PXL Leaders'.
async function leaderNames(guild) {
  return (await leaderRoleList(guild)).map(role => role.name).join(' or ') || 'leaders';
}

// /tickets post: the panel with its button, in the channel the leader runs it in.
async function tickets(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const channel = interaction.channel;
  if (channel?.type !== ChannelType.GuildText) return reply('Tickets need a normal text channel: private threads open in it.');
  const missing = channel.permissionsFor(interaction.guild.members.me)?.missing(ticketNeeds) ?? ticketNeeds;
  if (missing.length) return reply('I need ' + permissionList(missing, channel) + ' in this channel.');
  const everyone = channel.permissionsFor(interaction.guild.roles.everyone);
  const roles = await leaderRoleList(interaction.guild);
  const button = new ButtonBuilder().setCustomId('ticket:open').setLabel('Open a ticket').setEmoji('🎫').setStyle(ButtonStyle.Primary);
  await channel.send({ content: panelText(roles.map(role => role.name).join(' or ') || 'leaders'),
    components: [new ActionRowBuilder().addComponents(button)] });
  return reply('Posted the ticket button.' + (everyone.has(PermissionFlagsBits.SendMessagesInThreads) ? ''
    : '\n⚠️ @everyone cannot Send Messages in Threads here, so members will not be able to answer in their tickets.'));
}

// /mygames post: one message with a button. Each member who presses it sees, only to them, the games they are in.
const myGamesNeeds = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages];
async function myGamesPost(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  const channel = interaction.channel;
  if (!channel?.isTextBased() || channel.isThread()) return reply('Post it in a text channel.');
  const missing = channel.permissionsFor(interaction.guild.members.me)?.missing(myGamesNeeds) ?? myGamesNeeds;
  if (missing.length) return reply('I need ' + permissionList(missing, channel) + ' in this channel.');
  const button = new ButtonBuilder().setCustomId('mygames:show').setLabel('My games').setEmoji('🎮').setStyle(ButtonStyle.Primary);
  await channel.send({ content: '🎮 **My games**\nPress the button to see the games you are in a lineup for, as a starter or a sub.'
    + ' Only you see your list.', components: [new ActionRowBuilder().addComponents(button)] });
  return reply('Posted the My games button.');
}

async function myGamesShow(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const games = [];
  for (const threadId of store.liveLineups()) {
    const saved = store.lineup(threadId);
    if (!saved || ![...saved.spots, ...saved.subs].includes(interaction.user.id)) continue;
    const thread = await client.channels.fetch(threadId).catch(() => null); // a deleted post is dropped by the follower check
    if (thread?.guildId !== interaction.guildId) continue;
    games.push({ title: thread.name, url: thread.url, start: gameStart(saved), spots: saved.spots, subs: saved.subs });
  }
  return interaction.editReply({ content: myGamesText(interaction.user.id, games, Date.now()), allowedMentions: { parse: [] } });
}

function ticketForm() {
  const text = new TextInputBuilder().setCustomId('text').setStyle(TextInputStyle.Paragraph).setRequired(true)
    .setMaxLength(ticketTextLimit).setPlaceholder('Your question or issue. It goes to the leaders in a private thread.');
  return new ModalBuilder().setCustomId('ticket:form').setTitle('Open a ticket').addLabelComponents(
    new LabelBuilder().setLabel('What do you need?').setTextInputComponent(text));
}

// The member's ticket that is still open, or null (it was closed, or deleted by hand).
async function openTicket(guildId, userId) {
  const threadId = store.setting('ticket:' + guildId + ':' + userId);
  if (!threadId) return null;
  const thread = await client.channels.fetch(threadId).catch(error => {
    if (gone.has(error.code)) return null;
    throw error;
  });
  if (thread?.isThread() && !thread.locked) return thread;
  forgetTicket(guildId, userId, threadId);
  return null;
}

function forgetTicket(guildId, userId, threadId) {
  store.dropSetting('ticket:' + guildId + ':' + userId);
  store.dropSetting('ticket-thread:' + threadId);
}

function ticketButtons(claimedBy = null) {
  return [new ActionRowBuilder().addComponents(
    claimedBy
      ? new ButtonBuilder().setCustomId('ticket:claimed').setLabel(('Handled by ' + claimedBy).slice(0, 80)).setEmoji('🙋')
        .setStyle(ButtonStyle.Success).setDisabled(true)
      : new ButtonBuilder().setCustomId('ticket:claim').setLabel("I've got this").setEmoji('🙋').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('ticket:close').setLabel('Close ticket').setEmoji('🔒').setStyle(ButtonStyle.Secondary),
  )];
}

// The form was sent: a new private thread, or more words in the member's ticket that is still open.
async function ticketFormSent(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const text = interaction.fields.getTextInputValue('text');
  const user = interaction.user;
  const existing = await openTicket(interaction.guildId, user.id);
  if (existing) {
    if (existing.archived) await existing.setArchived(false);
    await existing.send({ content: followUpText(user.id, text), allowedMentions: { parse: [] } });
    return interaction.editReply('Added that to your open ticket: ' + existing.url);
  }
  const channel = interaction.channel;
  if (channel?.type !== ChannelType.GuildText) throw new Error('Tickets can only open in a text channel.');
  const roles = await leaderRoleList(interaction.guild);
  const thread = await channel.threads.create({
    name: ticketName(interaction.member?.displayName ?? user.username),
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: 10080, // a week of quiet before it drops out of the thread list
  });
  const ids = new Set(roles.map(role => role.id));
  let leaders = [];
  try {
    await thread.members.add(user.id);
    // Everyone with a leader role is added, so the role ping reaches them in a thread they could not see otherwise.
    // Best effort: a leader who cannot be added still has the ping, and Manage Threads shows them the thread.
    leaders = await members(interaction.guildId).then(here => [...here.entries()].filter(([id, has]) => id !== user.id && has.some(role => ids.has(role))),
      error => { console.error('Could not list the leaders for a ticket:', error.message); return []; });
    for (const [id] of leaders) await thread.members.add(id).catch(error => console.error('Could not add a leader to a ticket:', error.message));
    await thread.send({
      content: openingText(user.id, [...ids], text),
      components: ticketButtons(),
      allowedMentions: { parse: [], roles: [...ids] },
    });
  } catch (error) {
    // Never leave a ticket nobody was told about: remove it, so sending the form again starts clean.
    await thread.delete().catch(deleteError => console.error('Could not remove a half-opened ticket:', deleteError.message));
    throw error;
  }
  store.saveSetting('ticket:' + interaction.guildId + ':' + user.id, thread.id); // only once the leaders have it
  store.saveSetting('ticket-thread:' + thread.id, user.id);
  console.log('Ticket opened by ' + user.id + ' (' + leaders.length + ' leaders added).');
  return interaction.editReply('Your ticket is open: ' + thread.url + '\nIt is a private thread with the leaders. A leader will answer you there.');
}

// I've got this: leaders only. The button turns into who has it, and the thread says so.
async function ticketClaim(interaction) {
  if (!await isLeader(interaction)) {
    return interaction.reply({ content: 'Only ' + await leaderNames(interaction.guild) + ' can take a ticket.', flags: MessageFlags.Ephemeral });
  }
  await interaction.update({ components: ticketButtons(interaction.member?.displayName ?? interaction.user.username) });
  const thread = await client.channels.fetch(interaction.channelId); // private threads are not always cached
  await thread.send({ content: '🙋 <@' + interaction.user.id + '> has this one.', allowedMentions: { parse: [] } });
  console.log('Ticket ' + interaction.channelId + ' taken by ' + interaction.user.id + '.');
}

// Close ticket: the member who opened it, or a leader. Locked and archived, so it stays for the leaders to read back.
async function ticketClose(interaction) {
  const thread = await client.channels.fetch(interaction.channelId); // private threads are not always cached
  const owner = store.setting('ticket-thread:' + thread.id);
  if (interaction.user.id !== owner && !await isLeader(interaction)) {
    return interaction.reply({ content: 'Only the person who opened this ticket or a leader can close it.', flags: MessageFlags.Ephemeral });
  }
  await interaction.update({ components: [] });
  await thread.send({ content: '🔒 Closed by <@' + interaction.user.id + '>. Need more help? Open a new ticket.', allowedMentions: { parse: [] } });
  if (owner) forgetTicket(thread.guildId, owner, thread.id);
  await thread.setLocked(true);
  await thread.setArchived(true);
  console.log('Ticket ' + thread.id + ' closed by ' + interaction.user.id + '.');
}

// Only members with one of the server's leader roles (/setup leaders), Manage Server or Administrator may use the
// leader commands. A role in the list that the server no longer has is skipped.
const canSetUp = interaction => interaction.memberPermissions?.any([PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild]) ?? false;
async function isLeader(interaction) {
  if (canSetUp(interaction)) return true;
  const roles = interaction.member?.roles;
  for (const setting of configOf(interaction.guildId)?.leaders ?? []) {
    const role = await findRole(interaction.guild, setting).catch(() => null);
    if (role && (Array.isArray(roles) ? roles.includes(role.id) : roles?.cache.has(role.id))) return true;
  }
  return false;
}

// /setup: changes this server's setup and says what it is now.
async function setup(interaction) {
  const guild = interaction.guild;
  const sub = interaction.options.getSubcommand();
  const config = configOf(guild.id) ?? newConfig(guild.name);
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  const save = (next, said) => {
    store.saveConfig(guild.id, next);
    return reply(said + '\n\n' + describe(next));
  };
  const me = await guild.members.fetchMe();
  const canPost = (channel, extra = []) => ({ channel,
    missing: channel.permissionsFor(me)?.missing([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, ...extra]) ?? ['ViewChannel'] });
  const warn = ({ channel, missing }) => (missing.length
    ? '\n⚠️ The bot still needs ' + permissionList(missing, channel) + ' in <#' + channel.id + '>. Add Roll Call to that channel\'s permissions.' : '');

  if (sub === 'show') {
    if (!configOf(guild.id)) store.saveConfig(guild.id, config);
    return reply(describe(config) + '\n\nChange any of it with the other `/setup` commands.');
  }
  if (sub === 'team') {
    const name = interaction.options.getString('name')?.trim();
    const timezone = interaction.options.getString('timezone')?.trim();
    if (!name && !timezone) return reply('Give a team name, a time zone, or both.');
    if (timezone && !validTimezone(timezone)) return reply('**' + timezone + '** is not a time zone. Use a name like America/New_York or Europe/London.');
    return save({ ...config, ...(name ? { team: name } : {}), ...(timezone ? { timezone } : {}) }, 'Saved.');
  }
  if (sub === 'league') {
    const forum = interaction.options.getChannel('forum', true);
    const availability = interaction.options.getChannel('availability');
    const role = interaction.options.getRole('role', true);
    let next;
    try {
      next = saveLeague(config, { name: interaction.options.getString('name', true), forum: forum.id, role: role.id, availability: availability?.id ?? null });
    } catch (error) {
      return reply(error.message);
    }
    const name = findLeague(next, interaction.options.getString('name', true)).name;
    const problems = warn(canPost(forum, [PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.ReadMessageHistory]))
      + (availability ? warn(canPost(availability, [PermissionFlagsBits.AddReactions, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageMessages])) : '');
    if (availability) { // adds the 11 and 12 emojis now, before the first week goes up; running it again tries again
      emojiTried.delete(guild.id);
      await reactions(guild).catch(() => {});
    }
    return save(next, 'Saved **' + name + '**.' + (availability ? ' Its availability week goes up on Saturdays at noon.' : '') + problems);
  }
  if (sub === 'remove-league') {
    try {
      return save(dropLeague(config, interaction.options.getString('name', true)), 'Removed.');
    } catch (error) {
      return reply(error.message);
    }
  }
  if (sub === 'leaders' || sub === 'lineup-role') {
    const role = interaction.options.getRole('role', true);
    const key = sub === 'leaders' ? 'leaders' : 'lineupRoles';
    const add = interaction.options.getString('action', true) === 'add';
    return save({ ...config, [key]: add ? withRole(config[key], role.id) : withoutRole(config[key], role.id) }, add ? 'Added.' : 'Removed.');
  }
  if (sub === 'twitch' || sub === 'patchnotes') {
    const channel = interaction.options.getChannel('channel');
    const role = interaction.options.getRole('ping');
    const key = sub === 'twitch' ? 'twitch' : 'patchNotes';
    if (sub === 'twitch' && channel && !twitch) return reply('Twitch posts are not available: the bot has no Twitch app keys where it runs.');
    const said = channel ? 'Saved.' + (sub === 'twitch' ? ' Add streamers with `/twitch add`; players who give their Twitch in player info are added too.' : '')
      + warn(canPost(channel, [PermissionFlagsBits.EmbedLinks])) : 'Turned off.';
    return save({ ...config, [key]: channel ? { channel: channel.id, role: role?.id ?? null } : null }, said);
  }
}

// Suggestions while typing: the server's leagues, and time zones.
const timezones = Intl.supportedValuesOf('timeZone');
function suggest(interaction) {
  const focused = interaction.options.getFocused(true);
  const typed = focused.value.toLowerCase();
  let names;
  if (focused.name === 'timezone') {
    names = timezones.filter(zone => zone.toLowerCase().includes(typed.replace(/ /g, '_')));
  } else {
    names = (configOf(interaction.guildId)?.leagues ?? []).map(league => league.name).filter(name => name.toLowerCase().includes(typed));
  }
  return interaction.respond(names.slice(0, 25).map(name => ({ name, value: name })));
}

client.on(Events.InteractionCreate, interaction => {
  if (!interaction.inCachedGuild()) return; // commands are for servers only
  if (interaction.isAutocomplete()) {
    suggest(interaction).catch(error => console.error('Suggestions failed:', error.message));
    return;
  }
  let run;
  let label;
  if (interaction.isButton() && interaction.customId.startsWith('lineup:')) {
    // Anyone can take an open spot or drop out themselves; changing others is /lineup, for leaders.
    label = 'Lineup button';
    run = () => lineupButton(interaction);
  } else if (interaction.isButton() && interaction.customId === 'player:edit') {
    label = 'Player info button';
    // The emojis from the cache: the form has to open within 3 seconds, so no lookup first.
    run = () => interaction.showModal(playerForm(store.player(interaction.guildId, interaction.user.id), platformEmojis(interaction.guild, true)));
  } else if (interaction.isButton() && interaction.customId === 'player:copy') {
    label = 'Player info copy button';
    run = () => copyPicker(interaction);
  } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('player:pick')) {
    label = 'Player info pick';
    run = () => copyPlayer(interaction, interaction.values[0]);
  } else if ((interaction.isUserContextMenuCommand() || interaction.isMessageContextMenuCommand()) && interaction.commandName === 'Player info') {
    label = 'Player info app';
    run = () => copyPlayer(interaction, interaction.isUserContextMenuCommand() ? interaction.targetUser.id : interaction.targetMessage.author.id);
  } else if (interaction.isModalSubmit() && interaction.customId.startsWith('player:form')) {
    label = 'Player info form';
    run = () => playerFormSent(interaction);
  } else if (interaction.isButton() && interaction.customId === 'ticket:open') {
    label = 'Ticket button';
    run = () => interaction.showModal(ticketForm()); // first, within 3 seconds: an open ticket is found once it is sent
  } else if (interaction.isModalSubmit() && interaction.customId === 'ticket:form') {
    label = 'Ticket form';
    run = () => ticketFormSent(interaction);
  } else if (interaction.isButton() && interaction.customId === 'ticket:claim') {
    label = 'Ticket claim';
    run = () => ticketClaim(interaction);
  } else if (interaction.isButton() && interaction.customId === 'ticket:close') {
    label = 'Ticket close';
    run = () => ticketClose(interaction);
  } else if (interaction.isButton() && interaction.customId.startsWith('bonus:claim:')) {
    label = 'Claim bonus button';
    run = () => bonusClaim(interaction, Number(interaction.customId.split(':')[2]));
  } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('bonus:pick:')) {
    label = 'Claim bonus pick';
    run = () => interaction.showModal(bonusForm(Number(interaction.customId.split(':')[2]), interaction.values[0]));
  } else if (interaction.isModalSubmit() && interaction.customId.startsWith('bonus:form:')) {
    label = 'Claim bonus form';
    const [, , scanId, key] = interaction.customId.split(':');
    run = () => bonusFormSent(interaction, Number(scanId), key);
  } else if (interaction.isButton() && (interaction.customId === 'bonus:ok' || interaction.customId === 'bonus:no')) {
    label = 'Bonus decision';
    run = () => bonusDecide(interaction, interaction.customId === 'bonus:ok');
  } else if (interaction.isButton() && interaction.customId === 'mygames:show') {
    label = 'My games button';
    run = () => myGamesShow(interaction);
  } else if (interaction.isChatInputCommand() && interaction.commandName === 'setup') {
    label = '/setup';
    run = () => (canSetUp(interaction) ? setup(interaction)
      : interaction.reply({ content: 'Only members with Manage Server can use /setup.', flags: MessageFlags.Ephemeral }));
  } else if (interaction.isChatInputCommand()) {
    const action = { availability: post, game, lineup, mygames: myGamesPost, playerinfo: playerInfo, scoreboards, tickets, twitch: twitchSetup }[interaction.commandName];
    if (!action) return;
    label = '/' + interaction.commandName;
    run = async () => {
      if (!configOf(interaction.guildId)) {
        return interaction.reply({ content: 'The bot is not set up here yet. Someone with Manage Server starts with `/setup show`.', flags: MessageFlags.Ephemeral });
      }
      if (!await isLeader(interaction)) {
        return interaction.reply({ content: 'Only ' + await leaderNames(interaction.guild) + ' can use this.', flags: MessageFlags.Ephemeral });
      }
      return action(interaction);
    };
  } else {
    return;
  }
  run().catch(error => {
    // Only the message for tickets: a full Discord error carries the request, which can hold what the member wrote.
    console.error(label + ' failed:', label.startsWith('Ticket') ? error.message : error);
    const content = 'That did not finish: ' + error.message;
    (interaction.deferred ? interaction.editReply(content) : interaction.reply({ content, flags: MessageFlags.Ephemeral }))
      .catch(replyError => console.error('Could not report the failure:', replyError.message));
  });
});

const commands = [setupCommand, availabilityCommand, gameCommand, lineupCommand, myGamesCommand, playerInfoCommand, ticketsCommand, twitchCommand,
  ...(scanner ? [scoreboardsCommand] : []), playerInfoUserCommand, playerInfoMessageCommand].map(command => ({ ...command.toJSON(), contexts: [InteractionContextType.Guild] }));

client.on(Events.GuildCreate, guild => console.log('Added to ' + guild.name + ' (' + guild.id + '). It is set up with /setup there.'));

client.once(Events.ClientReady, async ready => {
  try {
    // One list for every server. Replacing it drops commands from older versions.
    await client.rest.put(Routes.applicationCommands(ready.application.id), { body: commands });
    // The commands the bot used to register in its one server only: left there, they would show twice.
    // Not fatal: the bot may no longer be in that server.
    if (DISCORD_GUILD_ID) {
      await client.rest.put(Routes.applicationGuildCommands(ready.application.id, DISCORD_GUILD_ID), { body: [] })
        .catch(error => console.error('Could not clear the old server commands:', error.message));
    }
    console.log(`Ready as ${ready.user.tag} in ${client.guilds.cache.size} servers (${store.configs().length} set up).`);
    // Redrawn at start, so a list posted by an older version gets its current buttons.
    for (const { guildId } of store.configs()) {
      if (client.guilds.cache.has(guildId)) refreshPlayerPanel(guildId).catch(error => console.error('Could not redraw the player info list:', error.message));
    }
    addHistoryButtons().catch(error => console.error('Adding History buttons failed:', error));
    // A run still going when the next is due is not overlapped: the next one starts 5 minutes after it.
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        await checks();
      } catch (error) {
        console.error('Check failed:', error);
      } finally {
        checking = false;
      }
    };
    const checks = async () => {
      store.dropOldHistory(Date.now() - 30 * 24 * hour);
      store.dropOldScans(Date.now() - 30 * 24 * hour);
      await sweep().catch(error => console.error('Follower check failed:', error));
      await rotate().catch(error => console.error('Availability rotation failed:', error));
      await dropLeavers().catch(error => console.error('Leaver check failed:', error));
      // After the lineups: someone taken out of one for leaving is not also reported there as no longer available.
      await unmark().catch(error => console.error('Reaction check failed:', error));
      for (const { guildId } of store.configs()) {
        await syncTwitch(guildId).catch(error => console.error('Twitch sync failed:', error.message));
      }
    };
    check();
    setInterval(check, 5 * 60000);
    // Every 20 seconds, so each reminder goes out on time (an hour and 10 minutes before). It only reads the database
    // until one is due. A run still sending when the next is due is not overlapped, so nothing goes twice.
    let reminding = false;
    const remind = async () => {
      if (reminding) return;
      reminding = true;
      await remindLineups().catch(error => console.error('Lineup repost failed:', error));
      reminding = false;
    };
    remind();
    setInterval(remind, 20000);
    let notesFailing = false; // log a run of failures once, not every check
    const notes = () => checkPatchNotes().then(() => { notesFailing = false; }, error => {
      if (!notesFailing) console.error('Patch notes check failed:', error.message);
      notesFailing = true;
    });
    notes();
    setInterval(notes, 30 * 60000);
    if (twitch) {
      let failing = false; // log a run of failures once, not every minute
      const live = () => checkLive().then(() => { failing = false; }, error => {
        if (!failing) console.error('Twitch check failed:', error.message);
        failing = true;
      });
      live();
      setInterval(live, 60000);
    }
  } catch (error) {
    console.error('Command registration failed:', error);
    client.destroy();
    process.exitCode = 1;
  }
});

// A failure nothing caught is logged rather than ending the bot, so one bad reply can't stop the checks and reminders.
process.on('unhandledRejection', error => console.error('Unhandled failure:', error));
process.on('uncaughtException', error => console.error('Unexpected error:', error));
// Docker stops the bot with SIGTERM; as process 1, Node ignores it unless told, and is killed 10 seconds later.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    console.log('Stopping (' + signal + ').');
    client.destroy().finally(() => process.exit(0));
  });
}

await client.login(DISCORD_TOKEN);
