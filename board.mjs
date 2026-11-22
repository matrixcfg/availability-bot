import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { slotTimestamp, tally, topSlots, weeklyGrid } from './availability.mjs';

export function boardPresentation(poll, votes) {
  const start = new Date(poll.week + 'T00:00:00Z');
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const dateRange = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric',
  }).formatRange(start, end);
  const days = tally(votes);
  const [leader, ...rest] = topSlots(days);
  const ties = leader ? rest.filter(entry => entry.count === leader.count).length : 0;
  const people = new Set(votes.map(vote => vote.user)).size;
  const footer = people === 1 ? '1 member responded' : people + ' members responded';
  const fence = String.fromCharCode(96).repeat(3);
  const status = leader
    ? '**Best overlap** \u00b7 <t:' + slotTimestamp(poll, leader.day, leader.slot) + ':f> \u00b7 ' +
      leader.count + ' available' + (ties ? ' (' + ties + ' other ' + (ties === 1 ? 'slot ties' : 'slots tie') + ')' : '')
    : people ? 'No available times selected yet.' : 'No responses yet.';
  const embed = new EmbedBuilder()
    .setColor(0xc03589)
    .setTitle('N\u00d8X Weekly Availability')
    .setDescription(dateRange + ' \u00b7 ' +
      (poll.timezone === 'America/New_York' ? 'Eastern time' : poll.timezone) +
      '\n' + fence + '\n' + weeklyGrid(poll.week, days) + '\n' + fence +
      '\n-# 12a follows the listed evening. Out = unavailable all day.' +
      '\n\n' + status)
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
