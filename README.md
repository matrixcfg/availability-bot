# Weekly Availability Bot

Posts the clan's availability check: which hours, 7 PM to midnight, each member can play.

## How it works

`/availability` posts one message per day, each with seven reactions (7, 8, 9, 10, 11, 12 and ❌ for can't make it), then a closing line:

```
Monday 11/30
[7] [8] [9] [10] [11] [12] [❌]

Tuesday 12/1
[7] [8] [9] [10] [11] [12] [❌]
...
@Role
Availability is up for the week so put reacts in!!
```

Members react on each day with every hour they can play. Discord shows the count on each reaction; hover over one (or long-press on mobile) to see who picked it. The bot stores nothing: the reactions are the record.

## Choosing the days

| Command | Posts |
| --- | --- |
| `/availability` | Monday to Sunday, starting today if today is Monday and otherwise on the coming Monday |
| `/availability start:12/14` | Seven days from that date, so a week can go up one or two weeks ahead |
| `/availability start:friday end:sunday` | Every day from start to end |

Dates can be written `12/14`, `12/14/2026`, `2026-12-14`, or as a weekday (`friday`, `fri`), which means the next one, counting today. A range can be up to 14 days and must start within the next 60 days. Add `ping:@Role` to any of these to notify a role in the closing line.

## Scheduling a game

`/game` puts a locked-in league game on the calendar:

```
/game league:CBL opponent:5* date:12/12 time:10pm
/game league:PXL opponent:EP date:friday time:midnight note:Chall
```

It does two things:

1. **Creates a Discord event**, named like `CBL: NØX vs 5*`. It appears under Events at the top of the server, in each member's own time zone. Tapping **Interested** gets a reminder when it starts, and the event's menu has **Add to Calendar** for Google, Outlook or a phone calendar.
2. **Opens the lineup post** in that league's schedule-lineups forum, titled like `NØX vs 5* 12/12 @ 10pm ET`, pinging the league's role, with the start time (shown in each reader's time zone) and a link to the event.

Times are Eastern. Midnight and times up to 5:59 AM count as the end of the given date's evening, so `date:12/4 time:midnight` is the midnight after Friday 12/4, and the title still says 12/4. Without am or pm, `9:30` means 9:30 PM. Times can be written `9pm`, `9:30pm`, `930pm`, `21:00` or `midnight`.

To cancel or move a game, edit or delete the event and the post in Discord; the bot keeps no record of them.

## Setup

1. Install Node.js 24 or later.
2. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and copy its bot token. No privileged intents are needed.
3. Invite it with the `bot` and `applications.commands` scopes. In the availability channel it needs View Channel, Send Messages, Add Reactions and Read Message History. For `/game` it needs Create Events in the server, and View Channel, Create Posts and Send Messages in Posts in both schedule-lineups forums (they are private, so add the bot to them).
4. Copy `.env.example` to `.env` and set `DISCORD_TOKEN` and `DISCORD_GUILD_ID` (right-click the server with Developer Mode on, Copy Server ID).
5. Add two emojis to the server named `keycap_11` and `keycap_12` (Discord has no standard 11 or 12).
6. Run:

```sh
npm install
npm start
```

Keep the process running; it only needs to be online when someone runs the command.

## Settings

- `SLOT_EMOJIS` is the seven reactions in order: 7, 8, 9, 10, 11, 12, unavailable. Each entry is a standard emoji, the name of one of the server's emojis, or a server emoji pasted as `<:name:id>` (type `\:name:` in Discord to get that). The emojis must belong to the server the bot posts in. Without this setting the bot uses 7️⃣ 8️⃣ 9️⃣ 🔟, the server emojis named `keycap_11` and `keycap_12`, and ❌.
- `POLL_TIMEZONE` decides what "today" is when working out dates, and the time zone `/game` times are in. Default `America/New_York`.
- `CBL_FORUM_ID` and `PXL_FORUM_ID` are each league's schedule-lineups forum (right-click it, Copy Channel ID). A league without one is refused by `/game`.
- `CBL_ROLE` and `PXL_ROLE` are the roles pinged in each league's lineup posts, by ID or exact name. Leave one unset for no ping.
- `TEAM_NAME` is the team name in post titles and events. Default `NØX`.
- Both commands are limited to members with Manage Messages by default; change that under Server Settings → Integrations.

## Docker

With `.env` filled in, on a machine with Docker:

```sh
docker compose up -d --build
```

The settings are read from `.env` at start; they are not baked into the image. `docker compose logs -f` shows the bot's output and `docker compose down` stops it.

Every push to `main` on GitHub also builds the image and publishes it as `ghcr.io/matrixcfg/availability-bot:latest` (see `.github/workflows/docker.yml`). To run that instead of building locally, replace `build: .` in `compose.yaml` with `image: ghcr.io/matrixcfg/availability-bot:latest`.

## Files

- `bot.mjs` registers both commands, posts the availability messages and reactions, and creates the game events and posts.
- `week.mjs` reads dates and works out which days `/availability` posts.
- `game.mjs` reads `/game` times and builds the post titles.

`npm test` checks `week.mjs` and `game.mjs`.
