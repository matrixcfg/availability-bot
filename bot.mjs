import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Client, Events,
  GatewayIntentBits, MessageFlags, PermissionFlagsBits, Routes, SlashCommandBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { boardContent, dayLabel, openStore, slots, tally, unavailable, weekStart } from './availability.mjs';

const { DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York',
  AVAILABILITY_DB = './data/availability.sqlite' } = process.env;
if (!DISCORD_TOKEN || !/^\d{17,20}$/.test(DISCORD_GUILD_ID ?? '')) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_GUILD_ID in .env.');
}
new Intl.DateTimeFormat('en-US', { timeZone: POLL_TIMEZONE });
mkdirSync(dirname(AVAILABILITY_DB), { recursive: true });
const store = openStore(AVAILABILITY_DB);
const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

const weekOption = option => option.setName('week').setDescription('Monday date (YYYY-MM-DD)');
const command = new SlashCommandBuilder()
  .setName('availability')
  .setDescription('Post weekly availability or look up the results')
  .addSubcommand(sub => sub.setName('post').setDescription('Post or refresh the weekly availability board')
    .addStringOption(weekOption)
    .addRoleOption(option => option.setName('ping').setDescription('Role to notify when the board is first posted')))
  .addSubcommand(sub => sub.setName('results').setDescription('See the best slots or look up one day')
    .addStringOption(weekOption)
    .addIntegerOption(option => option.setName('day').setDescription('Show the people available on this day')
      .addChoices(...Array.from({ length: 7 }, (_, day) => ({
        name: dayLabel('2026-11-23', day).split(' ')[0], value: day,
      })))));

const pending = new Map();
async function inChannel(channel, action) {
  const next = (pending.get(channel) ?? Promise.resolve()).catch(() => {}).then(action);
  pending.set(channel, next);
  try {
    return await next;
  } finally {
    if (pending.get(channel) === next) pending.delete(channel);
  }
}

function rows(poll, day, counts) {
  const buttons = [...slots, '❌'].map((label, slot) => new ButtonBuilder()
    .setCustomId(`avail:${poll}:${day}:${slot}`)
    .setLabel(`${label} · ${counts[slot].length}`)
    .setStyle(slot === unavailable ? ButtonStyle.Danger : ButtonStyle.Secondary));
  return [
    new ActionRowBuilder().addComponents(buttons.slice(0, 4)),
    new ActionRowBuilder().addComponents(buttons.slice(4)),
  ];
}

function daySelectRow(poll, customId, placeholder) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(placeholder)
    .addOptions(...Array.from({ length: 7 }, (_, day) => ({
      label: dayLabel(poll.week, day), value: String(day),
    })));
  return new ActionRowBuilder().addComponents(menu);
}

function boardComponents(poll) {
  const roster = new ButtonBuilder()
    .setCustomId('avail-roster-open:' + poll.id)
    .setLabel("See who's available")
    .setStyle(ButtonStyle.Primary);
  return [
    new ActionRowBuilder().addComponents(roster),
    daySelectRow(poll, 'avail-day:' + poll.id, 'Choose a day to set your availability'),
  ];
}

function dayEditor(poll, day, user, votes, warning = '') {
  const selections = new Set(votes.filter(vote => vote.day === day && vote.user === user)
    .map(vote => vote.slot));
  const labels = [...slots, 'Unavailable'];
  const buttons = labels.map((label, slot) => new ButtonBuilder()
    .setCustomId('avail-edit:' + poll.id + ':' + day + ':' + slot + ':' + user)
    .setLabel(selections.has(slot) ? '✓ ' + label : label)
    .setStyle(selections.has(slot) ? ButtonStyle.Success : ButtonStyle.Secondary));
  const selected = labels.filter((_, slot) => selections.has(slot));
  return {
    content: [
      '**' + dayLabel(poll.week, day) + '** · ' + poll.timezone,
      'Pick every time you can make. Tap again to clear it.',
      'Your availability: ' + (selected.join(', ') || 'No selection'),
      warning,
    ].filter(Boolean).join('\n'),
    components: [
      new ActionRowBuilder().addComponents(buttons.slice(0, 3)),
      new ActionRowBuilder().addComponents(buttons.slice(3, 6)),
      new ActionRowBuilder().addComponents(buttons[unavailable]),
    ],
  };
}

async function refreshBoard(channel, poll, votes) {
  const message = await channel.messages.fetch(store.board(poll.id));
  const roleLine = /^<@&\d+>\n/.exec(message.content)?.[0] || '';
  return message.edit({
    content: roleLine + boardContent(poll, votes),
    components: boardComponents(poll),
  });
}

