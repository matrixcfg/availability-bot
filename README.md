# Weekly Availability Bot

Posts a weekly availability check for the clan: which hours, 7 PM to midnight, each member can play.

## How it works

`/availability` posts eight messages in the current channel:

- One heading per day, Monday to Sunday (`Monday 11/23`), each with seven reactions: 7, 8, 9, 10, 11, 12 and ❌ (can't make it).
- A closing line that explains the reactions, with an optional role ping.

Members react on each day with every hour they can play. Discord shows the count on each reaction; hover over a reaction (or long-press on mobile) to see who picked it. To change an answer, remove the reaction.

The week posted starts today if today is Monday, otherwise on the coming Monday. The bot stores nothing: the reactions are the record.

## Setup

1. Install Node.js 24 or later.
2. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and copy its bot token. No privileged intents are needed.
3. Invite it with the `bot` and `applications.commands` scopes. In the availability channel it needs View Channel, Send Messages, Add Reactions and Read Message History (plus Use External Emojis if you set custom emojis from another server).
4. Copy `.env.example` to `.env` and set `DISCORD_TOKEN` and `DISCORD_GUILD_ID` (right-click the server with Developer Mode on, Copy Server ID).
5. Run:

```sh
npm install
npm start
```

Leave the process running; it only needs to be online when someone runs the command.

## Options

- `/availability ping:@Role` notifies a role in the closing line. The command is limited to members with Manage Messages by default; change that under Server Settings → Integrations.
- `POLL_TIMEZONE` decides what "today" is when picking the week. Default `America/New_York`.
- `SLOT_EMOJIS` swaps the default clock-face reactions for your own, e.g. the server's number emojis. See `.env.example`.

## Files

- `bot.mjs` registers the command and posts the week.
- `week.mjs` works out the Monday and the day headings. `npm test` checks it.
