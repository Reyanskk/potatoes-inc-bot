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
| `/addrole user role` | Give a member a role *(requires Manage Roles)* |
| `/removerole user role` | Remove a role from a member *(requires Manage Roles)* |
| `/ticketpanel` | Post the **Create Ticket** panel *(requires Manage Channels)* |
| `/version` | Bot version, uptime, discord.js/Node versions |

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
[ -d node_modules/discord.js ] || npm ci --omit=dev; node index.js
```

Don't run `npm ci --omit=dev` on every start — it reinstalls everything each restart. Run it once, or only after `package.json` changes.

5. Start the server and confirm the console shows `Logged in as Potatoes INC.・[By Reyansk]`.

See [DEPLOY-WISPBYTE.md](./DEPLOY-WISPBYTE.md) for the full checklist.
