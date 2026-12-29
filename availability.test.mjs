import assert from 'node:assert/strict';
import test from 'node:test';
import { nudgeDirectMessage, nudgeMessage, planWeeks, reactedEveryDay, toUnmark, weekPosts } from './availability.mjs';
import { rotation } from './week.mjs';

const d = text => new Date(text + 'T00:00:00Z');
const reference = d('2026-12-12');
let next = 0;
const bot = content => ({ id: 'b' + next++, mine: true, content, hasHours: false });
const member = (content, hasHours = true) => ({ id: 'm' + next++, mine: false, content, hasHours });
const week = (monday, closing = 'Availability is up for ' + monday + ' so put reacts in!!') => {
  const names = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const start = d(monday);
  const days = names.map((name, n) => {
    const day = new Date(start.getTime() + n * 86400000);
    return bot('## ' + name + ' ' + (day.getUTCMonth() + 1) + '/' + day.getUTCDate());
  });
  return [...days, bot(closing)];
};

test('next week is posted when no day of it is up, and nothing is removed while this week is kept', () => {
  const messages = week('2026-12-07');
  const plan = planWeeks(messages, [d('2026-12-14')], d('2026-12-07'), reference);
  assert.deepEqual(plan.post, [d('2026-12-14')]);
  assert.deepEqual(plan.remove, []);
});

test('a week already up, even partly, is not posted again', () => {
  const messages = week('2026-12-14').slice(0, 2);
  assert.deepEqual(planWeeks(messages, [d('2026-12-14')], d('2026-12-07'), reference).post, []);
});

test('a week a member posted by hand counts as up, but only with hour reactions', () => {
  const posted = [member('**Monday 12/14**'), member('Tuesday 12/15')];
  assert.deepEqual(planWeeks(posted, [d('2026-12-14')], d('2026-12-07'), reference).post, []);
  const chatter = [member('who is on 12/14?', false)];
  assert.deepEqual(planWeeks(chatter, [d('2026-12-14')], d('2026-12-07'), reference).post, [d('2026-12-14')]);
  // A member quoting a closing line does not count either.
  const quoted = [member('Availability is up for Monday 12/14 to Sunday 12/20 so put reacts in!!')];
  assert.deepEqual(planWeeks(quoted, [d('2026-12-14')], d('2026-12-07'), reference).post, [d('2026-12-14')]);
});

test('last week goes Monday noon: its day posts and closing line, never a member message', () => {
  const old = week('2026-12-07', 'Availability is up for the week so put reacts in!!'); // the old wording
  const current = week('2026-12-14');
  const canna = member('Monday 12/7');
  const messages = [...old, canna, ...current];
  const at = time => rotation('America/New_York', new Date(time));
  const before = at('2026-12-14T11:59:00-05:00');
  assert.deepEqual(planWeeks(messages, before.weeks, before.keepFrom, d('2026-12-14')).remove, []);
  const after = at('2026-12-14T12:00:00-05:00');
  const plan = planWeeks(messages, after.weeks, after.keepFrom, d('2026-12-14'));
  assert.deepEqual(plan.remove, old.map(message => message.id));
  assert.ok(!plan.remove.includes(canna.id));
  assert.deepEqual(plan.post, []);
});

test('a closing line with no day post above it is removed', () => {
  const stray = bot('Availability is up for the week so put reacts in!!');
  const messages = [stray, ...week('2026-12-07')];
  assert.deepEqual(planWeeks(messages, [], d('2026-12-07'), reference).remove, [stray.id]);
});

test('a week the bot recorded is never posted again, and its messages go with it even out of view', () => {
  const recorded = [{ monday: '2026-12-07', messageIds: ['x1', 'x2'] }, { monday: '2026-12-14', messageIds: ['y1'] }];
  const chatty = [member('lol', false), member('gg', false)]; // the week's posts scrolled out of the last 100
  const midweek = planWeeks(chatty, [d('2026-12-14')], d('2026-12-14'), d('2026-12-16'), recorded);
  assert.deepEqual(midweek.post, []);
  assert.deepEqual(midweek.remove, ['x1', 'x2']);
  assert.deepEqual(midweek.forget, ['2026-12-07']);
  const kept = planWeeks(chatty, [d('2026-12-14')], d('2026-12-07'), d('2026-12-12'), recorded);
  assert.deepEqual([kept.post, kept.remove, kept.forget], [[], [], []]);
});

test('a nudge pings only the players who have not reacted on every day, and there is none when everyone has', () => {
  const nudge = nudgeMessage(['1', '2', '3'], new Set(['2', '9']), 'Monday 12/14 to Sunday 12/20', 'NØX');
  assert.deepEqual(nudge.missing, ['1', '3']);
  assert.equal(nudge.content, '<@1> <@3>\nStill need your reacts on every day of **Monday 12/14 to Sunday 12/20** ⬆️ '
    + 'React your hours, or ❌ on the days you can\'t play.\n-# 2 of 3 NØX players haven\'t reacted on every day yet');
  assert.equal(nudgeMessage(['2'], new Set(['2']), 'week', 'NØX'), null);
});

