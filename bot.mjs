import {
  Client, Events, GatewayIntentBits, MessageFlags, PermissionFlagsBits, Routes, SlashCommandBuilder,
} from 'discord.js';
import { heading, rangeText, resolveDays } from './week.mjs';

const { DISCORD_TOKEN, DISCORD_GUILD_ID, POLL_TIMEZONE = 'America/New_York', SLOT_EMOJIS } = process.env;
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

const command = new SlashCommandBuilder()
  .setName('availability')
  .setDescription('Post an availability check in this channel (the coming week unless you give dates)')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addStringOption(option => option.setName('start')
    .setDescription('First day, e.g. 12/14 or friday. Alone, it posts seven days from this date.'))
  .addStringOption(option => option.setName('end')
    .setDescription('Last day, e.g. 12/20 or sunday. Posts every day from start to end.'))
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
    console.log(`Ready as ${ready.user.tag}. Use /availability in a channel to post.`);
  } catch (error) {
    console.error('Command registration failed:', error);
    client.destroy();
    process.exitCode = 1;
  }
});

await client.login(DISCORD_TOKEN);
