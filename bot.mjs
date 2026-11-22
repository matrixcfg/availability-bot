import { fileURLToPath } from 'node:url';
import {
  Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits, Routes, SlashCommandBuilder,
} from 'discord.js';
import { answerText, hours } from './card.mjs';
import { openStore } from './store.mjs';
import { picker, weekCard } from './views.mjs';
import { dayTitles, weekStart } from './week.mjs';

const { DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York', ADMIN_ROLE_ID } = process.env;
if (!DISCORD_TOKEN || !/^\d{17,20}$/.test(DISCORD_GUILD_ID ?? '')) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_GUILD_ID in .env.');
}
if (ADMIN_ROLE_ID && !/^\d{17,20}$/.test(ADMIN_ROLE_ID)) throw new Error('ADMIN_ROLE_ID must be a role ID.');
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
    ...weekCard({ monday, timezone: POLL_TIMEZONE, votes: {} }),
    allowedMentions: { parse: [], roles: role ? [role.id] : [] },
  });
  store.create(message.id, monday, POLL_TIMEZONE);
  return interaction.editReply('Availability posted.');
}

// "Your availability" on the card: open the private picker.
async function open(interaction) {
  const poll = store.get(interaction.message.id);
  if (!poll) return interaction.reply(ephemeral('This card is no longer taking answers.'));
  const view = picker(interaction.message.id, poll, interaction.user.id);
  return interaction.reply({ ...view, flags: view.flags | MessageFlags.Ephemeral });
}

const refresh = (interaction, pollId, poll) => interaction.channel.messages.edit(pollId, weekCard(poll))
  .catch(error => console.error('Answer saved, card refresh failed:', error.message));

// "Lock in my times" in the picker.
async function lock(interaction) {
  const pollId = interaction.customId.split(':')[1];
  const poll = store.get(pollId);
  if (!poll) return interaction.reply(ephemeral('This card is no longer taking answers.'));
  const user = interaction.user.id;
  if (!poll.votes[user]) return interaction.reply(ephemeral('Pick your hours for at least one day before locking in.'));
  store.lock(pollId, user);
  await interaction.update(picker(pollId, poll, user));
  await refresh(interaction, pollId, poll);
}

// A change in the picker: save it, redraw the picker, then refresh the card.
// A change made after locking in is also announced under the card, pinging the admin role if one is set.
async function answer(interaction) {
  const [kind, pollId, dayText] = interaction.customId.split(':');
  const poll = store.get(pollId);
  if (!poll) return interaction.reply(ephemeral('This card is no longer taking answers.'));
  const day = Number(dayText);
  const user = interaction.user.id;
  const before = poll.votes[user]?.[day] ?? null;
  let choice;
  if (kind === 'out') choice = poll.votes[user]?.[day] === 'out' ? null : 'out';
  else {
    choice = interaction.values.includes('all') ? hours.map((_, hour) => hour)
      : interaction.values.map(Number).filter(hour => hour in hours).sort();
    if (!choice.length) choice = null;
  }
  store.answer(pollId, user, day, choice);
  await interaction.update(picker(pollId, poll, user));
  await refresh(interaction, pollId, poll);
  if (poll.locked?.includes(user) && JSON.stringify(before) !== JSON.stringify(choice)) {
    const title = dayTitles(new Date(poll.monday + 'T00:00:00Z'))[day];
    await interaction.channel.send({
      content: (ADMIN_ROLE_ID ? '<@&' + ADMIN_ROLE_ID + '> ' : '') + '🔁 <@' + user + '> changed their locked-in time for **' +
        title + '**: ' + answerText(before) + ' → ' + answerText(choice),
      reply: { messageReference: pollId, failIfNotExists: false },
      allowedMentions: { parse: [], roles: ADMIN_ROLE_ID ? [ADMIN_ROLE_ID] : [], repliedUser: false },
    }).catch(error => console.error('Change saved, announcement failed:', error.message));
  }
}

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

client.on(Events.InteractionCreate, interaction => {
  if (interaction.guildId !== DISCORD_GUILD_ID) return;
  let action;
  if (interaction.isChatInputCommand() && interaction.commandName === 'availability') action = post;
  else if (interaction.isButton() && interaction.customId === 'mine') action = open;
  else if (interaction.isButton() && /^lock:\d+$/.test(interaction.customId)) action = lock;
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
