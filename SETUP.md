# Adding Roll Call to your server

Roll Call runs your team's week on Discord:

- **Availability.** Every Saturday it posts next week's availability: one message per day, with a reaction for each hour from 7 PM to midnight. It reminds anyone who hasn't reacted.
- **Games.** `/game` creates a Discord event and a lineup post, filled from whoever said they're free at that hour.
- **Lineups.** Players take a spot, join the subs or drop out with buttons. Leaders change the lineup with `/lineup`. A **History** button shows leaders every change and who made it.
- **Extras, all optional.** A player info list (Activision IDs, platforms, Twitch), a My games button that shows each player their own games, private tickets to the leaders, Twitch go-live posts and Modern Warfare patch notes.

Setting it up takes about 10 minutes. You need **Manage Server** in the server you're adding it to.

## Quick start

1. **[Invite Roll Call](https://discord.com/oauth2/authorize?client_id=1574167891765624842&scope=bot+applications.commands&permissions=26757646511168)**, pick your server, leave every permission ticked, and press **Authorize**.
2. If your lineup forum or availability channel is private, add Roll Call to it (see [Step 2](#step-2-let-it-into-private-channels)).
3. In any channel, run `/setup team` to set your team name and time zone.
4. Run `/setup league` once for each league you play in.
5. Run `/setup leaders` to say which role runs the team.

That's enough for availability, games and lineups. The rest of this page goes through each step in detail, then covers the optional extras and what to do if something doesn't work.

---

## Before you start

Have these ready in your server. Make any that are missing first; the bot uses the channels and roles you already have.

| You need | What it's for | Example |
| --- | --- | --- |
| A **forum channel** for each league | Each game gets its own lineup post here | `#schedule-lineup` |
| A **text channel** for each league's availability | The weekly availability posts go here | `#availability` |
| A **role** for each league's players | Pinged for games and availability; only people with it can be in that league's lineups | `@CBL` |
| A **role** for your leaders | They can schedule games and change lineups | `@Leaders` |
| *Optional:* a **text channel** for tickets | Members open private tickets to the leaders here. It must be a normal text channel, not a forum or announcement channel | `#tickets` |

Two leagues can share a channel or a role, but each league usually gets its own. A league doesn't need an availability channel, but without one `/game` can't pick the lineup for you, and the weekly posts don't go up.

## Step 1: Invite the bot

1. Open the invite link: **[Invite Roll Call](https://discord.com/oauth2/authorize?client_id=1574167891765624842&scope=bot+applications.commands&permissions=26757646511168)**.
2. Under **Add to server**, choose your server. Only servers where you have Manage Server are listed.
3. Press **Continue**. Leave every permission ticked: each one is used, and the list below says what for. Press **Authorize**.

Roll Call joins with a role of its own, also called Roll Call, that carries those permissions.

<details>
<summary>What each permission is for</summary>

| Permission | Used for |
| --- | --- |
| View Channels, Send Messages, Read Message History | Posting and reading its posts and the availability reactions |
| Add Reactions | Putting the hour reactions on each availability day |
| Manage Messages | Taking a player's reactions off the availability posts when they leave the server or lose the league's role |
| Embed Links | Player info list, Twitch posts, patch notes |
| Attach Files | The calendar file on each lineup post, so phones can add the game to their calendar |
| Send Messages in Threads, Manage Threads | Posting in lineup posts, and clearing their followers once a game is over |
| Create Private Threads | Tickets, which open as private threads |
| Mention Everyone | Pinging a role that isn't set to "Allow anyone to @mention this role" (it never pings @everyone) |
| Create Events, Manage Events | The Discord event for each game, and moving or cancelling it |
| Create Expressions | Adding the 11 and 12 emojis it reacts with, if your server doesn't have them |

</details>

## Step 2: Let it into private channels

The permissions from the invite apply across the server, but a channel's own settings come first. If a channel blocks @everyone from seeing it, or from sending in it, Roll Call is blocked too. Many lineup forums and leader channels are set up that way.

For each channel the bot uses that @everyone can't fully use:

1. Right-click the channel (on a phone, long-press it) and choose **Edit Channel**, then **Permissions**.
2. Under **Roles/Members**, press **+** and add **Roll Call**.
3. Turn on (green ✓) the permissions for that kind of channel:

| Channel | Turn on for Roll Call |
| --- | --- |
| Lineup forum | View Channel, Create Posts, Send Messages in Posts, Manage Posts, Attach Files, Read Message History |
| Availability channel | View Channel, Send Messages, Add Reactions, Read Message History, Manage Messages |
| Tickets channel | View Channel, Send Messages, Create Private Threads, Send Messages in Threads, Manage Threads |
| Player info, Twitch or patch notes channel | View Channel, Send Messages, Embed Links |

4. Press **Save Changes**.

You don't need to remember this. `/setup league`, `/setup twitch` and `/setup patchnotes` check the channels you give them, and `/mygames post`, `/tickets post` and `/playerinfo post` check theirs. Each tells you what is still missing, using the names in this table.

## Step 3: Set your team name and time zone

```
/setup team name:NØX timezone:America/New_York
```

- **name** goes in game titles and events, like `NØX vs 5* 12/12 @ 10pm ET`. It starts as your server's name.
- **timezone** decides when the weekly posts go up and what time `/game` means. Start typing a city and pick from the list: `America/New_York` (Eastern), `America/Chicago` (Central), `America/Denver` (Mountain), `America/Los_Angeles` (Pacific), `Europe/London`. It starts as `America/New_York`.

You can give one of them and leave the other as it is.

## Step 4: Add your leagues

Run this once for each league:

```
/setup league name:CBL forum:#schedule-lineup role:@CBL availability:#availability
```

- **name**: what you call the league, like `CBL`. Leaders pick it when they run `/game`.
- **forum**: the forum its lineup posts go in.
- **role**: its players. They are pinged for games and new availability weeks, and only they can be in this league's lineups.
- **availability** (optional): the text channel its weekly availability goes in.

The pickers only list forum channels for `forum` and text channels for `availability`. If yours isn't listed, it's the wrong type of channel, or the bot can't see it yet ([Step 2](#step-2-let-it-into-private-channels)).

> **Heads up:** giving a league an availability channel posts a week there within 5 minutes and pings the league's role. Add it when you're ready for your players to see it.

From then on the bot runs that channel for you. The first week it posts is this week (Monday to Friday) or next week (from Saturday noon); on a Saturday morning it waits until noon.

To change a league, run `/setup league` again with the same name. To remove one, run `/setup remove-league`; its old posts stay where they are.

## Step 5: Choose your leaders

```
/setup leaders action:Add role:@Leaders
```

Leaders can use `/game`, `/lineup`, `/availability`, `/mygames`, `/playerinfo`, `/tickets` and `/twitch`. Run it again to add more leader roles, or with `action:Remove` to take one off. Anyone with Manage Server can always use them, and only they can use `/setup`.

**Let your leaders see the commands.** Discord shows the leader commands only to members who can Manage Messages. If your leaders already have that, skip this. Otherwise, for each leader command:

1. Open **Server Settings → Integrations → Roll Call**, and click the command.
2. Press **Add Roles or Members**, pick your leader role, and set it to ✓.
3. If **@everyone** is listed for that command, set it to ✗, so only leaders see it.
4. Press **Save Changes**.

This only decides who sees the commands in the list. Members who aren't leaders can't run them either way.

The leader commands:

| Command | What it does |
| --- | --- |
| `/game` | Schedules a game: its event, its lineup post, and the lineup picked from availability |
| `/lineup add`, `sub`, `remove`, `swap` | Changes the lineup. Run it inside the game's post |
| `/lineup move`, `cancel` | Moves the game to a new time, or cancels it. Run it inside the game's post |
| `/availability` | Posts a week of availability by hand, in the channel you run it in |
| `/mygames post` | Posts the button players press to see the games they're in |
| `/playerinfo post`, `edit`, `remove` | Posts the player info list, or changes someone's entry |
| `/tickets post` | Posts the button members press to open a ticket |
| `/twitch add`, `remove`, `list` | Chooses whose streams get go-live posts |

## Step 6: Check it

```
/setup show
```

This lists everything you've set. Then try a game without pinging anyone:

```
/game league:CBL opponent:Test date:saturday time:9pm size:5v5 test:True
```

`test:True` marks the post **[TEST]** and pings nobody. To clean up, run `/lineup cancel` inside the post, which deletes its event, then delete the post.

---

## Optional extras

### Let more roles into every lineup

If someone without a league's role can still fill in for any league (a "random 6th", say), give them a role and add it:

```
/setup lineup-role action:Add role:@R6
```

### Player info list

In a channel like `#player-info`, a leader runs:

```
/playerinfo post
```

This posts a list of everyone's Activision ID, platform and Twitch, with a button for each member to add or update their own. Anyone can copy someone's info with the **Copy someone's info** button, or by right-clicking (on a phone, long-pressing) a member or one of their messages and choosing **Apps → Player info**. Both work on a phone. If your server has emojis named `pc`, `playstation` and `xbox`, they're shown in place of the platform names.

### My games

In a text channel your players can see, a leader runs:

```
/mygames post
```

This posts one message with a **My games** button. When a player presses it, they see the games they're in, as a starter or a sub, soonest first, with the time and a link to each lineup. Only they see their list, so the channel stays at one message. Cancelled games drop off, and so do games 4 hours after they start.

### Tickets

In a text channel members can see, a leader runs:

```
/tickets post
```

Members press **Open a ticket** and write what they need. It opens a private thread with them and your leaders. Members need **Send Messages in Threads** in that channel to answer; `/tickets post` warns you if they don't have it.

### Twitch go-live posts

```
/setup twitch channel:#live-streams ping:@Stream-Alerts
```

Then add streamers with `/twitch add channel:theirname`. Anyone who puts their Twitch in the player info list is added automatically. Each post comes down a few minutes after the stream ends. Leave out `ping` to post without pinging. To turn it off, run `/setup twitch` with no channel.

### Modern Warfare patch notes

```
/setup patchnotes channel:#patch-notes ping:@Patch-Notes
```

New multiplayer patch notes from callofduty.com are posted as they come out. Run it with no channel to turn them off.

---

## What happens each week

All times are in your server's time zone.

| When | What Roll Call does |
| --- | --- |
| **Saturday, noon** | Posts next week's availability and pings the league's role |
| **Sunday, 6 PM** | Pings everyone with the league's role who hasn't reacted on every day of next week, and sends each of them a direct message |
| **Wednesday, 6 PM** | Does the same for anyone still missing from the rest of this week |
| **Monday, noon** | Removes last week's posts |

Players react with every hour they can play on each day, or ❌ for a day they can't. A reminder drops each name as that player reacts, and disappears once everyone has.

If a player leaves the server or loses the league's role, their reactions come off this week's and next week's posts within about 5 minutes. The same goes for anyone who reacts without the league's role or a role added with `/setup lineup-role`.

For each game, the lineup is reposted 5 to 10 minutes before the start, pinging the players and subs. If someone in the lineup later takes that hour off their availability, they come out of the lineup and the first sub moves up; the post says so. Once the game is over, its followers are cleared so the post drops out of everyone's thread list.

## Something not working?

| What you see | What to do |
| --- | --- |
| The commands don't show up | Wait a minute, then restart Discord (Ctrl+R on a computer). Check Server Settings → Integrations → Roll Call to see who each command is shown to. |
| "The bot is not set up here yet" | Someone with Manage Server runs `/setup show`, then the steps above. |
| "Only … can use this" | Add that person's role with `/setup leaders`. |
| "The bot needs …", "The bot still needs …" or "I need …" | Add Roll Call to that channel with the permissions it names ([Step 2](#step-2-let-it-into-private-channels)). |
| No availability week went up | Check `/setup show` lists an availability channel for that league, and that the bot can post there. To post it now, run `/availability week:This week` (or `Next week`) in that channel; add `ping:@Role` to ping the players. If it can't post, it says why. |
| The lineup came out empty | Nobody reacted to that hour on that day, or the people who did don't have the league's role. Availability covers 7 PM to midnight, so a game outside those hours always starts empty. Players can still press **Take open spot**. |
| Reminders don't ping anyone | Make sure the league's role is right in `/setup show`; reminders go to members who have it. |
| The 11 and 12 reactions show as 🕚 and 🕛 | The bot couldn't add its emojis: it needs **Create Expressions**, and two free emoji slots. Give the Roll Call role that permission (Server Settings → Roles), then run `/setup league` again for that league. Or add emojis named `keycap_11` and `keycap_12` yourself. Weeks already posted keep 🕚 and 🕛; new weeks use the emojis. |
| Twitch posts don't appear | Run `/twitch list`: it says where posts go and who is on the list. Set a channel with `/setup twitch` first. |

Still stuck? [Open an issue](https://github.com/matrixcfg/availability-bot/issues) and say what you ran and what the bot replied.

## What Roll Call keeps

- Your server's setup from `/setup`.
- For each lineup post, who is in it, until the game is over, and each change to it (for the History button) for 30 days.
- Which availability weeks and reminders it has posted, so it can remove them later, and who it sent a reminder to, so nobody gets the same one twice.
- For each lineup, who was available when it was made, so it can take them out if they take that hour off later.
- The player info members choose to add, until they leave the server or a leader removes it.
- Your Twitch list.

It never keeps what members write in tickets. Beyond that, it keeps no copy of who reacted to what: the reactions on the posts are the record.

## Removing Roll Call

Kick it from the server: in **Server Settings → Members**, find Roll Call, open its **⋯** menu and choose **Kick**. Or right-click it in the member list. Its posts stay. To remove your server's saved setup and player info too, [open an issue](https://github.com/matrixcfg/availability-bot/issues) with your server's name.
