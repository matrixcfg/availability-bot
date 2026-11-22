import { fileURLToPath } from 'node:url';
import {
  Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits, Routes, SlashCommandBuilder,
} from 'discord.js';
import { hours } from './card.mjs';
import { openStore } from './store.mjs';
import { picker, weekCard } from './views.mjs';
import { weekStart } from './week.mjs';

const { DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York' } = process.env;
if (!DISCORD_TOKEN || !/^\d{17,20}$/.test(DISCORD_GUILD_ID ?? '')) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_GUILD_ID in .env.');
}
new Intl.DateTimeFormat('en-US', { timeZone: POLL_TIMEZONE }); // fail at startup on a bad timezone

const store = openStore(fileURLToPath(new URL('./data/availability.json', import.meta.url)));
const ephemeral = content => ({ content, flags: MessageFlags.Ephemeral });

const command = new SlashCommandBuilder()
  .setName('availability')
  .setDescription("Post this week's availability card in this channel")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addRoleOption(option => option.setName('ping').setDescription('Role to notify'));

const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

// /availability: post the card for the week.
async function post(interaction) {
  const channel = interaction.channel;
  if (!channel?.isSendable() || !interaction.appPermissions.has(needed)) {
    return interaction.reply(ephemeral('The bot needs View Channel, Send Messages and Embed Links here.'));
  }
  const role = interaction.options.getRole('ping');
  if (role && !role.mentionable && !interaction.memberPermissions.has(PermissionFlagsBits.MentionEveryone)) {
    return interaction.reply(ephemeral('You need Mention Everyone to ping a role that is not mentionable.'));
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const monday = weekStart(POLL_TIMEZONE).toISOString().slice(0, 10);
  const message = await channel.send({
    content: role ? '<@&' + role.id + '>' : undefined,
    ...weekCard({ monday, votes: {} }),
    allowedMentions: { parse: [], roles: role ? [role.id] : [] },
  });
  store.create(message.id, monday);
  return interaction.editReply('Availability posted.');
}

// "Your availability" on the card: open the private picker.
async function open(interaction) {
  const poll = store.get(interaction.message.id);
  if (!poll) return interaction.reply(ephemeral('This card is no longer taking answers.'));
  const view = picker(interaction.message.id, poll, interaction.user.id);
  return interaction.reply({ ...view, flags: view.flags | MessageFlags.Ephemeral });
}

// A change in the picker: save it, redraw the picker, then refresh the card.
async function answer(interaction) {
  const [kind, pollId, dayText] = interaction.customId.split(':');
  const poll = store.get(pollId);
  if (!poll) return interaction.reply(ephemeral('This card is no longer taking answers.'));
  const day = Number(dayText);
  const user = interaction.user.id;
  let choice;
  if (kind === 'out') choice = poll.votes[user]?.[day] === 'out' ? null : 'out';
  else {
    choice = interaction.values.map(Number).filter(hour => hour in hours).sort();
    if (!choice.length) choice = null;
  }
  store.answer(pollId, user, day, choice);
  await interaction.update(picker(pollId, poll, user));
  await interaction.channel.messages.edit(pollId, weekCard(poll))
    .catch(error => console.error('Answer saved, card refresh failed:', error.message));
}

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

client.on(Events.InteractionCreate, interaction => {
  if (interaction.guildId !== DISCORD_GUILD_ID) return;
  let action;
  if (interaction.isChatInputCommand() && interaction.commandName === 'availability') action = post;
  else if (interaction.isButton() && interaction.customId === 'mine') action = open;
  else if (interaction.isButton() && /^out:\d+:[0-6]$/.test(interaction.customId)) action = answer;
  else if (interaction.isStringSelectMenu() && /^hours:\d+:[0-6]$/.test(interaction.customId)) action = answer;
  else return;
  action(interaction).catch(error => {
    console.error('Interaction failed:', error);
    const content = 'That did not work: ' + error.message;
    (interaction.deferred || interaction.replied ? interaction.followUp(ephemeral(content)) : interaction.reply(ephemeral(content)))
      .catch(replyError => console.error('Could not report the failure:', replyError.message));
  });
});

client.once(Events.ClientReady, async ready => {
  try {
    await client.rest.post(Routes.applicationGuildCommands(ready.application.id, DISCORD_GUILD_ID), {
      body: command.toJSON(),
    });
    console.log(`Ready as ${ready.user.tag}. Use /availability in a channel to post the week.`);
  } catch (error) {
    console.error('Command registration failed:', error);
    client.destroy();
    process.exitCode = 1;
  }
});

await client.login(DISCORD_TOKEN);