test('a week is found by its day posts: the bot\'s by heading, members\' by date with hour reactions', () => {
  const monday = new Date('2026-12-07T00:00:00Z');
  const messages = [
    { id: 'a', mine: false, content: '# Monday 12/7', hasHours: true },
    { id: 'b', mine: false, content: '# Sunday 12/13', hasHours: true },
    { id: 'c', mine: false, content: 'can we play 12/8?', hasHours: false },
    { id: 'd', mine: false, content: '# Monday 12/14', hasHours: true },
    { id: 'e', mine: true, content: '## Tuesday 12/8', hasHours: true },
  ];
  assert.deepEqual(weekPosts(messages, monday, monday), ['a', 'b', 'e']);
});

test('a nudge already up only loses names as players react, never gains them', () => {
  const redrawn = nudgeMessage(['1', '2', '3', '4'], new Set(['1']), 'week', 'NØX', ['1', '3']);
  assert.deepEqual(redrawn.missing, ['3']); // 4 joined the role later and was never pinged
  assert.equal(nudgeMessage(['1', '3'], new Set(['1', '3']), 'week', 'NØX', ['1', '3']), null);
});

test('a nudged player is also messaged directly, with a link to the week', () => {
  assert.equal(nudgeDirectMessage('Monday 12/7 to Sunday 12/13', 'NØX', 'https://discord.com/channels/1/2/3'),
    "Hey! You haven't reacted on every day of **NØX** availability for **Monday 12/7 to Sunday 12/13** yet. "
    + "React your hours, or ❌ on the days you can't play: https://discord.com/channels/1/2/3");
});

test('a player counts as reacted only with a react on every day still to come', () => {
  const day = d => new Date('2026-12-' + String(d).padStart(2, '0') + 'T00:00:00Z');
  const posts = [
    { day: day(7), reacted: new Set(['a', 'b']) },
    { day: day(8), reacted: new Set(['a', 'b', 'c']) },
    { day: day(9), reacted: new Set(['a']) },
    { day: day(9), reacted: new Set(['c']) }, // a member's post for the same day
  ];
  assert.deepEqual([...reactedEveryDay(posts, day(7))], ['a']);
  assert.deepEqual([...reactedEveryDay(posts, day(8))].sort(), ['a', 'c']); // Monday is over
  assert.deepEqual([...reactedEveryDay([], day(7))], []);
});

test('reactions go for people who left the server or have none of the league\'s roles', () => {
  const here = new Map([['a', ['cbl']], ['b', ['r6', 'friends']], ['c', ['friends']], ['d', ['cbl']], ['quiet', []]]);
  assert.deepEqual(toUnmark(new Set(['a', 'b', 'c', 'gone']), here, ['cbl', 'r6']), { left: ['gone'], strays: ['c'], unsure: false });
  assert.deepEqual(toUnmark(new Set(['a', 'b']), here, ['cbl', 'r6']), { left: [], strays: [], unsure: false });
});

test('a role that is unknown or looks wrong only takes off people who left', () => {
  const here = new Map([['a', ['cbl']], ['b', ['cbl']], ['c', ['pxl']]]);
  const reacted = new Set(['a', 'b', 'c', 'gone']);
  assert.deepEqual(toUnmark(reacted, here, null), { left: ['gone'], strays: [], unsure: false });
  assert.deepEqual(toUnmark(reacted, here, ['pxl']), { left: ['gone'], strays: [], unsure: true });
});

test('a week the bot stopped part way through is taken down and posted again, once its posts are 10 minutes old', () => {
  const at = Date.UTC(2026, 11, 12, 17);
  const id = ms => String((BigInt(ms) - 1420070400000n) << 22n);
  const half = [{ id: id(at), mine: true, content: '## Monday 12/14', hasHours: false }, { id: id(at + 1000), mine: true, content: '## Tuesday 12/15', hasHours: false }];
  const plan = planWeeks(half, [d('2026-12-14')], d('2026-12-07'), reference, [], at + 11 * 60000);
  assert.deepEqual(plan.post, [d('2026-12-14')]);
  assert.deepEqual(plan.remove.sort(), half.map(each => each.id).sort());
  assert.deepEqual(planWeeks(half, [d('2026-12-14')], d('2026-12-07'), reference, [], at + 5 * 60000).post, []); // maybe still posting
  const done = [...half, { id: id(at + 2000), mine: true, content: 'Availability is up for Monday 12/14 to Sunday 12/20 so put reacts in!!', hasHours: false }];
  assert.deepEqual(planWeeks(done, [d('2026-12-14')], d('2026-12-07'), reference, [], at + 60 * 60000).post, []);
});
