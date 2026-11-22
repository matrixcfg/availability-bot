import {
  Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits, Routes, SlashCommandBuilder,
} from 'discord.js';
import { dayHeadings, weekStart } from './week.mjs';

const { DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York', SLOT_EMOJIS } = process.env;
if (!DISCORD_TOKEN || !/^\d{17,20}$/.test(DISCORD_GUILD_ID ?? '')) {
  throw new Error('Set DISCORD_TOKEN and DISCORD_GUILD_ID in .env.');
}
new Intl.DateTimeFormat('en-US', { timeZone: POLL_TIMEZONE }); // fail at startup on a bad timezone

// One reaction per hour from 7 PM to midnight, then "can't make it".
const labels = ['7', '8', '9', '10', '11', '12', "can't make it"];
const emojis = SLOT_EMOJIS
  ? SLOT_EMOJIS.split(',').map(emoji => emoji.trim())
  : ['🕖', '🕗', '🕘', '🕙', '🕚', '🕛', '❌'];
if (emojis.length !== labels.length || emojis.some(emoji => !emoji)) {
  throw new Error('SLOT_EMOJIS needs 7 comma-separated emojis: 7, 8, 9, 10, 11, 12 and unavailable.');
}
const legend = 'Availability is up for the week, 7 PM to midnight. React on each day with every hour you can play:\n' +
  emojis.map((emoji, slot) => emoji + ' ' + labels[slot]).join(' · ');

const command = new SlashCommandBuilder()
  .setName('availability')
  .setDescription("Post this week's availability check in this channel")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addRoleOption(option => option.setName('ping').setDescription('Role to notify'));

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
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  // Send the whole layout first so the channel reads correctly while the reactions fill in.
  const days = [];
  for (const heading of dayHeadings(weekStart(POLL_TIMEZONE))) {
    days.push(await channel.send('## ' + heading));
  }
  await channel.send({
    content: (role ? '<@&' + role.id + '> ' : '') + legend,
    allowedMentions: { parse: [], roles: role ? [role.id] : [] },
  });
  for (const message of days) {
    for (const emoji of emojis) await message.react(emoji);
  }
  return interaction.editReply('Availability posted.');
}

const client = new Client({ intents: [GatewayIntentBits.Guilds], allowedMentions: { parse: [] } });

client.on(Events.InteractionCreate, interaction => {
  if (interaction.guildId !== DISCORD_GUILD_ID || !interaction.isChatInputCommand() ||
      interaction.commandName !== 'availability') return;
  post(interaction).catch(error => {
    console.error('Posting failed:', error);
    const content = 'Posting did not finish: ' + error.message;
    (interaction.deferred ? interaction.editReply(content) : interaction.reply({ content, flags: MessageFlags.Ephemeral }))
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
