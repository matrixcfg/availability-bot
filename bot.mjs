import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client, Events, GatewayIntentBits,
  GuildScheduledEventEntityType, GuildScheduledEventPrivacyLevel, MessageFlags, PermissionFlagsBits, Routes,
  SlashCommandBuilder,
} from 'discord.js';
import { addPlayer, newLineup, openSpots, removePlayer, renderLineup, swapPlayers } from './lineup.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';
import { emojiSlot, gameTitle, googleCalendarUrl, icsEvent, mentionsDate, pickLineup, resolveGame, slotIndex, teamSizes, timeLabel, zoneLabel } from './game.mjs';
import { openStore } from './store.mjs';
import { heading, planDays, rangeText, readHeading, resolveDays, today } from './week.mjs';

const {
  DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York', SLOT_EMOJIS, TEAM_NAME = 'NØX',
  CBL_FORUM_ID, CBL_ROLE, CBL_AVAILABILITY_ID, PXL_FORUM_ID, PXL_ROLE, PXL_AVAILABILITY_ID, DATA_DIR = 'data',
  LEADER_ROLE = 'Leaders',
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
const hour = 3600000;
const gameLength = 2 * hour; // how long the Discord event says a game lasts
const unfollowAfter = 4 * hour; // after the start time, everyone is removed from the lineup post

mkdirSync(DATA_DIR, { recursive: true });
const store = openStore(join(DATA_DIR, 'bot.db'));

const availabilityCommand = new SlashCommandBuilder()
  .setName('availability')
  .setDescription('Post availability days here (the coming week unless you give dates). Days already up are kept.')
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
  .addSubcommand(sub => sub.setName('remove').setDescription('Take someone out; the first sub moves up, or the spot opens')
    .addUserOption(option => option.setName('player').setDescription('Who to take out').setRequired(true)))
  .addSubcommand(sub => sub.setName('swap').setDescription('Replace a starter with someone else in the same spot')
    .addUserOption(option => option.setName('out').setDescription('The starter coming out').setRequired(true))
    .addUserOption(option => option.setName('in').setDescription('Who goes in').setRequired(true)));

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

  // The channel keeps one set of day posts: days already up stay (with their reactions), only missing days
  // are posted, and the bot's posts for days that have passed are removed. The bot's own posts are found
  // by their text, so posts made before it worked this way are handled too.
  const first = today(POLL_TIMEZONE);
  const mine = [...(await channel.messages.fetch({ limit: 100 })).values()]
    .filter(message => message.author.id === client.user.id);
  const dayPosts = mine.map(message => ({ message, day: readHeading(message.content, first) })).filter(each => each.day);
  const closings = mine.filter(message => message.content.includes(closingText));
  const plan = planDays(dayPosts.map(each => each.day), days, first);
  if (!plan.post.length) return interaction.editReply(rangeText(days) + ' is already up in this channel.');

  // Headings first, then the reactions, and the ping last so nobody is called to a half-built post.
  const messages = [];
  for (const day of plan.post) messages.push(await channel.send('## ' + heading(day)));
  for (const message of messages) {
    for (const emoji of emojis) await message.react(emoji);
  }
  // The closing line moves to the bottom and names every day now up.
  await channel.send({
    content: (role ? '<@&' + role.id + '>\n' : '') + 'Availability is up for ' + rangeText(plan.days) + ' ' + closingText,
    allowedMentions: { parse: [], roles: role ? [role.id] : [] },
  });
  const stale = [...closings, ...dayPosts.filter(each => each.day < first).map(each => each.message)];
  for (const message of stale) {
    await message.delete().catch(error => console.error('Could not remove an old availability post:', error.message));
  }
  const kept = dayPosts.filter(each => each.day >= first).map(each => each.day);
  const early = kept.length && plan.post.some(day => day < Math.max(...kept))
    ? ' Some new days come before days already up, so they are out of date order.' : '';
  return interaction.editReply('Posted ' + plan.post.map(heading).join(', ') + '.'
    + (plan.remove.length ? ' Removed ' + plan.remove.length + ' day' + (plan.remove.length === 1 ? '' : 's') + ' that had passed.' : '')
    + early);
}

