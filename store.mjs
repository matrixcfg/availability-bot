import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const kept = 12; // weekly cards remembered; older ones stop accepting answers

// Answers for every posted card, in one JSON file: { cardMessageId: { monday: 'YYYY-MM-DD', timezone, votes, locked } }.
// locked lists the members who have locked in their times for that card.
export function openStore(path) {
  const polls = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  const save = () => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path + '.tmp', JSON.stringify(polls));
    renameSync(path + '.tmp', path);
  };
  return {
    get: id => polls[id],
    create(id, monday, timezone) {
      polls[id] = { monday, timezone, votes: {}, locked: [] };
      const oldestFirst = Object.keys(polls).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
      for (const old of oldestFirst.slice(0, -kept)) delete polls[old];
      save();
      return polls[id];
    },
    // answer is null, 'out', or a sorted list of hour indexes
    answer(id, user, day, answer) {
      const { votes } = polls[id];
      const answers = votes[user] ??= Array(7).fill(null);
      answers[day] = answer;
      if (answers.every(each => each === null)) delete votes[user];
      save();
    },
    lock(id, user) {
      const locked = polls[id].locked ??= [];
      if (!locked.includes(user)) locked.push(user);
      save();
    },
  };
}
