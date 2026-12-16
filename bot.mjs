import {
  ActionRowBuilder, ApplicationCommandType, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client, ContextMenuCommandBuilder, Events, GatewayIntentBits,
  GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel, LabelBuilder, MessageFlags, ModalBuilder,
  PermissionFlagsBits, Routes, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { addPlayer, addSub, lineupDirectMessage, newLineup, openSpots, reminderDue, removeLeavers, removePlayer, renderLineup, swapPlayers, watchAvailability } from './lineup.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import { emojiSlot, gameEvening, gameTitle, googleCalendarUrl, icsEvent, mentionsDate, pickLineup, resolveGame, retitle, slotIndex, teamSizes, timeLabel, zonedParts, zoneLabel } from './game.mjs';
import { closingText, isClosing, nudgeDirectMessage, nudgeMessage, planWeeks, postDay, reactedEveryDay, weekPosts } from './availability.mjs';
import { openStore } from './store.mjs';
import { followUpText, openingText, panelText, ticketName, ticketTextLimit } from './tickets.mjs';
import { departed, pickerMenus, playerBlock, platforms, readForm, rosterMessages } from './playerinfo.mjs';
import { liveMessage, planLive, planSync, readLogin, shownKey, twitchApi } from './twitch.mjs';
import { indexUrl, modernWarfarePages, pageMessage, planPatchNotes, readPage, site, updateMessage } from './patchnotes.mjs';
import {
  addDays, comingWeek, heading, mondayOf, nudgeDue, rotation, today, weekDays, weekText,
} from './week.mjs';

const {
  DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York', SLOT_EMOJIS, TEAM_NAME = 'NØX',
  CBL_FORUM_ID, CBL_ROLE, CBL_AVAILABILITY_ID, PXL_FORUM_ID, PXL_ROLE, PXL_AVAILABILITY_ID, DATA_DIR = 'data',
  LEADER_ROLE = '1573959138742894642, 1579634602094624851', // CBL Leaders, PXL Leaders
  TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET, TWITCH_CHANNEL_ID, TWITCH_ROLE,
  PATCHNOTES_CHANNEL_ID, PATCHNOTES_ROLE, LINEUP_ROLES = 'R6',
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

// The leagues /game can schedule for: the forum each one's game posts go in, the role pinged in them,
// and the channel holding that league's /availability posts, used to list who said they can play.
const leagues = {
  CBL: { forum: CBL_FORUM_ID, role: CBL_ROLE, availability: CBL_AVAILABILITY_ID },
  PXL: { forum: PXL_FORUM_ID, role: PXL_ROLE, availability: PXL_AVAILABILITY_ID },
};
for (const [league, { forum, availability }] of Object.entries(leagues)) {
  if (forum && !/^\d{17,20}$/.test(forum)) throw new Error(league + '_FORUM_ID must be a channel ID.');
  if (availability && !/^\d{17,20}$/.test(availability)) throw new Error(league + '_AVAILABILITY_ID must be a channel ID.');
}
if (PATCHNOTES_CHANNEL_ID && !/^\d{17,20}$/.test(PATCHNOTES_CHANNEL_ID)) throw new Error('PATCHNOTES_CHANNEL_ID must be a channel ID.');
if (TWITCH_CHANNEL_ID && !/^\d{17,20}$/.test(TWITCH_CHANNEL_ID)) throw new Error('TWITCH_CHANNEL_ID must be a channel ID.');
// Go-live posts need both the Twitch app's ID and secret; without them /twitch says how to set it up.
const twitch = TWITCH_CLIENT_ID && TWITCH_CLIENT_SECRET ? twitchApi(TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET) : null;
const hour = 3600000;
const gameLength = 2 * hour; // how long the Discord event says a game lasts
const unfollowAfter = 4 * hour; // after the start time, everyone is removed from the lineup post

mkdirSync(DATA_DIR, { recursive: true });
const store = openStore(join(DATA_DIR, 'bot.db'));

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
    .addChoices(...Object.keys(leagues).map(league => ({ name: league, value: league }))))
  .addStringOption(option => option.setName('opponent').setDescription('The other team, e.g. 5*').setRequired(true)
    .setMaxLength(40))
  .addStringOption(option => option.setName('date').setDescription('e.g. 12/12 or saturday').setRequired(true))
  .addStringOption(option => option.setName('time')
    .setDescription('Eastern time, e.g. 9pm or 12am. 12/9 12am is the midnight that starts 12/9').setRequired(true))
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
    .addStringOption(option => option.setName('time').setDescription('Eastern time, e.g. 9pm or 10:30pm').setRequired(true)))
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

