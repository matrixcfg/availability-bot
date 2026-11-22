# Weekly Availability Bot

Tracks which hours, 7 PM to midnight, each clan member can play in the coming week.

## How it works

`/availability` posts one card for the week. Each day lists who is available and for which hours, who is out, and the hours with the most overlap:

```
Availability · Nov 23 – 29

Monday, November 23
✅ @Matt 7–10
✅ @Canna all night
❌ @Someone
Most overlap: 7–10 (2 players)

Tuesday, November 24
No responses yet
...
🔒 Locked in
@Matt @Canna

[📊 Your availability]
```

**Your availability** opens a private picker that only you see. For each day, choose your hours from the menu (**All night** at the top picks all six) or tap **Can't make it**. Every change saves immediately and the card updates. Open it again any time to change your answers.

Hours are the ones you ticked, so `7–10` means 7, 8, 9 and 10 PM. All six hours show as `all night` and a single hour as `9 PM only`.

All hours are Eastern time. The card and the picker also show the 7 PM start in each viewer's own time zone (Discord converts it), so a Central member sees `6:00 PM`. Names and hours on the card stay in Eastern so everyone reads the same numbers.

### Locking in

**Lock in my times** in the picker marks your answers as final for that week. The card lists you under **🔒 Locked in**. You can still change your times afterwards, but each change is posted in the channel as a reply to the card, for example `🔁 @Matt changed their locked-in time for Monday, November 23: 7–10 → all night`. If `ADMIN_ROLE_ID` is set, that message pings the role. Locking in cannot be undone for that week.

The week posted starts today if today is Monday, otherwise on the coming Monday.

## Setup

1. Install Node.js 24 or later.
2. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and copy its bot token. No privileged intents are needed.
3. Invite it with the `bot` and `applications.commands` scopes. In the availability channel it needs View Channel, Send Messages and Embed Links.
4. Copy `.env.example` to `.env` and set `DISCORD_TOKEN` and `DISCORD_GUILD_ID` (right-click the server with Developer Mode on, Copy Server ID).
5. Run:

```sh
npm install
npm start
```

Keep the process running: the button only works while the bot is online. Answers are saved in `data/availability.json`, so they survive a restart. The bot remembers the last 12 cards.

## Docker

With `.env` filled in, on a machine with Docker:

```sh
docker compose up -d --build
```

The token and server ID are read from `.env` at start; they are not baked into the image. Answers are kept in the `data` volume, so they survive rebuilds. `docker compose logs -f` shows the bot's output and `docker compose down` stops it.

Every push to `main` on GitHub also builds the image and publishes it as `ghcr.io/matrixcfg/availability-bot:latest` (see `.github/workflows/docker.yml`). To run that instead of building locally, replace `build: .` in `compose.yaml` with `image: ghcr.io/matrixcfg/availability-bot:latest`.

## Options

- `/availability ping:@Role` notifies a role above the card. The command is limited to members with Manage Messages by default; change that under Server Settings → Integrations.
- `ADMIN_ROLE_ID` is the role pinged when a locked-in member changes their times. The role must be mentionable, or the bot needs Mention Everyone. Leave it unset to post the change without a ping.
- `POLL_TIMEZONE` is the time zone the hours are in, and decides what "today" is when picking the week. Default `America/New_York`.

## Files

- `bot.mjs` registers the command and handles the button and picker.
- `views.mjs` builds the card and the picker.
- `card.mjs` writes the card text for each day.
- `store.mjs` saves answers to the JSON file.
- `week.mjs` works out the Monday, the day titles and the week range.

`npm test` checks everything except the live Discord connection.
