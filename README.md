# Weekly Availability Bot

A self-hosted Discord bot for finding the best night and time for your group.

## What members see

The bot posts one NØX weekly card with a dated row for each day, live counts for every time slot, and a response count. The table uses the poll timezone and the best-overlap timestamp uses each viewer's local timezone.

- **Set my availability** opens a private date picker. Tap every time you can make. A checkmark indicates a selected time. Tap it again to clear it. **Unavailable all day** clears other selections for that day.
- **See who's available** opens the full weekly count grid and a date picker. Choose a date to view names under each time and who marked themselves unavailable. Members can view this before voting.
- The count grid and voting button labels use the poll's configured timezone. The voting view shows the corresponding times in the viewer's timezone, and individual rosters display localized timestamps. Midnight belongs to the end of the displayed evening.

## Install

1. Install Node.js 24.17 or later. Extract this project and open a terminal in its folder.
2. Create a dedicated application in the [Discord Developer Portal](https://discord.com/developers/applications). On its Bot page, reset the token and copy it into your local configuration. Leave privileged gateway intents off.
3. Under Installation, enable Guild Install with the bot and applications.commands scopes. Invite it to your server. In your availability channel, grant the bot View Channel, Send Messages, Read Message History, and Embed Links. If you use the optional role ping, the role must be mentionable or the bot must have permission to mention it.
4. Enable Developer Mode in Discord under User Settings → Advanced. Right-click your server and choose Copy Server ID.
5. Copy .env.example to .env. Set DISCORD_TOKEN and DISCORD_GUILD_ID. Keep the token private. The default timezone is America/New_York. Use an IANA time zone name if you change it.
6. Run the commands below. On Windows PowerShell, use npm.cmd if npm.ps1 is restricted.

```sh
npm install
npm start
```

The bot registers its slash command with the configured server on startup. Keep one process running on a machine that stays online. The SQLite database defaults to data/availability.sqlite and retains votes and message IDs across restarts.

## Commands

| Command | Behavior |
| --- | --- |
| /availability post | Posts the upcoming Monday-to-Sunday board in the current channel. Requires Manage Messages. |
| /availability post week:YYYY-MM-DD ping:@Team | Posts a specific Monday's week and optionally pings a role when the board is first posted. |
| /availability results | Privately shows the 10 highest-count slots and the total number of people who responded to the latest posted week by date. |
| /availability results day:Friday week:YYYY-MM-DD | Privately shows who voted for each time on Friday and who marked themselves unavailable. The week option can be omitted. |

On Monday, the default post targets the following Monday. Pass today's date to post the current week. To refresh or recreate the board, rerun the post command with the same Monday and channel. When upgrading from the seven-post layout, keep your database and rerun the post command for each week you want to put on a board. Existing votes carry over and the old buttons still work. Back up the database before moving the bot to a new host. Stop the process before copying the database directory.

Run npm test to check calendar handling and vote storage locally. For a live smoke test, post in a test channel, use both buttons from desktop and mobile with two accounts, check the public counts and private results, restart the bot, and verify the board still accepts votes.