async function post(interaction, week) {
  const role = interaction.options.getRole('ping');
  if (role && !role.mentionable && !interaction.memberPermissions.has(PermissionFlagsBits.MentionEveryone)) {
    return 'You need Mention Everyone to ping a role that is not mentionable.';
  }
  if (role && !role.mentionable && !interaction.appPermissions?.has(PermissionFlagsBits.MentionEveryone)) {
    return 'The bot needs Mention Everyone to ping this role.';
  }
  const channel = interaction.channel;
  const poll = store.create(channel.id, week, POLL_TIMEZONE);
  const votes = store.votes(poll.id);
  const existing = store.board(poll.id);
  let message;
  if (existing) {
    try {
      message = await refreshBoard(channel, poll, votes);
    } catch (error) {
      if (error.code !== 10008) throw error; // Discord Unknown Message
    }
  }
  if (!message) {
    const ping = !existing && role;
    message = await channel.send({
      content: (ping ? '<@&' + role.id + '>\n' : '') + boardContent(poll, votes),
      components: boardComponents(poll),
      allowedMentions: { parse: [], roles: ping ? [role.id] : [] },
    });
    store.saveBoard(poll.id, message.id);
  }
  return 'Week of ' + week + ' is ready. [Open the board](' + message.url + ').';
}

async function results(interaction, poll, day) {
  if (!poll) return interaction.editReply('No matching weekly poll has been posted in this channel.');
  const allVotes = store.votes(poll.id);
  const days = tally(allVotes);
  if (day === null) {
    const best = days.flatMap((times, day) => slots.map((time, slot) => ({
      day, time, count: times[slot].length,
    }))).filter(slot => slot.count > 0).sort((a, b) => b.count - a.count);
    const total = new Set(allVotes.map(vote => vote.user)).size;
    const lines = best.slice(0, 10).map(({ day, time, count }) =>
      `• ${dayLabel(poll.week, day)} at ${time} — **${count}**`);
    return interaction.editReply([
      `**Week of ${poll.week} · ${poll.timezone}**`,
      `${total} people responded.`,
      lines.length ? '**Top slots**\n' + lines.join('\n') : 'No available slots have been selected yet.',
      'Choose a day in `/availability results` to see who is available.',
    ].join('\n'));
  }
  const header = `**${dayLabel(poll.week, day)} · ${poll.timezone}**`;
  const labels = [...slots, 'Unavailable'];
  const lines = days[day].map((users, slot) =>
    `**${labels[slot]} (${users.length})** · ${users.map(id => `<@${id}>`).join(', ') || '—'}`);
  const content = [header, ...lines].join('\n');
  if (content.length <= 2000) return interaction.editReply(content);

  const pages = [header];
  for (const [slot, users] of days[day].entries()) {
    pages.push(`**${labels[slot]} (${users.length})**`);
    for (let start = 0; start < users.length; start += 65) {
      pages.push(users.slice(start, start + 65).map(id => '<@' + id + '>').join(', '));
    }
  }
  const chunks = [''];
  for (const line of pages) {
    const last = chunks.length - 1;
    const combined = chunks[last] ? chunks[last] + '\n' + line : line;
    if (combined.length > 1900) chunks.push(line);
    else chunks[last] = combined;
  }
  const [first, ...rest] = chunks;
  await interaction.editReply(first);
  for (const chunk of rest) {
    await interaction.followUp({ content: chunk, flags: MessageFlags.Ephemeral });
  }
}