// The end of the closing line under the day posts; also how the bot finds its old closing lines.
const closingText = 'so put reacts in!!';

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
async function availablePlayers(guild, channelId, date, minutes, size) {
  const none = source => ({ picked: [], source });
  if (!channelId) return none(null);
  const index = slotIndex(minutes);
  if (index === null) return none('Availability covers 7pm to midnight, so nobody was picked for ' + timeLabel(minutes));
  try {
    // The configured SLOT_EMOJIS are known for certain; any other reaction is read from the emoji itself (emojiSlot).
    const plain = text => (text ?? '').replace(/️/g, '');
    const configured = new Map((await reactions(guild).catch(() => []))
      .map((emoji, slot) => [typeof emoji === 'string' ? plain(emoji) : emoji.id, slot]));
    const slotOf = emoji => configured.get(emoji.id ?? plain(emoji.name)) ?? emojiSlot(emoji);

    // The day's post can be the bot's or anyone's: the newest message that names the date as M/D
    // and has at least one hour reaction.
    const channel = await guild.channels.fetch(channelId);
    const messages = [...(await channel.messages.fetch({ limit: 100 })).values()]
      .sort((a, b) => b.createdTimestamp - a.createdTimestamp);
    const day = messages.find(message => mentionsDate(message.content, date)
      && message.reactions.cache.some(reaction => slotOf(reaction.emoji) !== null && slotOf(reaction.emoji) < 6));
    if (!day) {
      // Without the Message Content intent, Discord hides the text of other people's messages from the bot.
      const hidden = messages.some(message => !message.author.bot && !message.content && !message.embeds.length
        && !message.attachments.size && !message.stickers.size);
      return none('No availability post for ' + heading(date) + ' in <#' + channelId + '>'
        + (hidden ? ' (the bot cannot read members\' posts: turn on Message Content Intent)' : ''));
    }
    // Everyone who reacted with any emoji for the slot. Never a bot: the bot seeds its own posts' reactions.
    const who = async slot => {
      const ids = new Set();
      for (const reaction of day.reactions.cache.values()) {
        if (slotOf(reaction.emoji) !== slot) continue;
        const users = await reaction.users.fetch();
        for (const user of users.values()) if (!user.bot && user.id !== client.user.id) ids.add(user.id);
      }
      return ids;
    };
    const out = await who(6);
    const players = [...await who(index)].filter(id => !out.has(id));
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
  const { picked, source } = await availablePlayers(guild, availability, when.date, when.minutes, size);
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
  return interaction.editReply('Scheduled: [' + title + '](' + post.url + ') with an [event](' + event.url + ').' + warning);
}

// The lineup post's message: the saved top and bottom around the current lineup, with the buttons under it.
// Take open spot only shows while a spot is open; Drop out is always there.
function lineupMessage(saved) {
  const buttons = [
    openSpots(saved) ? new ButtonBuilder().setCustomId('lineup:take').setLabel('Take open spot').setStyle(ButtonStyle.Success) : null,
    new ButtonBuilder().setCustomId('lineup:drop').setLabel('Drop out').setStyle(ButtonStyle.Secondary),
  ].filter(Boolean);
  return {
    content: [saved.head, '', renderLineup(saved), '', saved.foot].join('\n'),
    components: [new ActionRowBuilder().addComponents(buttons)],
  };
}

// Applies a lineup change to a post: saves it, redraws the post, and says what changed in the thread.
// change(lineup) returns { lineup, note, ping } or throws an Error with a message for the member.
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
  return interaction.reply({
    content: result.note,
    allowedMentions: { parse: [], users: updated.quiet ? [] : result.ping },
  });
}

// The buttons under a lineup post. Anyone can use them for themselves.
function lineupButton(interaction) {
  const id = interaction.user.id;
  if (interaction.customId === 'lineup:take') return changeLineup(interaction, lineup => addPlayer(lineup, id));
  if (interaction.customId === 'lineup:drop') return changeLineup(interaction, lineup => removePlayer(lineup, id));
}

// /lineup add, remove and swap: a leader changing the lineup of the post they run it in.
function lineup(interaction) {
  const player = name => interaction.options.getUser(name, true);
  const sub = interaction.options.getSubcommand();
  for (const name of sub === 'swap' ? ['out', 'in'] : ['player']) {
    if (player(name).bot) return interaction.reply({ content: 'Bots cannot be in a lineup.', flags: MessageFlags.Ephemeral });
  }
  if (sub === 'add') return changeLineup(interaction, saved => addPlayer(saved, player('player').id));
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

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

// Only members with the leader role (or Administrator) may use the bot.
async function isLeader(interaction) {
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  const role = await findRole(interaction.guild, LEADER_ROLE);
  const roles = interaction.member?.roles;
  return Array.isArray(roles) ? roles.includes(role.id) : Boolean(roles?.cache.has(role.id));
}

client.on(Events.InteractionCreate, interaction => {
  if (interaction.guildId !== DISCORD_GUILD_ID) return;
  let run;
  let label;
  if (interaction.isButton() && interaction.customId.startsWith('lineup:')) {
    // Anyone can take an open spot or drop out themselves; changing others is /lineup, for leaders.
    label = 'Lineup button';
    run = () => lineupButton(interaction);
  } else if (interaction.isChatInputCommand()) {
    const action = { availability: post, game, lineup }[interaction.commandName];
    if (!action) return;
    label = '/' + interaction.commandName;
    run = async () => {
      if (!await isLeader(interaction)) {
        return interaction.reply({ content: 'Only ' + LEADER_ROLE + ' can use this.', flags: MessageFlags.Ephemeral });
      }
      return action(interaction);
    };
  } else {
    return;
  }
  run().catch(error => {
    console.error(label + ' failed:', error);
    const content = 'That did not finish: ' + error.message;
    (interaction.deferred ? interaction.editReply(content) : interaction.reply({ content, flags: MessageFlags.Ephemeral }))
      .catch(replyError => console.error('Could not report the failure:', replyError.message));
  });
});

client.once(Events.ClientReady, async ready => {
  try {
    // Replaces the server's whole command list, so commands from older versions disappear.
    await client.rest.put(Routes.applicationGuildCommands(ready.application.id, DISCORD_GUILD_ID), {
      body: [availabilityCommand.toJSON(), gameCommand.toJSON(), lineupCommand.toJSON()],
    });
    console.log(`Ready as ${ready.user.tag}. Commands: /availability, /game, /lineup.`);
    const check = () => sweep().catch(error => console.error('Follower check failed:', error));
    check();
    setInterval(check, 5 * 60000);
  } catch (error) {
    console.error('Command registration failed:', error);
    client.destroy();
    process.exitCode = 1;
  }
});

await client.login(DISCORD_TOKEN);
