import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder, MessageFlags,
  SectionBuilder, StringSelectMenuBuilder, TextDisplayBuilder,
} from 'discord.js';
import { hours, responders, weekFields } from './card.mjs';
import { dayTitles, unixAt, weekRange, zoneLabel } from './week.mjs';

const color = 0xff2d9b;
const text = content => new TextDisplayBuilder().setContent(content);
const mondayOf = poll => new Date(poll.monday + 'T00:00:00Z');

// Hours are always given in the card's timezone. zone is its label, such as 'ET'; local is the 7 PM start
// and midnight end as Discord timestamps, which each viewer sees in their own timezone.
function clock(poll) {
  const timezone = poll.timezone ?? 'America/New_York';
  const monday = mondayOf(poll);
  const local = hour => '<t:' + unixAt(monday, hour, timezone) + ':t>';
  return { zone: zoneLabel(timezone, monday), start: local(19), end: local(24) };
}

// The public card: every day of the week with who is available and when.
export function weekCard(poll) {
  const monday = mondayOf(poll);
  const count = responders(poll.votes);
  const { zone, start, end } = clock(poll);
  const answered = count === 0 ? 'No responses yet' : count === 1 ? '1 player responded' : count + ' players responded';
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle('Availability · ' + weekRange(monday))
    .setDescription('Which hours can you play, 7 PM to midnight ' + zone + '? That is ' + start + ' to ' + end +
      ' your time. Tap **Your availability** and pick them for each day.')
    .addFields(weekFields(dayTitles(monday), poll.votes, poll.locked ?? []))
    .setFooter({ text: answered });
  const button = new ButtonBuilder().setCustomId('mine').setLabel('Your availability').setEmoji('📊')
    .setStyle(ButtonStyle.Primary);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(button)] };
}

// The private picker one member sees: an hours menu and a "can't make it" button for each day, then the lock.
export function picker(pollId, poll, user) {
  const monday = mondayOf(poll);
  const locked = (poll.locked ?? []).includes(user);
  const { zone, start } = clock(poll);
  const card = new ContainerBuilder().setAccentColor(color).addTextDisplayComponents(text(
    '### Your availability · ' + weekRange(monday) + '\nTimes are ' + zone + '. 7 PM ' + zone + ' is ' + start + ' your time.\n' + (locked
      ? '🔒 Your times are locked in. You can still change them, but every change is announced in the channel.'
      : 'Pick the hours you can play each day. Changes save as you make them. Lock in once you are sure.')));
  dayTitles(monday).forEach((title, day) => {
    const answer = poll.votes[user]?.[day] ?? null;
    const out = answer === 'out';
    const picked = Array.isArray(answer) ? answer : [];
    const allNight = picked.length === hours.length;
    card.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(text('**' + title + '**'))
      .setButtonAccessory(new ButtonBuilder().setCustomId('out:' + pollId + ':' + day).setLabel("Can't make it")
        .setStyle(out ? ButtonStyle.Danger : ButtonStyle.Secondary)));
    card.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId('hours:' + pollId + ':' + day)
      .setPlaceholder(out ? "Can't make it" : 'Pick your hours')
      .setMinValues(0)
      .setMaxValues(hours.length + 1)
      // "All night" is first so the usual answer is one tap; picking it counts as all six hours.
      .addOptions({ label: 'All night (7 PM – 12 AM ' + zone + ')', value: 'all', default: allNight },
        ...hours.map((label, hour) => ({
          label: label + ' ' + zone, value: String(hour), default: !allNight && picked.includes(hour),
        })))));
  });
  card.addActionRowComponents(new ActionRowBuilder().addComponents(new ButtonBuilder()
    .setCustomId('lock:' + pollId).setEmoji('🔒').setLabel(locked ? 'Locked in' : 'Lock in my times')
    .setStyle(ButtonStyle.Success).setDisabled(locked)));
  return { components: [card], flags: MessageFlags.IsComponentsV2 };
}