async function handle(interaction) {
  if (interaction.guildId !== DISCORD_GUILD_ID) return;
  const isCommand = interaction.isChatInputCommand() && interaction.commandName === 'availability';
  const match = interaction.isButton() && /^avail:(\d+):([0-6]):([0-6])$/.exec(interaction.customId);
  const dayMenu = interaction.isStringSelectMenu() && /^avail-day:(\d+)$/.exec(interaction.customId);
  const editor = interaction.isButton() &&
    /^avail-edit:(\d+):([0-6]):([0-6]):(\d+)$/.exec(interaction.customId);
  const rosterButton = interaction.isButton() && /^avail-roster-open:(\d+)$/.exec(interaction.customId);
  const rosterMenu = interaction.isStringSelectMenu() && /^avail-roster-day:(\d+):(\d+)$/.exec(interaction.customId);
  if (!isCommand && !match && !dayMenu && !editor && !rosterButton && !rosterMenu) return;

  if (rosterButton || rosterMenu) {
    const poll = store.poll(Number((rosterButton || rosterMenu)[1]));
    const messageId = poll && store.board(poll.id);
    if (poll?.channel !== interaction.channelId || !messageId ||
        (rosterButton && messageId !== interaction.message.id) ||
        (rosterMenu && rosterMenu[2] !== interaction.user.id)) {
      return interaction.reply({ content: 'This availability control is no longer active.', flags: MessageFlags.Ephemeral });
    }
    if (rosterButton) {
      return interaction.reply({
        content: '**Who is available?** Choose a date to see names grouped by time.',
        components: [daySelectRow(poll, 'avail-roster-day:' + poll.id + ':' + interaction.user.id,
          'Choose a date to see results')],
        flags: MessageFlags.Ephemeral,
      });
    }
    if (!/^[0-6]$/.test(interaction.values[0])) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    return results(interaction, poll, Number(interaction.values[0]));
  }

  if (dayMenu || editor) {
    const poll = store.poll(Number((dayMenu || editor)[1]));
    const user = interaction.user.id;
    if (poll?.channel !== interaction.channelId || !store.board(poll.id) ||
        (dayMenu && store.board(poll.id) !== interaction.message.id) ||
        (editor && editor[4] !== user)) {
      return interaction.reply({ content: 'This availability control is no longer active.', flags: MessageFlags.Ephemeral });
    }
    if (dayMenu) {
      if (!/^[0-6]$/.test(interaction.values[0])) return;
      const day = Number(interaction.values[0]);
      return interaction.reply({
        ...dayEditor(poll, day, user, store.votes(poll.id)), flags: MessageFlags.Ephemeral,
      });
    }

    const day = Number(editor[2]);
    const slot = Number(editor[3]);
    await interaction.deferUpdate();
    return inChannel(interaction.channelId, async () => {
      store.toggle(poll.id, day, user, slot);
      const votes = store.votes(poll.id);
      let warning = '';
      try {
        await refreshBoard(interaction.channel, poll, votes);
      } catch (error) {
        console.error('Vote saved, board refresh failed:', error);
        warning = 'Saved. The public board could not refresh.';
      }
      return interaction.editReply(dayEditor(poll, day, user, votes, warning));
    });
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  if (match) {
    const [pollId, day, slot] = match.slice(1).map(Number);
    return inChannel(interaction.channelId, async () => {
      const poll = store.poll(pollId);
      if (poll?.channel !== interaction.channelId ||
          store.message(pollId, day) !== interaction.message.id) {
        return interaction.editReply('This poll message is no longer active.');
      }
      const added = store.toggle(pollId, day, interaction.user.id, slot);
      const label = slot === unavailable ? 'Unavailable all day' : slots[slot];
      const confirmation = `${added ? 'Selected' : 'Cleared'} **${label}** for ${dayLabel(poll.week, day)}.`;
      try {
        const votes = store.votes(pollId);
        await interaction.message.edit({ components: rows(pollId, day, tally(votes)[day]) });
        if (store.board(pollId)) await refreshBoard(interaction.channel, poll, votes);
      } catch (error) {
        console.error('Vote saved, message refresh failed:', error);
        return interaction.editReply(confirmation + ' The public counts could not refresh. Results have your vote.');
      }
      return interaction.editReply(confirmation);
    });
  }

  const sub = interaction.options.getSubcommand();
  if (sub === 'post' && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
    return interaction.editReply('Posting weekly polls requires Manage Messages.');
  }
  const input = interaction.options.getString('week');
  let week;
  if (input || sub === 'post') {
    try {
      week = weekStart(input, POLL_TIMEZONE);
    } catch (error) {
      return interaction.editReply(error.message);
    }
  }
  if (sub === 'post') {
    if (!interaction.channel?.isTextBased() || interaction.channel.isThread()) {
      return interaction.editReply('Run this in a server text channel.');
    }
    return inChannel(interaction.channelId, async () => interaction.editReply(await post(interaction, week)));
  }
  const poll = week ? store.find(interaction.channelId, week) : store.latest(interaction.channelId);
  return results(interaction, poll, interaction.options.getInteger('day'));
}

client.on(Events.InteractionCreate, interaction => {
  handle(interaction).catch(async error => {
    console.error('Interaction failed:', error);
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply('The action could not finish. You can rerun the post command to refresh the board.')
        .catch(replyError => console.error('Failed to report interaction error:', replyError.message));
    }
  });
});

client.once(Events.ClientReady, async ready => {
  try {
    await client.rest.post(Routes.applicationGuildCommands(ready.application.id, DISCORD_GUILD_ID), {
      body: command.toJSON(),
    });
    console.log(`Ready as ${ready.user.tag}. Registered /availability for guild ${DISCORD_GUILD_ID}.`);
  } catch (error) {
    console.error('Command registration failed:', error);
    client.destroy();
    process.exitCode = 1;
  }
});

await client.login(DISCORD_TOKEN);
