# Weekly Availability Bot

Posts the clan's availability check: which hours, 7 PM to midnight, each member can play.

The pictures below are mockups with made-up names. `python docs/mockups/render.py` redraws them (it needs Microsoft Edge and Pillow).

## How it works

`/availability` posts one message per day, each with seven reactions (7, 8, 9, 10, 11, 12 and ❌ for can't make it), then a closing line:

![Availability posts, one per day, with hour reactions](docs/images/availability.png)

Members react on each day with every hour they can play. Discord shows the count on each reaction; hover over one (or long-press on mobile) to see who picked it. The bot stores nothing: the reactions are the record.

## Choosing the days

| Command | Posts |
| --- | --- |
| `/availability` | Monday to Sunday, starting today if today is Monday and otherwise on the coming Monday |
| `/availability start:12/14` | Seven days from that date, so a week can go up one or two weeks ahead |
| `/availability start:friday end:sunday` | Every day from start to end |

Dates can be written `12/14`, `12/14/2026`, `2026-12-14`, or as a weekday (`friday`, `fri`), which means the next one, counting today. A range can be up to 14 days and must start within the next 60 days. Add `ping:@Role` to any of these to notify a role in the closing line.

## One set of days per channel

Each availability channel holds a single set of day posts, the days still to come. Every `/availability` run:

- posts only the days asked for that are not up yet. Days already up keep their posts and reactions.
- removes the bot's posts for days that have passed.
- moves the closing line to the bottom, naming every day now up (and pinging the role, if given).

So `/availability` on a Saturday posts next week and clears Monday to Friday, while Saturday and Sunday stay. To add a couple of days that were not listed, give just those days: `/availability start:12/14 end:12/15` adds Monday 12/14 and Tuesday 12/15 under the days already up. New days always go at the bottom, so add days later than the ones up to keep them in date order.

The bot only removes its own posts, and only looks through the channel's latest 100 messages for them. Members' posts, such as their own availability posts, are left alone.

## Scheduling a game

`/game` puts a locked-in league game on the calendar:

```
/game league:CBL opponent:5* date:12/12 time:10pm size:6v6
/game league:PXL opponent:EP date:friday time:midnight size:5v5 note:Chall
```

![Typing /game in Discord](docs/images/game-command.png)

The lineup post it makes:

![A lineup post with six spots, one open, and two subs](docs/images/lineup-post.png)

It does four things:

1. **Creates a Discord event**, named like `CBL: NØX vs 5*`. It appears under Events at the top of the server, in each member's own time zone. Tapping **Interested** gets a Discord reminder when it starts.
2. **Opens the lineup post** in that league's schedule-lineups forum, titled like `NØX vs 5* 12/12 @ 10pm ET`, pinging the league's role, with the start time (shown in each reader's time zone), a link to the event, a **Google Calendar** link and a calendar file, `add-to-calendar.ics`. On a phone, open the file: it offers to add the game to the phone's calendar, with a reminder 30 minutes before. (The Google link opens in Discord's own browser, which is not signed in to Google, so it is for computers.)
3. **Picks the lineup from availability.** It finds that day's availability post in the league's availability channel, whether the bot posted it or a member did, and takes everyone who reacted to the game's hour (10 for a 10pm game, 12 for midnight; a 9:30 game uses 9), leaving out anyone who also reacted ❌. `size` sets how many go in the lineup: 5 for `5v5`, 6 for `5v5+` and `6v6`. They are picked at random, and everyone else who reacted is listed as a sub; with 10 available for a 6v6, that is 6 in the lineup and 4 subs. If too few reacted, the post says how many short it is.

   A post counts as that day's when its text has the date as M/D (`Monday 12/7`, `12/07`) and it has hour reactions; the newest one wins. Each reaction's hour is read from the emoji: 7️⃣ to 🔟, clock faces 🕖 to 🕛, ❌ ✖️ 🚫 ⛔ for can't make it, and server emojis whose name holds the hour (`keycap_11`, `7_`, `10`, `seven`). So a post using the server's `7_` … `12` emojis works the same as the bot's own. The post lists the lineup one player per line, numbered 1️⃣ to 6️⃣ with unfilled spots shown as *open*, then the subs together on one line after 🔄, the way leaders post lineups by hand. Lineup and subs are all mentioned, so they get a notification and follow the post. The list is taken once, when the post is made; anyone reacting later is not added. Games outside 7pm to 12:59am, or days without an availability post, say so instead.
4. **Clears the post's followers 4 hours after the start.** Pinging a role in a post makes everyone in it follow the post; once the game is over the bot removes them all, so old games drop out of everyone's thread list. Anyone can still open the post, and posting in it follows it again.

Times are Eastern. Midnight and times up to 5:59 AM count as the end of the given date's evening, so `date:12/4 time:midnight` is the midnight after Friday 12/4, and the title still says 12/4. Without am or pm, `9:30` means 9:30 PM. Times can be written `9pm`, `9:30pm`, `930pm`, `21:00` or `midnight`.

To cancel or move a game, edit or delete the event and the post in Discord. The bot only remembers when to clear each post's followers; a deleted post is skipped, and a moved game is still cleared 4 hours after the time first given.

Add `test:True` to try `/game` in the live server without bothering anyone: the post and event are marked `[TEST]`, and the role and player mentions show but notify nobody. Changes to a test post's lineup stay silent too.

## Changing a lineup

The lineup post has two buttons anyone can use for themselves:

- **Take open spot** puts you in the first open spot (moving you up if you were a sub). It only shows while a spot is open.
- **Drop out** takes you out. Your spot goes to the first sub, or shows as *open* if there are none.

![Someone takes the open spot, then a starter drops out and a sub moves up](docs/images/lineup-buttons.gif)

Leaders can change anyone with `/lineup`, run inside the game's post:

| Command | Does |
| --- | --- |
| `/lineup add player:@X` | Puts X in the first open spot; a sub moves up |
| `/lineup remove player:@X` | Takes X out; the first sub moves up, or the spot opens |
| `/lineup swap out:@A in:@B` | Puts B in A's spot; if B was a sub, A takes B's place on the subs |

![A Leader swapping a starter for a sub with /lineup](docs/images/lineup-command.png)

Each change redraws the post and says what changed in the thread, pinging only whoever just got a spot. Once the game's followers are cleared (4 hours after the start), its lineup can no longer be changed.

## Setup

1. Install Node.js 24 or later.
2. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and copy its bot token. Under Bot, turn on **Message Content Intent** (to read availability posts members make) and **Server Members Intent**: Discord only lists a thread's followers to bots that have it.
3. Invite it with the `bot` and `applications.commands` scopes. In the availability channel it needs View Channel, Send Messages, Add Reactions and Read Message History. For `/game` it needs Create Events in the server, and View Channel, Create Posts, Send Messages in Posts, Attach Files (for the calendar file) and Manage Posts (to clear followers) in both schedule-lineups forums (they are private, so add the bot to them).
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
- `CBL_AVAILABILITY_ID` and `PXL_AVAILABILITY_ID` are each league's availability channel, where `/availability` is posted. `/game` reads that day's post there to list who can play. Leave one unset to skip the list. Only the latest 100 messages in the channel are searched.
- `CBL_ROLE` and `PXL_ROLE` are the roles pinged in each league's lineup posts, by ID or exact name. Leave one unset for no ping.
- `TEAM_NAME` is the team name in post titles and events. Default `NØX`.
- `DATA_DIR` is where the bot keeps `bot.db`, the SQLite file listing which posts still need clearing. Default `data`.
- `LEADER_ROLE` is the role allowed to use the bot, by ID or exact name. Default `Leaders`. Anyone without it (or Administrator) is turned away. Separately, Discord only shows the commands to members with Manage Messages until you change that under Server Settings → Integrations; setting them to the Leaders role there hides them from everyone else.

## Docker

With `.env` filled in, on a machine with Docker:

```sh
docker compose up -d --build
```

The settings are read from `.env` at start; they are not baked into the image. `docker compose logs -f` shows the bot's output and `docker compose down` stops it. The compose file mounts a volume at `/app/data` so `bot.db` survives updates.

Every push to `main` on GitHub also builds the image and publishes it as `ghcr.io/matrixcfg/availability-bot:latest` (see `.github/workflows/docker.yml`). To run that instead of building locally, replace `build: .` in `compose.yaml` with `image: ghcr.io/matrixcfg/availability-bot:latest`.

## Files

- `bot.mjs` registers both commands, posts the availability messages and reactions, and creates the game events and posts.
- `week.mjs` reads dates and works out which days `/availability` posts.
- `game.mjs` reads `/game` times and builds the post titles.
- `lineup.mjs` holds a game's lineup and the add, remove and swap rules.
- `store.mjs` keeps lineups and the list of posts to clear in SQLite (Node's built-in `node:sqlite`).
- `docs/mockups/render.py` draws the README's pictures into `docs/images`.

`npm test` checks `week.mjs`, `game.mjs`, `lineup.mjs` and `store.mjs`.
