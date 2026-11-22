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

// How one answer reads in a sentence: '7–10', "can't make it" or 'no answer'.
export const answerText = answer => answer === 'out' ? "can't make it" : answer ? ranges(answer) : 'no answer';

// locked is the list of members who have locked in; they get a 🔒 after their line.
export function dayText(votes, day, listNames = true, locked = []) {
  const lock = user => locked.includes(user) ? ' 🔒' : '';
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
    ? [...available.map(([user, answer]) => '✅ <@' + user + '> ' + ranges(answer) + lock(user)),
      ...out.map(user => '❌ <@' + user + '>' + lock(user))].join('\n')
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
export function weekFields(titles, votes, locked = []) {
  const build = listNames => titles.map((name, day) => ({ name, value: dayText(votes, day, listNames, locked) }));
  const fields = build(true);
  const fits = fields.every(field => field.value.length <= 1024) &&
    fields.reduce((total, field) => total + field.name.length + field.value.length, 0) <= 5500;
  return fits ? fields : build(false);
}
