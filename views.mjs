import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder, MessageFlags,
  SectionBuilder, StringSelectMenuBuilder, TextDisplayBuilder,
} from 'discord.js';
import { hours, responders, weekFields } from './card.mjs';
import { dayTitles, weekRange } from './week.mjs';

const color = 0xff2d9b;
const text = content => new TextDisplayBuilder().setContent(content);
const mondayOf = poll => new Date(poll.monday + 'T00:00:00Z');

// The public card: every day of the week with who is available and when.
export function weekCard(poll) {
  const monday = mondayOf(poll);
  const count = responders(poll.votes);
  const locked = poll.locked ?? [];
  const answered = count === 0 ? 'No responses yet' : count === 1 ? '1 player responded' : count + ' players responded';
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle('Availability · ' + weekRange(monday))
    .setDescription('Which hours can you play, 7 PM to midnight? Tap **Your availability** and pick them for each day.')
    .addFields(weekFields(dayTitles(monday).map(title => '📅 ' + title), poll.votes, locked))
    .setFooter({ text: answered + (locked.length ? ' · 🔒 ' + locked.length + ' locked in' : '') });
  const button = new ButtonBuilder().setCustomId('mine').setLabel('Your availability').setEmoji('📊')
    .setStyle(ButtonStyle.Primary);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(button)] };
}

// The private picker one member sees: an hours menu and a "can't make it" button for each day, then the lock.
export function picker(pollId, poll, user) {
  const monday = mondayOf(poll);
  const locked = (poll.locked ?? []).includes(user);
  const card = new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(text(
    '### Your availability · ' + weekRange(monday) + '\n' + (locked
      ? '🔒 Your times are locked in. You can still change them, but every change is announced in the channel.'
      : 'Pick the hours you can play each day. Changes save as you make them. Lock in once you are sure.')));
  dayTitles(monday).forEach((title, day) => {
    const answer = poll.votes[user]?.[day] ?? null;
    const out = answer === 'out';
    card.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(text('**' + title + '**'))
      .setButtonAccessory(new ButtonBuilder().setCustomId('out:' + pollId + ':' + day).setLabel("Can't make it")
        .setStyle(out ? ButtonStyle.Danger : ButtonStyle.Secondary)));
    card.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId('hours:' + pollId + ':' + day)
      .setPlaceholder(out ? "Can't make it" : 'Pick your hours')
      .setMinValues(0)
      .setMaxValues(hours.length)
      .addOptions(hours.map((label, hour) => ({
        label, value: String(hour), default: Array.isArray(answer) && answer.includes(hour),
      })))));
  });
  card.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setCustomId('lock:' + pollId).setEmoji('🔒').setLabel(locked ? 'Locked in' : 'Lock in my times')
    .setStyle(ButtonStyle.Success).setDisabled(locked)));
  return { components: [card], flags: MessageFlags.IsComponentsV2 };
}
