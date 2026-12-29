// What the bot does in an availability channel: which weeks to post and which of its old posts to remove.
// Kept apart from Discord so it can be tested; bot.mjs turns the channel's messages into plain records for it.
import { mentionsDate } from './game.mjs';
import { readHeading, weekDays } from './week.mjs';

// The end of the closing line under each week; also how the bot finds its old closing lines.
export const closingText = 'so put reacts in!!';

// Whether a message is a closing line. Closing lines name dates too ('Monday 12/7 to Sunday 12/13'),
// so /game skips them when looking for a day's post.
export const isClosing = content => content.includes(closingText);

// Whether a message is a member's own post for that day: it names the date and has hour reactions.
// message: { mine, content, hasHours }, as planWeeks takes them.
export const isMemberDayPost = (message, day) => !message.mine && message.hasHours && !isClosing(message.content)
  && mentionsDate(message.content, day);

// The day of the week starting on monday that a message is the day post for, or null: one of the bot's
// ('## Monday 12/7', even from before it kept a record of its weeks) or a member's. reference: today, for a heading's year.
export const postDay = (message, monday, reference) => weekDays(monday).find(day => isMemberDayPost(message, day)
  || (message.mine && readHeading(message.content, reference)?.getTime() === day.getTime())) ?? null;

// The ids of the day posts for the week starting on monday among the given messages.
export const weekPosts = (messages, monday, reference) => messages.filter(message => postDay(message, monday, reference))
  .map(message => message.id);

// Who has reacted on every day of a week still to come. posts: [{ day, reacted }], each a day post's day (a Date)
// and a Set of who reacted on it with anything (an hour or ❌); a day with two posts counts a react on either.
// Days before from (today) no longer count. Returns a Set of member IDs.
export function reactedEveryDay(posts, from) {
  const days = new Map();
  for (const { day, reacted } of posts) {
    if (day < from) continue;
    days.set(day.getTime(), new Set([...(days.get(day.getTime()) ?? []), ...reacted]));
  }
  const [first, ...rest] = days.values();
  return new Set([...(first ?? [])].filter(id => rest.every(day => day.has(id))));
}

// Whose reactions to take off the availability posts. reacted: a Set of the member IDs who reacted (no bots).
// here: a Map of every member's ID to their role IDs. roles: the role IDs that may play in the league, or null
// when that is not known. Returns { left, strays, unsure }: those who left the server, those without any of the roles,
// and whether the strays were kept: when they outnumber the players, the league's role is more likely set wrong
// than most of the team gone, and reactions taken off cannot be put back.
export function toUnmark(reacted, here, roles) {
  const left = [...reacted].filter(id => !here.has(id));
  const members = [...reacted].filter(id => here.has(id));
  const strays = roles ? members.filter(id => !here.get(id).some(role => roles.includes(role))) : [];
  const unsure = strays.length > members.length - strays.length;
  return { left, strays: unsure ? [] : strays, unsure };
}

// The nudge under a week for the league's players who have not reacted on every day of it still to come.
// players: the member IDs with the league role; reacted: a Set of the member IDs who did (reactedEveryDay).
// pinged: when redrawing a nudge already up, the players it named, so it only ever loses names.
// Returns { missing, content }, or null when everyone has reacted.
export function nudgeMessage(players, reacted, weekLabel, roleName, pinged = players) {
  const missing = players.filter(id => pinged.includes(id) && !reacted.has(id));
  if (!missing.length) return null;
  return {
    missing,
    content: missing.map(id => '<@' + id + '>').join(' ') + '\n'
      + 'Still need your reacts on every day of **' + weekLabel + '** ⬆️ React your hours, or ❌ on the days you can\'t play.\n'
      + '-# ' + missing.length + ' of ' + players.length + ' ' + roleName + ' players haven\'t reacted on every day yet',
  };
}

// The direct message a nudged player also gets, linking to the week's first day post.
export function nudgeDirectMessage(weekLabel, roleName, link) {
  return "Hey! You haven't reacted on every day of **" + roleName + '** availability for **' + weekLabel + '** yet. '
    + "React your hours, or ❌ on the days you can't play: " + link;
}

// messages: the channel's recent messages, oldest first, each { id, mine, content, hasHours }:
//   mine is true for the bot's own posts, hasHours when it has at least one hour reaction (7 to 12).
// weeks: the Mondays of the weeks that should be up. keepFrom: the Monday of the oldest week to keep.
// reference: today, for reading the year of a heading's date.
// recorded: the weeks the bot has posted in this channel, as stored, [{ monday: '2026-12-07', messageIds }].
// Returns { post, remove, forget }: the Mondays of the weeks to post, the ids of the bot's messages to delete,
// and the recorded weeks (their '2026-12-07' keys) to drop from the store once their messages are gone.
//
// A recorded week is always up, and its messages go with it, even if chat has pushed them out of view.
// A week counts as up when any of its days has a post: one of the bot's day posts ('## Monday 12/7'), or a
// member's message naming the date with hour reactions, so a week posted by hand is not posted again.
// The bot's day posts for weeks before keepFrom go, and so do its closing lines: each belongs to the day post
// above it, and one with no day post above it is left over from an old post. Members' messages never go.
// A week the bot began but never finished (stopped part way: no closing line, and not recorded) counts as not up: its
// day posts go and it is posted again, once its newest post is 10 minutes old, so one being posted now is left alone.
// now: ms, for that age (message times come from their IDs).
const postedAt = (id, now) => (/^\d+$/.test(id) ? Number((BigInt(id) >> 22n) + 1420070400000n) : now);
export function planWeeks(messages, weeks, keepFrom, reference, recorded = [], now = Date.now()) {
  const key = monday => monday.toISOString().slice(0, 10);
  const recordedKeys = new Set(recorded.map(week => week.monday));
  const forget = recorded.filter(week => week.monday < key(keepFrom));
  const dayPosts = [];
  const closings = [];
  let above = null;
  for (const message of messages) {
    if (!message.mine) continue;
    const day = readHeading(message.content, reference);
    if (day) {
      dayPosts.push({ id: message.id, day });
      above = day;
    } else if (isClosing(message.content)) {
      closings.push({ id: message.id, day: above });
    }
  }
  const sameDay = (a, b) => a.getTime() === b.getTime();
  const unfinished = new Set();
  const halfBuilt = [];
  for (const monday of weeks) {
    if (recordedKeys.has(key(monday))) continue;
    const days = weekDays(monday);
    const mine = dayPosts.filter(each => days.some(day => sameDay(day, each.day)));
    if (!mine.length || days.some(day => messages.some(message => isMemberDayPost(message, day)))) continue;
    if (closings.some(each => each.day && days.some(day => sameDay(day, each.day)))) continue;
    if (now - Math.max(...mine.map(each => postedAt(each.id, now))) < 10 * 60000) continue;
    unfinished.add(key(monday));
    halfBuilt.push(...mine.map(each => each.id));
  }
  const isUp = day => dayPosts.some(each => sameDay(each.day, day))
    || messages.some(message => isMemberDayPost(message, day));
  const remove = new Set([
    ...[...dayPosts, ...closings].filter(each => !each.day || each.day < keepFrom).map(each => each.id),
    ...forget.flatMap(week => week.messageIds),
    ...halfBuilt,
  ]);
  return {
    post: weeks.filter(monday => !recordedKeys.has(key(monday)) && (unfinished.has(key(monday)) || !weekDays(monday).some(isUp))),
    remove: [...remove],
    forget: forget.map(week => week.monday),
  };
}
