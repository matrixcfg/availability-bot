// The text of the weekly card.
// votes is { userId: [answer for Monday, ..., answer for Sunday] }. An answer is null (none yet),
// 'out', or a sorted list of hour indexes, where 0 is 7 PM and 5 is 12 AM.

export const hours = ['7 PM', '8 PM', '9 PM', '10 PM', '11 PM', '12 AM'];
const short = ['7', '8', '9', '10', '11', '12'];

// [0, 1, 2, 4] -> '7–9, 11'
export function ranges(picks) {
  const runs = [];
  for (const hour of picks) {
    const run = runs.at(-1);
    if (run && run[1] === hour - 1) run[1] = hour;
    else runs.push([hour, hour]);
  }
  return runs.map(([from, to]) => from === to ? short[from] : short[from] + '–' + short[to]).join(', ');
}

export const responders = votes => Object.keys(votes).length;

// One member's hours for a day: 'all night', '7 PM only', or a range like '7–10'.
export function hoursText(picks) {
  if (picks.length === hours.length) return 'all night';
  return picks.length === 1 ? hours[picks[0]] + ' only' : ranges(picks);
}

// How one answer reads in a sentence: hours as above, "can't make it" or 'no answer'.
export const answerText = answer => answer === 'out' ? "can't make it" : answer ? hoursText(answer) : 'no answer';

export function dayText(votes, day, listNames = true) {
  const available = [];
  const out = [];
  const counts = hours.map(() => 0);
  for (const [user, answers] of Object.entries(votes)) {
    const answer = answers[day];
    if (answer === 'out') out.push(user);
    else if (answer) {
      available.push([user, answer]);
      for (const hour of answer) counts[hour]++;
    }
  }
  if (!available.length && !out.length) return 'No responses yet';
  const lines = [listNames
    ? [...available.map(([user, answer]) => '✅ <@' + user + '> ' + hoursText(answer)),
      ...out.map(user => '❌ <@' + user + '>')].join('\n')
    : '✅ ' + available.length + ' available · ❌ ' + out.length + ' out'];
  const most = Math.max(...counts);
  if (most > 1) {
    const peak = counts.flatMap((count, hour) => count === most ? [hour] : []);
    lines.push('Most overlap: **' + ranges(peak) + '** (' + most + ' players)');
  }
  return lines.join('\n');
}

// One embed field per day. Discord caps a field at 1024 characters and the embed at 6000,
// so a week with too many names to fit falls back to counts.
// locked, the members who have locked in, are named once in a last field.
export function weekFields(titles, votes, locked = []) {
  const build = listNames => titles.map((name, day) => ({ name, value: dayText(votes, day, listNames) }));
  const names = build(true);
  const fits = names.every(field => field.value.length <= 1024) &&
    names.reduce((total, field) => total + field.name.length + field.value.length, 0) <= 5000;
  const fields = fits ? names : build(false);
  if (locked.length) {
    const mentions = locked.map(user => '<@' + user + '>').join(' ');
    fields.push({ name: '🔒 Locked in', value: mentions.length <= 500 ? mentions : locked.length + ' players' });
  }
  return fields;
}
