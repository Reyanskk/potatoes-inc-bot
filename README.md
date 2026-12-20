# Potatoes INC. Starter Bot

Lightweight Discord bot for the new server: utility commands, role management, support tickets, welcome messages, and auto-replies.

Application / Bot: `Potatoes INC.・[By Reyansk]` (`1583443029245825064`)

## Invite link

> Invite the bot to the new server with the required permissions:

```
https://discord.com/oauth2/authorize?client_id=1583443029245825064&permissions=268553232&integration_type=0&scope=bot%20applications.commands
```

Permissions included: View Channels, Send Messages, Embed Links, Read Message History, Attach Files, Manage Roles, Manage Channels.

## Commands

| Command | What it does |
| --- | --- |
| `/ping` | Roundtrip and WebSocket latency |
| `/help` | List the available commands |
| `/serverinfo` | Server name, members, owner, roles, creation date, boosts |
| `/whois [user]` | User info card: username, ID, nickname, timestamps, roles, highest role, timeout |
| `/addrole user role` | Give a member a role *(requires Manage Roles)* |
| `/removerole user role` | Remove a role from a member *(requires Manage Roles)* |
| `/promote user [reason]` | Move a staff member up one staff rank *(Owner/Admin/Manage Roles)* |
| `/demote user [reason]` | Move a staff member down one staff rank *(Owner/Admin/Manage Roles)* |
| `/moderate …` | Warn / warnings / clearwarns / timeout / untimeout / kick / ban / unban / purge / slowmode / lock / unlock (also prefix `p!`, `P!`, `p`, `P`) |
| `/xp [user]` | Level, XP progress, and XP rank |
| `/levels` | Top 10 members by XP |
| `/poll question options [hours] [multiple]` | Create a native Discord poll |
| `/b-day set\|remove\|list\|channel` | Save/list birthdays and set the announcement channel |
| `/makequote text [user]` | Turn a line into a quote-bot style PNG card and save it |
| `/quote [id] [user]` | Show a saved quote (random, by number, or by author) |
| `/drop role duration [winners] [color] [hoist]` | Start a temporary role drop with a **Claim** button; the role is auto-deleted when time is up *(requires Manage Roles)* |
| `/drops list` | Show active drops and time left *(requires Manage Roles)* |
| `/drops cancel id` | End a drop early and delete its role *(requires Manage Roles)* |
| `/drops extend id duration` | Add more time to an active drop *(requires Manage Roles)* |
| `/ticketpanel` | Post the **Create Ticket** panel *(requires Manage Channels)* |
| `/version` | Bot version, uptime, discord.js/Node versions |

### Quotes

`/makequote` renders a 1200×630 PNG quote card (dark gradient, person photo on the left with the quoted member’s profile picture in a circle over the face, right-aligned quote, `- name`, `@username`, watermark) using `@napi-rs/canvas` and bundled Poppins fonts, saves the quote to `data/quotes.json`, and posts it. `/quote` shows a random saved quote, `/quote id:3` a specific one, or `/quote user:@name` a random quote by that member. If the image renderer cannot load, it falls back to an embed.

### Staff promotions

`/promote user [reason]` moves a staff member up one rank on the staff ladder; `/demote user [reason]` moves them down one rank. `/promote` on a member with no staff rank gives them the lowest existing staff rank, and `/demote` from the lowest rank removes their staff rank entirely.

- The ladder is configured in `config.js` as `staffLadder` (default bottom → top: `Trial Moderator`, `Moderator`, `Senior Moderator`, `Admin`, `Senior Admin`, `Owner`). Only roles that actually exist in the server are used — missing ranks are skipped, and the bot never creates roles automatically.
- Access: the server owner, members with **Manage Roles**, or members holding a role in `promotionManagerRoles` (default `Owner`, `Admin`).
- The bot enforces role hierarchy: nobody can promote/demote themselves, the server owner, a bot, someone whose highest role is at or above their own, or anyone to a role at or above their own highest role. The bot’s own role must sit above the rank being assigned.
- Each change is logged to the mod-log channel and the target is DM’d when possible.
- For the default friends-server roles (`Moderator` → `Admin` → `Owner`), the ladder automatically becomes those three ranks.

