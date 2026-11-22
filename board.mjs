import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { slotTimestamp, tally, topSlots } from './availability.mjs';

export function boardPresentation(poll, votes) {
  const start = new Date(poll.week + 'T00:00:00Z');
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const dateRange = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric',
  }).formatRange(start, end);
  const ranks = topSlots(tally(votes));
  const leaders = ranks.slice(0, 3);
  const cutoff = leaders.at(-1)?.count;
  const otherTies = ranks.slice(3).filter(entry => entry.count === cutoff).length;
  const people = new Set(votes.map(vote => vote.user)).size;
  const footer = people === 1 ? '1 member responded' : people + ' members responded';
  const best = leaders.map(({ day, slot, count }) =>
    '**<t:' + slotTimestamp(poll, day, slot) + ':f>** \u00b7 ' + count + ' available');
  if (otherTies) best.push('+' + otherTies + ' more tied at ' + cutoff + ' available');
  const status = people ? 'No available times selected yet.' : 'No responses yet.';
  const embed = new EmbedBuilder()
    .setColor(0xc03589)
    .setTitle('N\u00d8X Weekly Availability')
    .setDescription(dateRange + ' \u00b7 ' +
      (poll.timezone === 'America/New_York' ? 'Eastern time' : poll.timezone) +
      '\n\n' + (best.length ? '**Best times so far**\n' + best.join('\n') : status))
    .setFooter({ text: footer });
  const vote = new ButtonBuilder()
    .setCustomId('avail-vote-open:' + poll.id)
    .setLabel('Set my availability')
    .setStyle(ButtonStyle.Primary);
  const roster = new ButtonBuilder()
    .setCustomId('avail-roster-open:' + poll.id)
    .setLabel("See who's available")
    .setStyle(ButtonStyle.Secondary);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(vote, roster)] };
}
