# Weekly Availability Bot

A self-hosted Discord bot for finding the best night and time for your group.

## What members see

The bot posts one board per week. The board shows live counts for each night and the times with the most overlap. All times use the poll's configured timezone. Midnight belongs to the end of the displayed evening.

Choose a day from the dropdown to open a private editor. Tap every time you can make. Selected times have a checkmark and appear in the editor's summary. Tap a selected time to clear it. Tapping Unavailable clears your times for that day, and tapping a time clears Unavailable.

Select **See who’s available** on the weekly board and choose a date to privately view the names under each time and who marked themselves unavailable. Anyone who can use the board can open the roster, including members who have yet to vote.

## Install

1. Install Node.js 24.17 or later. Extract this project and open a terminal in its folder.
2. Create a dedicated application in the [Discord Developer Portal](https://discord.com/developers/applications). On its Bot page, reset the token and copy it into your local configuration. Leave privileged gateway intents off.
3. Under Installation, enable Guild Install with the bot and applications.commands scopes. Invite it to your server. In your availability channel, grant the bot View Channel, Send Messages, and Read Message History. If you use the optional role ping, the role must be mentionable or the bot must have permission to mention it.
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

Run npm test to check calendar handling and vote storage locally. For a live smoke test, post in a test channel, use the day dropdown from two accounts, check the public counts and private results, restart the bot, and verify the board still accepts votes.