### Temporary role drops

`/drop role:"Drop King" duration:1h [winners:1] [color:#ffcc00] [hoist:false]` creates a fresh temporary role (no permissions, not mentionable) and posts a public drop embed with a **🎁 Claim** button in the current channel.

- The drop role is positioned **directly above the Owner role** in the role hierarchy (and above the server owner’s highest role), while staying below the bot’s highest role so the bot can assign and delete it. The bot’s role only needs to sit above **Owner** — even when it sits directly on top of Owner, the new drop role is inserted between them automatically. If the bot’s role is at or below Owner, `/drop` explains what to move.
- The first `winners` unique members to click **Claim** get the role; the button disables once all spots are taken.
- The role is automatically **deleted** when the timer ends — Discord removes it from everyone who had it. The bot also updates the drop message and posts an ended notice.
- Durations: `10s`–`30d` (e.g. `10m`, `1h`, `2d`). Winners: 1–25 (default 1). Color accepts `#ffcc00`, `ffcc00`, or short `#fc0`; omit `color` and the role gets a random vibrant color (the embed matches it). Duplicate active role names and existing server roles with the same name are rejected.
- `/drops list` shows active drops; `/drops cancel id` ends one now and deletes its role; `/drops extend id duration` adds time (capped at 30 days from now).
- Active drops are saved in `data/drops.json` and checked every 15 seconds, so timers survive restarts. If a role is manually deleted early, the drop is cleaned up automatically.
- Requires **Manage Roles** for the bot (its highest role must sit above the drop role) and for the staff member using `/drop` or `/drops`.

### Moderation

- Prefix commands work with `p!`, `P!`, `p`, `P` — e.g. `p!warn @user reason`, `P timeout @user 10m`, `P!ban @user`, `p!purge 25`, `p!slowmode 10s`, `p!lock`, `p!unlock`, `p!unban <id>`, `p!help`.
- Slash equivalents live under `/moderate`.
- Actions log to `MOD_LOG_CHANNEL_ID` (or `#📋・mod-logs` if set in server state) and DM the target when possible.
- `/moderate lock` / `unlock` (and `p!lock` / `p!unlock`) keep the bot able to send in the channel and post a public **Channel locked / unlocked** embed there with the moderator and reason, plus log to mod-logs.

### Levels

Chatting earns 15–25 XP with a 60-second cooldown. `Level 5/10/20/30/50` roles are assigned automatically on level up. Use `/xp [user]` for a member’s card and `/levels` for the top 10.

### Polls

`/poll question:... options:A | B | C [hours] [multiple]` posts a native Discord poll. Separate options with `|` or new lines — 2–10 options, each 55 characters or fewer. Polls stay open 1–768 hours (default 24); set `multiple:true` to let members pick more than one answer.

### Birthdays

- `/b-day set month day` — save your birthday *(private confirmation)*
- `/b-day remove` — delete your saved birthday
- `/b-day list` — upcoming birthdays sorted by next occurrence
- `/b-day channel #channel` — set the announcement channel *(Manage Channels)*; `BIRTHDAY_CHANNEL_ID` is the env fallback
- Every minute the bot checks the current date in `BIRTHDAY_TIMEZONE` (default `Asia/Kolkata`) and announces `🎂 Happy Birthday!` in the channel, mentioning the celebrant(s). Each birthday is announced once per year and stored in `data/birthdays.json`, so restarts don’t duplicate it.

### Welcome, join role, Owner role, and emoji channel names

- **Welcome:** new humans are welcomed in `#👋・welcome` (falls back to `WELCOME_CHANNEL_ID` or any channel named `welcome`).
- **Join role:** new humans automatically get the **Member** role (falls back to the role named `Member`).
- **Owner role:** on startup the bot reuses or creates a gold hoisted **Owner** role and gives it to the server owner when its role is high enough.
- **Channel emojis:** a one-time startup upgrade adds emojis to existing plain-named template channels (`💬・chat`, `📢・announcements`, `👋・welcome`, etc.), leaves custom-named/already-emoji channels untouched, and creates `#🤖・commands` only if a `commands` channel is missing. It does not change permissions or unrelated channels.
- `/setup` and the old full server-template command were **removed** so the bot never recreates or reorganizes channels.
- Requires **Server Members** intent in the Developer Portal for welcome messages and join roles.