// Long-press (or right-click) a person or their message, then Apps: their player info, one piece per message, so
// it can be copied on a phone. For everyone, like the list itself.
const playerInfoUserCommand = new ContextMenuCommandBuilder().setName('Player info').setType(ApplicationCommandType.User);
const playerInfoMessageCommand = new ContextMenuCommandBuilder().setName('Player info').setType(ApplicationCommandType.Message);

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
  const thisWeek = mondayOf(today(POLL_TIMEZONE));
  const choice = interaction.options.getString('week');
  const monday = choice === 'this' ? thisWeek : choice === 'next' ? addDays(thisWeek, 7) : comingWeek(POLL_TIMEZONE);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { posted, removed } = await oneAtATime(channel.id,
    () => syncAvailability(channel, [monday], rotation(POLL_TIMEZONE).keepFrom, role));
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
  const plan = planWeeks(records, weeks, keepFrom, today(POLL_TIMEZONE), store.weeks(channel.id));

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

// Keeps each league's availability channel on schedule: next week goes up Saturday at noon (pinging the
// league's role) and last week comes down Monday at noon. Run every few minutes; it only acts when something is due.
const reported = new Set(); // problems already logged, so a missing permission is not logged every few minutes
async function rotate() {
  const { weeks, keepFrom } = rotation(POLL_TIMEZONE);
  for (const [league, { availability, role: roleSetting }] of Object.entries(leagues)) {
    if (!availability) continue;
    try {
      const guild = await client.guilds.fetch(DISCORD_GUILD_ID);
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
  for (const id of weekPosts(recent.map(message => dayRecord(message, slotOf)), monday, today(POLL_TIMEZONE))) {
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
    const day = postDay(dayRecord(message, slotOf), monday, today(POLL_TIMEZONE));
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
  return reactedEveryDay(days, today(POLL_TIMEZONE));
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

  const due = nudgeDue(POLL_TIMEZONE);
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
    const look = today(POLL_TIMEZONE).toISOString().slice(0, 10) + ' ' + [...posts.values()].map(post => post.id + ':' + post.reactions.cache.map(r => r.count).join(',')).join(' ');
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
  const roles = await guild.roles.fetch();
  const role = roles.get(setting) ?? roles.find(each => each.name === setting && !each.managed);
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
    const here = await members();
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
  const league = interaction.options.getString('league', true);
  const { forum: forumId, role: roleSetting, availability } = leagues[league];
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
  const size = interaction.options.getString('size', true);
  const quiet = interaction.options.getBoolean('test') ?? false;
  const { picked, source } = await availablePlayers(guild, availability, when.evening.date, when.evening.minutes, size,
    await lineupRoles(guild, league));
  const lineup = newLineup(teamSizes[size], picked);

  const tag = quiet ? '[TEST] ' : '';
  const matchup = TEAM_NAME + ' vs ' + opponent + (note ? ' (' + note + ')' : '');
  const title = (tag + gameTitle({ team: TEAM_NAME, opponent, note, ...when, zone: zoneLabel(POLL_TIMEZONE, when.start) }))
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
  const warning = (forum.permissionsFor(me).has(PermissionFlagsBits.ManageThreads) ? ''
    : '\nThe bot needs Manage Posts in <#' + forum.id + '> to remove followers ' + unfollowAfter / hour + ' hours after the start.')
    + (canAttach ? '' : '\nThe bot needs Attach Files in <#' + forum.id + '> to add the calendar file for phones.');
  return interaction.editReply('Scheduled for <t:' + unix + ':F>: [' + title + '](' + post.url + ') with an [event](' + event.url + ').' + warning);
}

// The lineup post's message: the saved top and bottom around the current lineup, with the buttons under it.
// Take open spot shows while a spot is open, Join subs once the lineup is full; Drop out is always there.
function lineupMessage(saved) {
  const buttons = [
    openSpots(saved) ? new ButtonBuilder().setCustomId('lineup:take').setLabel('Take open spot').setStyle(ButtonStyle.Success) : null,
    openSpots(saved) ? null : new ButtonBuilder().setCustomId('lineup:sub').setLabel('Join subs').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('lineup:drop').setLabel('Drop out').setStyle(ButtonStyle.Secondary),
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
    when = resolveGame(interaction.options.getString('date', true), interaction.options.getString('time', true), POLL_TIMEZONE);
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
  // Saved from a fresh read, so a button press while the event was being moved is kept.
  const current = store.lineup(thread.id) ?? saved;
  const updated = { ...current, head, foot, watch: current.watch && { seen: current.watch.seen, flagged: [] } };
  store.saveLineup(thread.id, updated);
  store.add(thread.id, when.start.getTime() + unfollowAfter);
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
  // Last, and not waited for: Discord allows few renames, and a held one should not hold up the rest.
  thread.setName(retitle(thread.name, { ...when, zone: zoneLabel(POLL_TIMEZONE, when.start) }))
    .catch(error => console.error('Could not rename "' + thread.name + '":', error.message));
}

// /lineup cancel: the event goes, the post says so and loses its buttons, and the lineup stops changing.
async function cancelGame(interaction) {
  const thread = interaction.channel;
  const saved = thread?.isThread() ? store.lineup(thread.id) : null;
  if (!saved) return interaction.reply({ content: 'This only works in a lineup post made by /game.', flags: MessageFlags.Ephemeral });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  store.dropLineup(thread.id); // first, so no button press changes it now
  const eventId = /events\/\d+\/(\d+)/.exec(saved.foot)?.[1];
  if (eventId) {
    await thread.guild.scheduledEvents.delete(eventId).catch(error => {
      if (error.code !== 10070) console.error('Could not delete the event for "' + thread.name + '":', error.message); // 10070: already gone
    });
  }
  const starter = await thread.messages.fetch(thread.id);
  await starter.edit({
    content: '❌ **This game is cancelled.**\n\n' + lineupMessage(saved).content,
    components: [],
    allowedMentions: { parse: [] },
  });
  const players = [...saved.spots, ...saved.subs].filter(Boolean);
  await thread.send({
    content: '❌ This game is cancelled.' + (players.length ? ' ' + players.map(id => '<@' + id + '>').join(' ') : ''),
    allowedMentions: { parse: [], users: saved.quiet ? [] : players },
  });
  await interaction.editReply('Cancelled' + (eventId ? ', and its Discord event is deleted.' : '.'));
  if (!thread.name.startsWith('[CANCELLED]')) {
    thread.setName(('[CANCELLED] ' + thread.name).slice(0, 100))
      .catch(error => console.error('Could not rename "' + thread.name + '":', error.message));
  }
}

async function changeLineup(interaction, change) {
  const thread = interaction.channel;
  const saved = thread?.isThread() ? store.lineup(thread.id) : null;
  if (!saved) {
    return interaction.reply({ content: 'This only works in a lineup post made by /game.', flags: MessageFlags.Ephemeral });
  }
  let result;
  try {
    result = change(saved);
  } catch (error) {
    return interaction.reply({ content: error.message, flags: MessageFlags.Ephemeral });
  }
  const updated = { ...saved, ...result.lineup };
  store.saveLineup(thread.id, updated); // saved before any await, so two quick taps cannot both take the same spot
  const starter = await thread.messages.fetch(thread.id);
  await starter.edit({ ...lineupMessage(updated), allowedMentions: { parse: [] } });
  // Only the member who pressed the button or ran the command sees what changed; the post itself shows everyone.
  await interaction.reply({ content: result.note, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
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

// The buttons under a lineup post. Anyone can use them for themselves.
// The league a lineup post belongs to, from the forum it is in: 'CBL', 'PXL', or undefined.
const leagueOf = thread => Object.keys(leagues).find(league => leagues[league].forum && leagues[league].forum === thread?.parentId);

// Why a member cannot be in this post's lineup (they lack the league's role), or null when they can.
async function notOnTeam(thread, userId) {
  const league = leagueOf(thread);
  const roles = league && await lineupRoles(thread.guild, league);
  if (!roles) return null; // no role to check against
  const member = await thread.guild.members.fetch(userId).catch(() => null);
  if (!member) return '<@' + userId + '> is not in the server.';
  return roles.some(role => member.roles.cache.has(role.id)) ? null
    : '<@' + userId + '> does not have the ' + roleNames(roles) + ' role, so cannot be in a ' + league + ' lineup.';
}

// The roles that let a member into a league's lineups: the league's own role first, then the extra ones (R6).
// null when the league's role cannot be found, so nothing is checked against a wrong setting.
async function lineupRoles(guild, league) {
  const role = await findRole(guild, leagues[league]?.role).catch(() => null);
  if (!role) return null;
  const extra = [];
  for (const setting of extraLineupRoles) {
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
  if (interaction.customId === 'lineup:take' || interaction.customId === 'lineup:sub') {
    const problem = await notOnTeam(interaction.channel, id);
    if (problem) return interaction.reply({ content: problem.replace('<@' + id + '> does', 'You do').replace('<@' + id + '> is', 'You are'), flags: MessageFlags.Ephemeral });
  }
  if (interaction.customId === 'lineup:take') return changeLineup(interaction, lineup => addPlayer(lineup, id));
  if (interaction.customId === 'lineup:sub') return changeLineup(interaction, lineup => addSub(lineup, id));
  if (interaction.customId === 'lineup:drop') return changeLineup(interaction, lineup => removePlayer(lineup, id));
}

// /lineup add, sub, remove and swap: a leader changing the lineup of the post they run it in.
async function lineup(interaction) {
  const player = name => interaction.options.getUser(name, true);
  const sub = interaction.options.getSubcommand();
  if (sub === 'move') return moveGame(interaction);
  if (sub === 'cancel') return cancelGame(interaction);
  for (const name of sub === 'swap' ? ['out', 'in'] : ['player']) {
    if (player(name).bot) return interaction.reply({ content: 'Bots cannot be in a lineup.', flags: MessageFlags.Ephemeral });
  }
  const joining = { add: 'player', sub: 'player', swap: 'in' }[sub]; // taking someone out never needs the role
  const problem = joining && await notOnTeam(interaction.channel, player(joining).id);
  if (problem) return interaction.reply({ content: problem, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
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
  const streamers = store.streamers();
  if (sub === 'list') {
    if (!streamers.length) return reply('No Twitch channels yet. Add one with `/twitch add`.');
    const lines = streamers.map(each => '- [' + each.name + '](<https://www.twitch.tv/' + each.login + '>)'
      + (each.synced ? ' · from player info' : '') + (each.messageId ? ' 🔴 live' : ''));
    const where = TWITCH_CHANNEL_ID ? 'Go-live posts go in <#' + TWITCH_CHANNEL_ID + '>:' : 'Go-live posts are off until TWITCH_CHANNEL_ID is set:';
    return reply(where + '\n' + lines.join('\n'));
  }
  const login = readLogin(interaction.options.getString('channel', true));
  if (!login) return reply('That is not a Twitch name: use the name from the channel link, like `jflair_wo0`.');
  if (sub === 'remove') {
    const streamer = streamers.find(each => each.login === login);
    if (!streamer) return reply('**' + login + '** is not on the list.');
    if (streamer.messageId && TWITCH_CHANNEL_ID) await deleteMessage(TWITCH_CHANNEL_ID, streamer.messageId);
    store.dropStreamer(streamer.userId);
    return reply('Removed **' + streamer.name + '**' + (streamer.messageId ? ', and took down their live post.' : '.'));
  }
  if (!twitch || !TWITCH_CHANNEL_ID) {
    return reply('Twitch posts are not set up: TWITCH_CLIENT_ID, TWITCH_CLIENT_SECRET and TWITCH_CHANNEL_ID need setting where the bot runs.');
  }
  if (streamers.length >= 100) return reply('The list is full (100 channels). Remove someone first.');
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const [user] = await twitch.users([login]);
  if (!user) return interaction.editReply('There is no Twitch channel called **' + login + '**.');
  store.addStreamer({ userId: user.id, login: user.login, name: user.display_name, avatar: user.profile_image_url });
  const problem = await checkLive().then(() => null, error => error.message); // posts now if they are live
  return interaction.editReply('Added **' + user.display_name + '**. When they go live it is posted in <#' + TWITCH_CHANNEL_ID + '>.'
    + (problem ? '\n⚠️ But posting is not working yet: ' + problem : ''));
}

// Deletes a message, ignoring one that is already gone.
// Player info: a message listing everyone's Activision ID, platform and Twitch, with a button that opens a form.
// Anyone can fill in their own; /playerinfo is for leaders. The message's place is kept as 'channelId/messageId'.
// The list's messages, in order: the heading and the last one carry the button, so it is above and below the list.
// The server emojis named pc, playstation and xbox, shown in place of the platform names: { PC: GuildEmoji }.
// Looked up each time, so an emoji added or renamed later is picked up without a restart; cached skips the lookup
// and returns the result straight away, from what the bot already knows.
function platformEmojis(cached = false) {
  const guild = client.guilds.cache.get(DISCORD_GUILD_ID);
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

async function playerPanel() {
  const emojis = await platformEmojis().catch(() => ({}));
  const icons = Object.fromEntries(Object.entries(emojis).map(([platform, emoji]) => [platform, emoji.toString()]));
  const button = new ButtonBuilder().setCustomId('player:edit').setLabel('Add / update my info').setEmoji('🎮').setStyle(ButtonStyle.Primary);
  const copy = new ButtonBuilder().setCustomId('player:copy').setLabel("Copy someone's info").setEmoji('📋').setStyle(ButtonStyle.Secondary);
  const messages = rosterMessages(store.players(), icons);
  return messages.map((message, index) => ({
    ...message,
    components: index === 0 || index === messages.length - 1 ? [new ActionRowBuilder().addComponents(button, copy)] : [],
  }));
}

// Where the list is: { channelId, messageIds }, or null before /playerinfo post.
function panelPlace() {
  const [channelId, ids] = store.setting('player_panel')?.split('/') ?? [];
  return ids ? { channelId, messageIds: ids.split(',') } : null;
}

// Redraws the list after a change, adding messages when it outgrows them and removing ones it no longer needs.
// Runs one at a time so quick changes in a row cannot draw an older list last.
function refreshPlayerPanel() {
  syncTwitch().catch(error => console.error('Twitch sync failed:', error.message));
  return oneAtATime('player-panel', async () => {
    const place = panelPlace();
    if (!place) return;
    let channel;
    try {
      channel = await client.channels.fetch(place.channelId);
    } catch (error) {
      if (!gone.has(error.code)) throw error;
      return console.error('The player info channel was deleted. Post the list again with /playerinfo post.');
    }
    const messages = await playerPanel();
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
    store.saveSetting('player_panel', channel.id + '/' + ids.join(','));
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
// game starts, anyone without the league's role comes out too, and players who take the game's hour off their
// availability are reported in the post. here: from members(). days: availability posts already read.
async function checkLineup(threadId, here, days) {
  const thread = await client.channels.fetch(threadId);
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

  const channelId = leagues[league].availability;
  if (!channelId) return;
  const evening = gameEvening(...Object.values(zonedParts(new Date(start), POLL_TIMEZONE)));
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
  await thread.send({
    content: '⚠️ ' + notAvailable.map(id => '<@' + id + '>').join(' ') + (notAvailable.length > 1 ? ' are' : ' is')
      + ' no longer marked available for ' + hourLabel + ' on [the availability post](<' + found.day.url + '>).',
    allowedMentions: { parse: [] },
  });
  console.log('Lineup ' + thread.name + ': ' + notAvailable.length + ' no longer available.');
}

// Applies a change that takes players out (removeLeavers), redraws the post and says so in it.
async function takeOut(thread, change) {
  const saved = store.lineup(thread.id);
  const result = saved && change(saved);
  if (!result) return;
  const updated = { ...saved, ...result.lineup };
  store.saveLineup(thread.id, updated);
  const starter = await thread.messages.fetch(thread.id);
  await starter.edit({ ...lineupMessage(updated), allowedMentions: { parse: [] } });
  await thread.send({ content: result.note, allowedMentions: { parse: [], users: updated.quiet ? [] : result.ping } });
  console.log('Lineup ' + thread.name + ': ' + result.note.replace(/<@\d+>/g, 'someone'));
}

// Reposts each lineup in its thread 5 to 10 minutes before the game (the check runs every 5 minutes), so it does
// not have to be found above the chat. Pings the players and subs, except on a test post.
async function remindLineups() {
  for (const threadId of store.liveLineups()) {
    const saved = store.lineup(threadId);
    const start = gameStart(saved);
    if (!reminderDue(saved, start, Date.now())) continue;
    try {
      const thread = await client.channels.fetch(threadId);
      const players = [...saved.spots, ...saved.subs].filter(Boolean);
      const unix = Math.floor(start / 1000);
      await thread.send({
        content: '⏰ **Game starts <t:' + unix + ':R>** (<t:' + unix + ':t>). The lineup:\n\n' + renderLineup(saved),
        allowedMentions: { parse: [], users: saved.quiet ? [] : players },
      });
      store.saveLineup(threadId, { ...store.lineup(threadId), reminded: start });
      console.log('Lineup ' + thread.name + ': reposted before the game.');
    } catch (error) {
      if (gone.has(error.code)) continue; // the post was deleted: the follower check drops it
      console.error('Could not repost lineup ' + threadId + ':', error.message);
    }
  }
}

// Everyone in the server: a Map of member ID to their role IDs.
async function members(pick = member => member.roles) {
  const here = new Map();
  let after = '0';
  for (;;) {
    const page = await client.rest.get(Routes.guildMembers(DISCORD_GUILD_ID), { query: new URLSearchParams({ limit: '1000', after }) });
    for (const member of page) here.set(member.user.id, pick(member));
    if (page.length < 1000) break;
    after = page.at(-1).user.id;
  }
  if (!here.size) throw new Error('Discord listed no members.'); // never treat everyone as gone on a bad answer
  return here;
}

// Takes people who have left the server off the player info list, and checks the lineups of games still to come.
// Run with the other checks every 5 minutes.
async function dropLeavers() {
  const players = store.players();
  const threads = store.liveLineups();
  if (!players.length && !threads.length) return;
  const here = await members();
  const days = new Map(); // availability posts read in this check, so each is read once
  for (const threadId of threads) {
    await checkLineup(threadId, here, days).catch(error => {
      if (!gone.has(error.code)) console.error('Lineup check for ' + threadId + ' failed:', error.message);
    });
  }
  const leavers = departed(players, here);
  for (const each of leavers) {
    store.dropPlayer(each.userId);
    console.log('Player info: took ' + each.activision + ' off the list (left the server).');
  }
  if (leavers.length) await refreshPlayerPanel();
}

// The copy button: pick lists of everyone on the list. Picking someone sends their info to copy (copyPlayer).
async function copyPicker(interaction) {
  const entries = store.players();
  if (!entries.length) return interaction.reply({ content: 'Nobody is on the list yet.', flags: MessageFlags.Ephemeral });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  // Players are listed by their name in the server: the bot keeps no member list, so it asks Discord.
  const named = await members(member => member.nick ?? member.user.global_name ?? member.user.username)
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
  const entry = store.player(userId);
  const quiet = { allowedMentions: { parse: [] }, flags: MessageFlags.Ephemeral | MessageFlags.SuppressEmbeds };
  if (!entry) return interaction.reply({ content: '<@' + userId + "> hasn't added their info yet.", ...quiet });
  const icons = Object.fromEntries(Object.entries(platformEmojis(true)).map(([platform, emoji]) => [platform, emoji.toString()]));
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
  store.savePlayer(forId ?? interaction.user.id, info);
  await interaction.reply({
    content: (forId ? 'Saved for <@' + forId + '>: `' : 'Saved: `') + info.activision + '` on ' + info.platform + (info.twitch ? ', streaming at twitch.tv/' + info.twitch : '') + '.',
    flags: MessageFlags.Ephemeral,
  });
  await refreshPlayerPanel();
}

async function playerInfo(interaction) {
  const reply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
  if (interaction.options.getSubcommand() === 'edit') {
    const member = interaction.options.getMember('player');
    if (!member) return reply('That person is not in the server.');
    return interaction.showModal(playerForm(store.player(member.id), platformEmojis(true), member));
  }
  if (interaction.options.getSubcommand() === 'remove') {
    const user = interaction.options.getUser('player');
    if (!store.dropPlayer(user.id)) return reply('<@' + user.id + '> is not on the list.');
    await refreshPlayerPanel();
    return reply('Took <@' + user.id + '> off the list.');
  }
  const channel = interaction.channel;
  const missing = channel.permissionsFor(interaction.guild.members.me)
    ?.missing([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks]) ?? [];
  if (missing.length) return reply('I need ' + missing.join(', ') + ' in this channel.');
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const old = panelPlace();
  await oneAtATime('player-panel', async () => {
    const ids = [];
    for (const message of await playerPanel()) ids.push((await channel.send({ ...message, content: message.content || null })).id);
    store.saveSetting('player_panel', channel.id + '/' + ids.join(','));
    for (const id of old?.messageIds ?? []) await deleteMessage(old.channelId, id).catch(() => {});
  });
  return interaction.editReply('Posted the player info list' + (old ? ' and removed the old one.' : '.'));
}

// Keeps the go-live list in step with player info: each Twitch channel a player gives is added, and one that came
// from player info goes when no player gives it any more (with its live post). Channels added with /twitch stay.
// Runs with the 5-minute checks and after each player info change.
const unknownLogins = new Set(); // logins Twitch has no channel for, so they are looked up once, not every check
function syncTwitch() {
  return oneAtATime('twitch-sync', async () => {
    if (!twitch || !TWITCH_CHANNEL_ID) return;
    const logins = store.players().map(each => each.twitch).filter(Boolean);
    const { add, drop } = planSync(store.streamers(), logins);
    for (const streamer of drop) {
      if (streamer.messageId) await deleteMessage(TWITCH_CHANNEL_ID, streamer.messageId);
      store.dropStreamer(streamer.userId);
      console.log('Twitch: removed ' + streamer.name + ' (no longer in player info).');
    }
    const lookup = add.filter(login => !unknownLogins.has(login)).slice(0, 100 - store.streamers().length);
    if (!lookup.length) return;
    const found = await twitch.users(lookup);
    for (const user of found) {
      store.syncStreamer({ userId: user.id, login: user.login, name: user.display_name, avatar: user.profile_image_url });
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

// Posts in TWITCH_CHANNEL_ID when a listed streamer goes live, redraws the post when the title or game changes
// (and every 10 minutes, for a fresh preview), and deletes it a few minutes after the stream ends. Run every minute.
let checkingLive = null;
const liveFailures = new Set(); // streamers whose post keeps failing, so it is logged once, not every minute
function checkLive() {
  checkingLive ??= updateLive().finally(() => { checkingLive = null; });
  return checkingLive;
}
async function updateLive() {
  if (!twitch || !TWITCH_CHANNEL_ID) return;
  const streamers = store.streamers();
  if (!streamers.length) return;
  const now = Date.now();
  const actions = planLive(streamers, await twitch.streams(streamers.map(each => each.userId)), now);
  if (!actions.length) return;
  const channel = await client.channels.fetch(TWITCH_CHANNEL_ID);
  const me = await channel.guild.members.fetchMe();
  const can = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  if (!channel.permissionsFor(me).has(can)) {
    throw new Error('The bot needs View Channel, Send Messages and Embed Links in <#' + TWITCH_CHANNEL_ID + '>.');
  }
  for (const { type, streamer, stream } of actions) {
    const keep = { messageId: streamer.messageId, streamId: streamer.streamId, shown: streamer.shown };
    try {
      if (type === 'post') {
        if (streamer.messageId) await deleteMessage(channel.id, streamer.messageId); // from an earlier stream
        const role = await findRole(channel.guild, TWITCH_ROLE).catch(() => null);
        const message = liveMessage(streamer, stream);
        const sent = await channel.send({
          ...message,
          content: (role ? '<@&' + role.id + '> ' : '') + message.content,
          allowedMentions: { roles: role ? [role.id] : [] },
        });
        store.setLive(streamer.userId, { messageId: sent.id, streamId: stream.id, shown: shownKey(stream, now) });
        console.log(streamer.name + ' went live: posted.');
      } else if (type === 'edit') {
        const { content, ...rest } = liveMessage(streamer, stream);
        try {
          await channel.messages.edit(streamer.messageId, rest); // the content, with any role ping, stays as sent
          store.setLive(streamer.userId, { ...keep, shown: shownKey(stream, now) });
        } catch (error) {
          if (!gone.has(error.code)) throw error;
          store.setLive(streamer.userId, { ...keep, messageId: null }); // deleted by hand: leave it gone
        }
      } else if (type === 'missing') {
        store.setLive(streamer.userId, { ...keep, offlineSince: now });
      } else if (type === 'back') {
        store.setLive(streamer.userId, keep);
      } else if (type === 'end') {
        await deleteMessage(channel.id, streamer.messageId);
        store.setLive(streamer.userId, { streamId: streamer.streamId });
        console.log(streamer.name + ' went offline: post removed.');
      }
      liveFailures.delete(streamer.userId);
    } catch (error) {
      if (!liveFailures.has(streamer.userId)) console.error('Twitch post for ' + streamer.name + ' (' + type + ') failed:', error.message);
      liveFailures.add(streamer.userId); // tried again next minute
    }
  }
}

// Posts new Modern Warfare multiplayer patch notes from callofduty.com in PATCHNOTES_CHANNEL_ID. Run every 30 minutes.
// Reads the two newest Modern Warfare pages: the current season's, where dated updates are added, and a new one.
async function checkPatchNotes() {
  const get = async url => {
    const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NOX-patch-notes)' } });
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
  store.markPatchNotes(posts.slice(0, -3).map(post => post.key));
  const channel = await client.channels.fetch(PATCHNOTES_CHANNEL_ID);
  const me = await channel.guild.members.fetchMe();
  const can = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];
  if (!channel.permissionsFor(me).has(can)) {
    throw new Error('The bot needs View Channel, Send Messages and Embed Links in <#' + PATCHNOTES_CHANNEL_ID + '>.');
  }
  const role = await findRole(channel.guild, PATCHNOTES_ROLE).catch(() => null);
  for (const { key, path, page, update } of sending) {
    const message = update ? updateMessage(path, page, update) : pageMessage(path, page);
    await channel.send({
      ...message,
      content: (role ? '<@&' + role.id + '> ' : '') + message.content,
      allowedMentions: { roles: role ? [role.id] : [] },
    });
    store.markPatchNotes([key]);
    console.log('Patch notes posted: ' + page.title + (update ? ', ' + (update.date ?? 'notes') : '') + '.');
  }
}

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

// Tickets. A member presses Open a ticket on the panel, types their question or issue, and gets a private thread in the
// panel's channel with every leader added and pinged. A leader presses I've got this so the others know, and
// either side closes it (locked and archived, never deleted). What members type is never stored or logged.
// Open tickets are kept as settings 'ticket:<member>' = thread and 'ticket-thread:<thread>' = member.
const ticketNeeds = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.CreatePrivateThreads,
  PermissionFlagsBits.SendMessagesInThreads, PermissionFlagsBits.ManageThreads];

// The leader roles the server has: [Role].
async function leaderRoleList(guild) {
  const found = [];
  for (const setting of leaderRoles) {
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
  if (missing.length) return reply('I need ' + missing.join(', ') + ' in this channel.');
  const everyone = channel.permissionsFor(interaction.guild.roles.everyone);
  const roles = await leaderRoleList(interaction.guild);
  const button = new ButtonBuilder().setCustomId('ticket:open').setLabel('Open a ticket').setEmoji('🎫').setStyle(ButtonStyle.Primary);
  await channel.send({ content: panelText(roles.map(role => role.name).join(' or ') || 'leaders'),
    components: [new ActionRowBuilder().addComponents(button)] });
  return reply('Posted the ticket button.' + (everyone.has(PermissionFlagsBits.SendMessagesInThreads) ? ''
    : '\n⚠️ @everyone cannot Send Messages in Threads here, so members will not be able to answer in their tickets.'));
}

function ticketForm() {
  const text = new TextInputBuilder().setCustomId('text').setStyle(TextInputStyle.Paragraph).setRequired(true)
    .setMaxLength(ticketTextLimit).setPlaceholder('Your question or issue. It goes to the leaders in a private thread.');
  return new ModalBuilder().setCustomId('ticket:form').setTitle('Open a ticket').addLabelComponents(
    new LabelBuilder().setLabel('What do you need?').setTextInputComponent(text));
}

// The member's ticket that is still open, or null (it was closed, or deleted by hand).
async function openTicket(userId) {
  const threadId = store.setting('ticket:' + userId);
  if (!threadId) return null;
  const thread = await client.channels.fetch(threadId).catch(error => {
    if (gone.has(error.code)) return null;
    throw error;
  });
  if (thread?.isThread() && !thread.locked) return thread;
  forgetTicket(userId, threadId);
  return null;
}

function forgetTicket(userId, threadId) {
  store.dropSetting('ticket:' + userId);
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
  const existing = await openTicket(user.id);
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
    leaders = await members().then(here => [...here.entries()].filter(([id, has]) => id !== user.id && has.some(role => ids.has(role))),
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
  store.saveSetting('ticket:' + user.id, thread.id); // only once the leaders have it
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
  if (owner) forgetTicket(owner, thread.id);
  await thread.setLocked(true);
  await thread.setArchived(true);
  console.log('Ticket ' + thread.id + ' closed by ' + interaction.user.id + '.');
}

// Only members with one of the leader roles (LEADER_ROLE: IDs or names, comma-separated) or Administrator may use the bot.
// IDs by default, so renaming a role does not lock its members out.
// A role in the list that the server does not have is skipped.
const leaderRoles = LEADER_ROLE.split(',').map(each => each.trim()).filter(Boolean);
// Roles that may be in any league's lineups besides the league's own role: R6, the random 6th.
const extraLineupRoles = LINEUP_ROLES.split(',').map(each => each.trim()).filter(Boolean);
async function isLeader(interaction) {
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  const roles = interaction.member?.roles;
  for (const setting of leaderRoles) {
    const role = await findRole(interaction.guild, setting).catch(() => null);
    if (role && (Array.isArray(roles) ? roles.includes(role.id) : roles?.cache.has(role.id))) return true;
  }
  return false;
}

client.on(Events.InteractionCreate, interaction => {
  if (interaction.guildId !== DISCORD_GUILD_ID) return;
  let run;
  let label;
  if (interaction.isButton() && interaction.customId.startsWith('lineup:')) {
    // Anyone can take an open spot or drop out themselves; changing others is /lineup, for leaders.
    label = 'Lineup button';
    run = () => lineupButton(interaction);
  } else if (interaction.isButton() && interaction.customId === 'player:edit') {
    label = 'Player info button';
    // The emojis from the cache: the form has to open within 3 seconds, so no lookup first.
    run = () => interaction.showModal(playerForm(store.player(interaction.user.id), platformEmojis(true)));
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
  } else if (interaction.isChatInputCommand()) {
    const action = { availability: post, game, lineup, playerinfo: playerInfo, tickets, twitch: twitchSetup }[interaction.commandName];
    if (!action) return;
    label = '/' + interaction.commandName;
    run = async () => {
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

client.once(Events.ClientReady, async ready => {
  try {
    // Replaces the server's whole command list, so commands from older versions disappear.
    await client.rest.put(Routes.applicationGuildCommands(ready.application.id, DISCORD_GUILD_ID), {
      body: [availabilityCommand.toJSON(), gameCommand.toJSON(), lineupCommand.toJSON(), playerInfoCommand.toJSON(), ticketsCommand.toJSON(),
        twitchCommand.toJSON(), playerInfoUserCommand.toJSON(), playerInfoMessageCommand.toJSON()],
    });
    console.log(`Ready as ${ready.user.tag}. Commands: /availability, /game, /lineup, /playerinfo, /tickets, /twitch, and Player info under Apps.`);
    // Redrawn at start, so a list posted by an older version gets its current buttons.
    refreshPlayerPanel().catch(error => console.error('Could not redraw the player info list:', error.message));
    const check = async () => {
      await sweep().catch(error => console.error('Follower check failed:', error));
      await rotate().catch(error => console.error('Availability rotation failed:', error));
      await dropLeavers().catch(error => console.error('Leaver check failed:', error));
      await remindLineups().catch(error => console.error('Lineup repost failed:', error));
      await syncTwitch().catch(error => console.error('Twitch sync failed:', error.message));
    };
    check();
    setInterval(check, 5 * 60000);
    if (PATCHNOTES_CHANNEL_ID) {
      let failing = false; // log a run of failures once, not every check
      const notes = () => checkPatchNotes().then(() => { failing = false; }, error => {
        if (!failing) console.error('Patch notes check failed:', error.message);
        failing = true;
      });
      notes();
      setInterval(notes, 30 * 60000);
    }
    if (twitch && TWITCH_CHANNEL_ID) {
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

await client.login(DISCORD_TOKEN);
