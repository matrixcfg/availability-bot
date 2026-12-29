# Roll Call

**[Add Roll Call to your server →](SETUP.md)**

Roll Call is a Discord bot that posts a team's availability check: which hours, 7 PM to midnight, each member can play. It also schedules league games, posts when members go live on Twitch, and posts Modern Warfare multiplayer patch notes.

The pictures below are mockups with made-up names. `python docs/mockups/render.py` redraws them (it needs Microsoft Edge and Pillow).

## How it works

Availability goes up a week at a time, Monday to Sunday: one message per day, each with seven reactions (7, 8, 9, 10, 11, 12 and ❌ for can't make it), then a closing line:

![Availability posts, one per day, with hour reactions](docs/images/availability.png)

Members react on each day with every hour they can play. Discord shows the count on each reaction; hover over one (or long-press on mobile) to see who picked it. The reactions are the record: the bot keeps no copy of who picked what.

## The weekly rotation

The bot keeps each league's availability channel (`/setup league`) on its own, in the server's time zone:

| When | What happens |
| --- | --- |
| **Saturday, noon** | Next week goes up under this week, and the closing line pings the league's role. |
| **Sunday, 6pm** | Players with the league's role who haven't reacted on any day of next week get pinged in one message under it. |
| **Wednesday, 6pm** | Anyone still missing from this week gets pinged again; this message replaces Sunday's. |
| **Monday, noon** | Last week's posts are removed, leaving just the new week. Noon, not midnight, so a Sunday midnight game still has its post. |

So the channel holds one week, or two from Saturday noon to Monday noon. A week that is already up is never posted again, and that includes a week a member posted by hand: any message naming one of the week's dates (like `Monday 12/7`) with hour reactions counts. The bot remembers each week it posts (in `bot.db`), so a busy channel where chat pushes the posts out of view never gets a week twice, and old weeks are still removed. It only ever removes its own posts; members' posts are left alone. A week posted by hand is spotted among the channel's latest 100 messages.

The bot checks every 5 minutes, so it catches up after a restart. If it was offline over Saturday noon, the week goes up as soon as it is back.

A nudge pings players who haven't reacted on every day of the week still to come (on Wednesday, Monday and Tuesday no longer count); an hour or ❌ both count as a react, and a day posted twice counts a react on either post. It needs the league's role and **Server Members Intent**. It works the same for a week a member posted by hand: their day posts (naming the dates, with hour reactions) are read like the bot's. Nobody missing means no message. Each player a nudge names also gets a direct message from the bot linking to the week (once per nudge; players with direct messages from server members turned off are skipped). A week posted less than 6 hours before a nudge is due skips that nudge, so players get time to react first. While a nudge is up, it drops each player's name once they have reacted on every day (the edit pings nobody), and it is removed once everyone it named has. Otherwise it comes down with its week on Monday at noon.

Within about 5 minutes, the bot also takes reactions off this week's and next week's posts when the person has left the server, or has neither the league's role nor one of the roles allowed in every lineup (`/setup lineup-role`). They have to react again if they get the role back. It needs **Manage Messages** in the channel. If the people it would unmark for their roles outnumber the players who reacted, it leaves them and logs why: the league's role is probably set wrong, and reactions taken off cannot be put back.

`/availability` does the same by hand, in any channel: it posts a week if it is not up yet and removes the bot's posts for weeks that are over.

| Command | Posts |
| --- | --- |
| `/availability` | This week on a Monday, otherwise next week |
| `/availability week:This week` | This week (Monday to Sunday, even if some days have passed) |
| `/availability week:Next week` | Next week |

Add `ping:@Role` to notify a role in the closing line.

## Scheduling a game

`/game` puts a locked-in league game on the calendar:

```
/game league:CBL opponent:5* date:12/12 time:10pm size:6v6
/game league:PXL opponent:EP date:12/12 time:12am size:5v5 note:Chall
```

![Typing /game in Discord](docs/images/game-command.png)

The lineup post it makes:

![A lineup post with six spots, one open, and two subs](docs/images/lineup-post.png)

It does four things:

1. **Creates a Discord event**, named like `CBL: NØX vs 5*`. It appears under Events at the top of the server, in each member's own time zone. Tapping **Interested** gets a Discord reminder when it starts.
2. **Opens the lineup post** in that league's schedule-lineups forum, titled like `NØX vs 5* 12/12 @ 10pm ET`, pinging the league's role, with the start time (shown in each reader's time zone), a link to the event, a **Google Calendar** link and a calendar file, `add-to-calendar.ics`. On a phone, open the file: it offers to add the game to the phone's calendar, with a reminder 30 minutes before. (The Google link opens in Discord's own browser, which is not signed in to Google, so it is for computers.)
3. **Picks the lineup from availability.** It finds that day's availability post in the league's availability channel, whether the bot posted it or a member did, and takes everyone who reacted to the game's hour (10 for a 10pm game, 12 for midnight; a 9:30 game uses 9), leaving out anyone who also reacted ❌, and anyone without the league's role or `R6` (the random 6th). `size` sets how many go in the lineup: 5 for `5v5`, 6 for `5v5+` and `6v6`. They are picked at random, and everyone else who reacted is listed as a sub; with 10 available for a 6v6, that is 6 in the lineup and 4 subs. If too few reacted, the post says how many short it is.

   A post counts as that day's when its text has the date as M/D (`Monday 12/7`, `12/07`) and it has hour reactions; the newest one wins. Each reaction's hour is read from the emoji: 7️⃣ to 🔟, clock faces 🕖 to 🕛, ❌ ✖️ 🚫 ⛔ for can't make it, and server emojis whose name holds the hour (`keycap_11`, `7_`, `10`, `seven`). So a post using the server's `7_` … `12` emojis works the same as the bot's own. The post lists the lineup one player per line, numbered 1️⃣ to 6️⃣ with unfilled spots shown as *open*, then the subs together on one line after 🔄, the way leaders post lineups by hand. Lineup and subs are all mentioned, so they get a notification and follow the post. The list is taken once, when the post is made; anyone reacting later is not added. Games outside 7pm to 12:59am, or days without an availability post, say so instead.
4. **Clears the post's followers 4 hours after the start.** Pinging a role in a post makes everyone in it follow the post; once the game is over the bot removes them all, so old games drop out of everyone's thread list. Anyone can still open the post, and posting in it follows it again.

Times are in the server's time zone (`/setup team`), and the date and time are taken as written: `date:12/9 time:12am` is the midnight that starts 12/9 (the night of Tuesday 12/8), and the title says `12/9 @ 12am`. `midnight` means the same as `12am`. A game from 12am to 12:59am still takes its lineup from the evening before: 12/8's 12 reacts. The reply to `/game` shows the full day and time it scheduled, in your own time zone, so a wrong day is easy to spot. Without am or pm, `9:30` means 9:30 PM. Times can be written `9pm`, `9:30pm`, `930pm`, `21:00`, `12am` or `midnight`.

To cancel or move a game, edit or delete the event and the post in Discord. The bot only remembers when to clear each post's followers; a deleted post is skipped, and a moved game is still cleared 4 hours after the time first given.

Add `test:True` to try `/game` in the live server without bothering anyone: the post and event are marked `[TEST]`, and the role and player mentions show but notify nobody. Changes to a test post's lineup stay silent too.

## Changing a lineup

The lineup post has buttons anyone can use for themselves:

- **Take open spot** puts you in the first open spot (moving you up if you were a sub). It only shows while a spot is open.
- **Join subs** adds you to the end of the subs. It shows once every spot is taken; a starter who taps it moves to the subs and the first sub takes their spot.
- **Drop out** takes you out (of the lineup or the subs). Your spot goes to the first sub, or shows as *open* if there are none.

![Someone takes the open spot, then a starter drops out and a sub moves up](docs/images/lineup-buttons.gif)

Leaders can change anyone with `/lineup`, run inside the game's post:

| Command | Does |
| --- | --- |
| `/lineup add player:@X` | Puts X in the first open spot; a sub moves up |
| `/lineup sub player:@X` | Adds X to the end of the subs; if X was a starter, the first sub takes their spot (or it opens) |
| `/lineup remove player:@X` | Takes X out of the lineup or the subs; for a starter, the first sub moves up, or the spot opens |
| `/lineup swap out:@A in:@B` | Puts B in A's spot; if B was a sub, A takes B's place on the subs |
| `/lineup move date: time:` | Moves the game: the title, Discord event, calendar links and file, and the follower clearing all follow, and the lineup is pinged with the new time |
| `/lineup opponent team:` | Changes the other team, e.g. once a `TBD` game has one: the title, Discord event, calendar links and file follow |
| `/lineup cancel` | Cancels the game: deletes its Discord event, marks the post cancelled, takes its buttons off (all but **History**) and pings the lineup |

![A Leader swapping a starter for a sub with /lineup](docs/images/lineup-command.png)

Each change redraws the post, and only the member who pressed the button or ran the command gets a note saying what changed, so the thread stays clear. Anyone else it puts in (a leader adding them, or a sub moving up) gets a direct message instead of a ping in the thread. Once the game's followers are cleared (4 hours after the start), its lineup can no longer be changed.

### Lineup history

The post also has a **📜 History** button. Everyone sees it, but only leaders (`/setup leaders`, or Manage Server) get an answer: a list only they can see of every change to that lineup, oldest first, each with its time. It shows when the post went up and with whom, every button press (*button*), every `/lineup` change and who made it, moves and cancelling, and players the bot took out itself (*automatic*: left the server, lost the role, or took the hour off). Anyone else who presses it is told only leaders can see it. It keeps working after the game and on a cancelled post. Each change is kept for 30 days. Posts made before the button existed get it when the bot next starts, with history only from then on. When the list outgrows a message, the latest changes are shown and the earlier ones counted.

Only members with the league's role or one of the server's lineup roles (`/setup lineup-role`; in NØX, `R6`) can be in a lineup: the buttons and `/lineup add`, `sub` and `swap` refuse anyone else, while **Drop out** and `/lineup remove` work for anyone.

Every 5 minutes, until the game starts, the bot also:
- takes out anyone who has lost those roles, the same way as `/lineup remove` (never when nobody has the league's role: that is taken as a wrong setting);
- takes anyone in the lineup out who takes the game's hour off the availability post or reacts ❌, the same way as `/lineup remove` (the first sub moves up and is pinged), with a line in the post saying so. Marking the hour again does not put them back: a leader adds them with `/lineup add` or `/lineup sub`. Someone added by hand who never reacted to that hour stays in. If three or more players drop off at once and nobody in the lineup is still marked for the hour, which looks like the reactions were cleared rather than everyone changing their mind, the post says so and nobody is taken out.

An hour before the start, and again 10 minutes before, the bot posts the lineup in the game's post (`⏰ Game starts in 10 minutes`), pinging the lineup and subs, so nobody has to scroll up past the chat to find it. Each player and sub also gets a direct message with the time and their spot (skipped for anyone with direct messages from the server turned off). Each reminder goes once; a game moved with `/lineup move` gets them again before its new time, and a game made less than 15 minutes before the hour reminder would end gets only the last one. A test post's reminders ping and message nobody.

![Just before the game, the bot posts the lineup again under the chat](docs/images/lineup-repost.png)

## Twitch go-live posts

When someone on the list goes live on Twitch, the bot posts it in the server's go-live channel (`/setup twitch`): their name, the stream title, the game, a preview and a **Watch stream** button. If the title or game changes, the post is redrawn. A few minutes after the stream ends, the post is deleted, so the channel shows only who is live now. The bot checks Twitch every minute.

Leaders choose who is on the list:

| Command | Does |
| --- | --- |
| `/twitch add channel:jflair_wo0` | Posts when that channel goes live (a name, `@name` or twitch.tv link all work) |
| `/twitch remove channel:jflair_wo0` | Stops posting for them, and takes down their live post if there is one |
| `/twitch list` | Shows the list, marking who is live |

The Twitch channels players give in player info are added to the list on their own, within 5 minutes (straight away when they save the form), and come off again when the player takes their Twitch off or leaves the server; `/twitch list` marks them "from player info". A channel added with `/twitch add` stays until `/twitch remove`. The list holds up to 100 channels.

A stream that drops and comes back within 3 minutes keeps its post. A post deleted by hand stays gone until that streamer's next stream. Each post pings the role given to `/setup twitch`, if any, and nobody otherwise. Each server has its own list.

To set it up, register an application at the [Twitch developer console](https://dev.twitch.tv/console/apps): any name, OAuth Redirect URL `http://localhost`, category Chat Bot, client type Confidential. Create a secret, then put the Client ID and secret in `.env` as `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`. One app serves every server. The bot needs View Channel, Send Messages and Embed Links in the posts channel.

## Scoreboard screenshots

Clan battles need the final scoreboard of every game as proof. The bot finds them in the VOD of the stream. A
scoreboard worker on a GPU machine does the scan; see [worker/README.md](worker/README.md). With an OpenAI key it
has OpenAI's vision model (`gpt-6.3-astra` by default) find each final scoreboard, pick its clearest frame and read
it, at a few dollars a series; without one it uses its own templates and OCR, for free. Only servers the bot's owner allows get it (`SCOREBOARD_GUILDS`), because
the worker is the owner's machine.

**How it works**

1. While the scoreboard channel is live, the bot matches the stream title to a lineup post by the opponent:
   `NØX vs Other Team` matches the post `NØX vs Other Team 12/27 @ 8pm EST`. Case, spaces and punctuation don't
   matter, but `Ø` and `*` do. Only games starting from 6 hours before to 3 hours after count.
2. If the title names no game, the bot picks the one lineup game the streamer was in that started during the stream,
   and says it matched by time. If there's more than one, it doesn't guess.
3. Once the stream has been offline for 2 minutes and Twitch's VOD of it has stopped growing (checked each minute),
   the worker downloads the VOD and finds the final scoreboards, usually starting 3 to 4 minutes after the stream ends.
4. Progress shows in one message in the lineup post, edited as it goes.
5. The results go in the lineup post and in the results channel. First comes a summary: games played, the series
   score and a VOD link. Then one message per game, giving the map, Victory or Defeat, the score and a timestamp
   link, with the screenshot attached exactly as it came from the video.
6. Anything the worker isn't sure of is marked ⚠️ with the reason, for a leader to check.
7. With league bonuses set (`/scoreboards bonuses`), the bonuses the scoreboards show are posted with the results.
   Those are 20+ kills, 4+ plants by one player, an opponent with 0 kills, a 6-0 map, and the series ones (3-0,
   Flawless, Reverse Sweep). The player table's names, kills, plants and defuses are read for this. A name is matched
   to a member's Activision ID from `/playerinfo`, clan tag aside; otherwise it's shown as read.
8. Bonuses the scoreboard can't show are claimed: aces, clutches, ninja defuses, executions, Comeback and Ice. The
   lineup post's results have a **Claim bonus** button. A player picks the bonus and gives the game and the VOD time,
   and the claim is posted there with **Approve** and **Turn down** buttons for leaders.

More than one teammate can be watched. When two of them stream the same game, the first VOD ready is scanned and the
others wait as backups. If that scan fails or finds no scoreboards, a backup is scanned instead; once a game's results
are posted, the backups stop. If the stream's title changes to a second opponent, each game goes to its own lineup post. A stream that drops and
restarts makes two VODs, and each posts its own games. If Twitch never posts a VOD (**Store past broadcasts** is
off), the bot says so in the lineup post after 3 hours. Each stream and each VOD is scanned once; a scan that keeps
failing is tried 6 times over about 90 minutes.

| Command (leaders) | Does |
| --- | --- |
| `/scoreboards setup channel:#results twitch:<channel> league:<name>` | Adds a Twitch channel the games are streamed on (one is needed the first time; run it again to add more), and sets the results channel. A forum gets one post per opposing team, named like the team; an existing post with that name is used. With `league:`, only that league's results go there |
| `/scoreboards scan vod:<link> [game:<lineup post>]` | Scans a VOD now, e.g. a game that wasn't streamed with the right title |
| `/scoreboards status` | The latest scans and how they're going |
| `/scoreboards cancel scan:<n>` | Stops a scan |
| `/scoreboards retry scan:<n>` | Runs a scan again |
| `/scoreboards bonuses league:<name> [preset:<CBL\|PXL\|None>] [bonus:<bonus> points:<n>]` | Shows a league's bonus points, or sets them: a preset replaces the list, and one bonus at a time changes it (0 turns it off) |
| `/scoreboards unwatch twitch:<channel>` | Stops watching one Twitch channel |
| `/scoreboards off` | Stops watching for game streams |

The bot needs Send Messages and Attach Files in the results channel, and Send Messages in Posts and Attach Files in
the lineup forums.

## Player info

`/playerinfo post`, run in a channel such as #player-info, posts a list of everyone's Activision ID, platform and Twitch with an **Add / update my info** button. Anyone can press it: a form opens (only they see it) asking for their Activision ID (`Name#1234567`), platform (PC, PlayStation or Xbox) and Twitch (optional), filled in with what they gave before. The list is sorted A to Z, ends with how many players are on each platform, and is redrawn after every change.

Discord's phone app can't select text, and its **Copy Text** copies a whole message and never an embed, so the list can't be copied from on a phone. Two ways round it, both open to everyone, both answering only to whoever asked: the **Copy someone's info** button next to **Add / update my info** gives a pick list of everyone on the list (by server name, A to Z, with their Activision ID under it), and **Player info** under **Apps**, when you long-press (or right-click) a person or one of their messages, does the same for that person. Either way the bot sends just that person's entry, laid out as in the list (mention, Activision ID, Twitch link, platform), as one message of its own, so long-press → **Copy Text** copies that one person, ready to paste in #roster.

| Command | What it does |
| --- | --- |
| `/playerinfo post` | Posts the list here; if it was posted somewhere else, that one is removed |
| `/playerinfo edit player:@name` | Opens the form for that person, filled in with their info, to add or change it |
| `/playerinfo remove player:@name` | Takes someone off the list |

People who leave the server drop off the list on their own, within 5 minutes. They also come out of the lineups of games still to come, the same way as `/lineup remove` (the first sub moves up), with a line in the post saying so; and a lineup is never picked with someone who has left.

Each player gets a block: their mention, Activision ID, Twitch link and platform on separate lines, like #roster, so it can be copied whole. If the server has emojis named `pc`, `playstation` and `xbox`, they are shown in place of the platform names, in the list and in the form's platform menu. When the list outgrows a message it carries on in another, with the button on the last one. The bot needs View Channel, Send Messages and Embed Links there.

## My games

`/mygames post`, run in a text channel players can see, posts one message with a **My games** button. A member who presses it gets a reply only they can see: every game they are in the lineup or subs for, soonest first, with its time, their spot (or place in the subs) and a link to the lineup post. A game shows from when `/game` posts it until its followers are cleared, 4 hours after the start; one that has started says so. Cancelled games are not shown. The list is worked out when the button is pressed, so it is always current and nothing is kept for it. The bot needs View Channel and Send Messages in that channel.

## Tickets

`/tickets post`, run in a text channel members can see, posts an **Open a ticket** button. Anyone who needs a leader presses it and types their question or issue in a form. The bot opens a private thread in that channel, named after them (never what it is about), adds them and everyone with a leader role (`/setup leaders`), and pings the leader roles with what they wrote. The rest of the server cannot see it, but anyone with Administrator or Manage Threads in that channel can: Discord shows them every private thread. In NØX that is also the Cannabear, FLAiR, Kuma, Sog and `Pack` roles, and the Sapphire and Green-bot bots.

Whichever leader is free presses **I've got this**: the button turns into *Handled by* their name and the thread says they have it, so the other leaders know. The member and the leaders talk in the thread. Either the member or a leader presses **Close ticket**, which locks and archives the thread (it is never deleted, so leaders can read it back). Sending the form again while a ticket is still open adds to that ticket instead of opening another.

![Opening a ticket: the button, the form, then the private thread where a leader takes it](docs/images/tickets.png)

What members write is only posted in their ticket: the bot does not save it or write it to its log. In the ticket's channel the bot needs View Channel, Send Messages, Create Private Threads, Send Messages in Threads and Manage Threads; members need Send Messages in Threads to answer in their ticket (`/tickets post` warns if @everyone does not have it).

## Patch notes posts

The bot posts new Modern Warfare multiplayer patch notes from [callofduty.com/patchnotes](https://www.callofduty.com/patchnotes) in each server's patch notes channel (`/setup patchnotes`), checking every 30 minutes. Warzone pages are ignored.

Call of Duty publishes patch notes two ways, and the bot catches both:

- **A new page** for each season or launch. The post has the title, date, banner and the page's multiplayer headings.
- **A dated update added to the top of the season's page** (`December 3, 2026`), split into GLOBAL, MULTIPLAYER, DMZ and so on. The post lists only the MULTIPLAYER changes, grouped by heading. An update with nothing for multiplayer is not posted. A long update shows its first 10 changes, then counts the rest by heading.

Every post has a **Full patch notes** button. The first time it runs, the bot notes everything already up and posts nothing, so the channel is not flooded with old notes; from then on it posts what is new (at most 3 at a time). It pings the role given to `/setup patchnotes`, if any. A server that turns patch notes on later gets the ones that come out after that.

It reads the pages' HTML, so a redesign of callofduty.com can break it. The log then says `Patch notes check failed`, once, and nothing is posted until it is fixed.

## Setup

The bot serves any server that invites it. Each server sets itself up with `/setup`; until it has, the other commands say so and the bot posts nothing there.

### Running the bot

1. Install Node.js 24 or later.
2. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications) and copy its bot token. Under Bot, turn on **Public Bot** (so other servers can invite it), **Message Content Intent** (to read availability posts members make) and **Server Members Intent**: Discord only lists a thread's followers, and who has a role (for the availability nudges), to bots that have it. A bot in 100 or more servers needs Discord's verification for those two intents.
3. Copy `.env.example` to `.env` and set `DISCORD_TOKEN`. For Twitch go-live posts, also set `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET` (see Twitch go-live posts): every server's posts use them.
4. Run:

```sh
npm install
npm start
```

Keep the process running: besides answering commands, it posts and clears the availability weeks on schedule, watches Twitch and checks for patch notes, for every server.

### Adding it to a server

**[SETUP.md](SETUP.md)** walks a server admin through it: inviting the bot, letting it into private channels, `/setup`, the optional extras, and what to do when something doesn't work. Point people there.

## Settings

`.env` holds what is the same for every server:

- `DISCORD_TOKEN`: the bot's token.
- `TWITCH_CLIENT_ID` and `TWITCH_CLIENT_SECRET`: the Twitch application's ID and secret. Leave them unset to turn go-live posts off everywhere.
- `SCOREBOARD_WORKER_URL` (like `http://<worker address>:8765`), `SCOREBOARD_WORKER_SECRET` and `SCOREBOARD_GUILDS` (server IDs, comma-separated): scoreboard screenshots. Without all three, and Twitch, `/scoreboards` isn't there.
- `DATA_DIR`: where the bot keeps `bot.db`, the SQLite file holding each server's setup, the lineups, which posts still need clearing, which availability weeks the bot posted, each server's Twitch list and player info, and which patch notes it has handled. Default `data`.
- `DISCORD_GUILD_ID`: only for a bot that ran before servers had their own setup. The first time the new version starts, it moves that server's old settings (`CBL_FORUM_ID`, `CBL_ROLE`, `CBL_AVAILABILITY_ID`, the same for `PXL`, `TEAM_NAME`, `POLL_TIMEZONE`, `LEADER_ROLE`, `LINEUP_ROLES`, `TWITCH_CHANNEL_ID`, `TWITCH_ROLE`, `PATCHNOTES_CHANNEL_ID`, `PATCHNOTES_ROLE` and `SLOT_EMOJIS`) and its player info, Twitch list and open tickets into that server's setup. After that those settings are not read again: change them with `/setup`.

Everything else is per server, with `/setup`. `/setup show` lists it. Weeks, nudges and the rotation run in each server's own time zone. `/game` searches only the latest 100 messages in a league's availability channel, so in a busy channel an older day post can be missed.

## Docker

With `.env` filled in, on a machine with Docker:

```sh
docker compose up -d --build
```

The settings are read from `.env` at start; they are not baked into the image. `docker compose logs -f` shows the bot's output and `docker compose down` stops it. The compose file mounts a volume at `/app/data` so `bot.db` survives updates.

Every push to `main` on GitHub also builds the image and publishes it as `ghcr.io/matrixcfg/availability-bot:latest` (see `.github/workflows/docker.yml`). To run that instead of building locally, replace `build: .` in `compose.yaml` with `image: ghcr.io/matrixcfg/availability-bot:latest`.

## Files

- `bot.mjs` registers the commands, posts the availability messages and reactions, and creates the game events and posts.
- `week.mjs` reads dates and works out which weeks should be up, and when.
- `availability.mjs` decides which weeks to post in an availability channel and which of the bot's old posts to remove, and writes the nudge for players who haven't reacted.
- `scoreboards.mjs` matches streams to lineup games, talks to the scoreboard worker and writes the results posts. `worker/` is the worker itself (Python).
- `twitch.mjs` talks to the Twitch API, decides when a live post goes up, is redrawn or comes down, and lays it out.
- `patchnotes.mjs` reads callofduty.com's patch notes, picks out what is new for multiplayer, and lays out the posts.
- `game.mjs` reads `/game` times and builds the post titles.
- `playerinfo.mjs` checks the player info form and lays out the list.
- `lineup.mjs` holds a game's lineup and the add, sub, remove and swap rules, and says when to repost it before the game.
- `tickets.mjs` writes the ticket panel and messages.
- `config.mjs` holds a server's setup: its leagues, roles and channels, and what `/setup show` says.
- `store.mjs` keeps each server's setup, lineups, the list of posts to clear, the availability weeks and their nudges, the Twitch list, player info and the patch notes already handled in SQLite (Node's built-in `node:sqlite`).
- `assets/` holds the `keycap_11` and `keycap_12` emoji images the bot adds to servers without them.
- `docs/mockups/render.py` draws the README's pictures into `docs/images`.

`npm test` checks `config.mjs`, `week.mjs`, `availability.mjs`, `game.mjs`, `lineup.mjs`, `twitch.mjs`, `patchnotes.mjs`, `playerinfo.mjs`, `tickets.mjs` and `store.mjs`.