### Tickets

1. Run `/ticketpanel` in the channel where members should open tickets (or set `TICKET_PANEL_CHANNEL_ID`).
2. Clicking **Create Ticket** opens a private channel `ticket-<name>` in the configured category.
3. The member, bot, and ticket staff role can see it; `@everyone` cannot.
4. Staff can **Claim ticket** or **Close ticket**; the ticket owner can also close theirs.
5. Closing asks for confirmation, logs to the configured log channel, then deletes the channel after 4 seconds.
6. Tickets are saved in `data/tickets.json` so open tickets survive restarts.

### Welcome and auto-replies

Set `WELCOME_CHANNEL_ID` to enable welcome messages (placeholders: `{user}`, `{server}`, `{memberCount}`).

Auto-replies live in `config.js`:

```js
autoReplies: [
  { trigger: 'rules', reply: 'Read the rules in #rules.' },
],
```

Matching is exact, case-insensitive, and ignores trailing `!?.,`. Each reply has a 10-second per-channel cooldown. Auto-replies require the **Message Content** intent; welcome messages require the **Server Members** intent.

## Configuration

Copy `.env.example` to `.env` and fill in:

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_TOKEN` | Yes | Bot token from the Developer Portal |
| `CLIENT_ID` | Yes | `1583443029245825064` |
| `GUILD_ID` | Recommended | `1583440654695010378` — registers commands instantly in this server |
| `BOT_STATUS` | Optional | `online` (default), `idle`, `dnd`, or `invisible` |
| `BOT_ACTIVITY_TYPE` | Optional | `watching` (default), `playing`, `listening`, `competing`, or `custom` |
| `BOT_ACTIVITY_TEXT` | Optional | Text after the verb (default `over the server` → “Watching over the server”) |
| `WELCOME_CHANNEL_ID` | Optional | Channel for welcome messages |
| `WELCOME_MESSAGE` | Optional | Welcome text |
| `TICKET_PANEL_CHANNEL_ID` | Optional | Where `/ticketpanel` posts (defaults to the current channel) |
| `TICKET_CATEGORY_ID` | Optional | Category for ticket channels |
| `TICKET_STAFF_ROLE_ID` | Optional | Role that can see/claim tickets |
| `TICKET_LOG_CHANNEL_ID` | Optional | Gets a log embed when a ticket closes |
| `TICKET_PANEL_TITLE` / `TICKET_PANEL_DESCRIPTION` | Optional | Panel text |
| `BIRTHDAY_CHANNEL_ID` | Optional | Channel for birthday announcements (or use `/b-day channel`) |
| `BIRTHDAY_TIMEZONE` | Optional | IANA timezone for birthday announcements (default `Asia/Kolkata`) |
| `DATA_DIR` | Optional | State folder (defaults to `./data`) |

Only `DISCORD_TOKEN` is secret. Keep `.env` out of Git.

## Run locally

```bash
npm install
npm start
```

Enable **Server Members** and **Message Content** in the Developer Portal if you want welcome messages and auto-replies. If either is off, the bot still starts with the remaining features.

## Deploying to a separate Wispbyte server

1. Create/use your second Wispbyte server (separate account/server from the RLRP bot).
2. Deploy this repo (GitHub) or upload the files.
3. Add Startup variables: `DISCORD_TOKEN`, `CLIENT_ID`, `GUILD_ID`, plus any optional channel/role IDs.
4. Startup command:

```bash
[ -d node_modules/@napi-rs/canvas ] || npm ci --omit=dev; node index.js
```

Don't run `npm ci --omit=dev` on every start — it reinstalls everything each restart. Run it once, or only after `package.json` changes.

5. Start the server and confirm the console shows `Logged in as Potatoes INC.・[By Reyansk]`.

See [DEPLOY-WISPBYTE.md](./DEPLOY-WISPBYTE.md) for the full checklist.
