# Potatoes INC. Starter Bot

Lightweight Discord bot for the new server: utility commands, role management, support tickets, AI chat, welcome messages, and auto-replies.

Application / Bot: `Potatoes INC.・[By Reyansk]` (`1583443029245825064`)

## Invite link

> Invite the bot to the new server with the required permissions:

```
https://discord.com/oauth2/authorize?client_id=1583443029245825064&permissions=1409403920&integration_type=0&scope=bot%20applications.commands
```

Permissions included: View Channels, Send Messages, Embed Links, Read Message History, Attach Files, Manage Roles, Manage Channels, Manage Expressions, Change Nickname. **Already invited?** Open the link above once and approve — it grants **Manage Expressions** (so the bot can add the bundled server emojis) and **Change Nickname** (for `/bot set name:...`).

## Commands

| Command | What it does |
| --- | --- |
| `/ping` | Roundtrip and WebSocket latency |
| `/help` | List the available commands |
| `/serverinfo` | Server name, members, owner, roles, creation date, boosts |
| `/whois [user]` | User info card: username, ID, nickname, timestamps, roles, highest role, timeout |
| `/bot view\|set\|reset` | Set or reset the bot’s **server-specific avatar** (PNG/JPG/WEBP, 10 MB max) and **server nickname** *(requires Manage Server)* |
| `/addrole user role` | Give a member a role *(requires Manage Roles)* |
| `/removerole user role` | Remove a role from a member *(requires Manage Roles)* |
| `/promote user [reason]` | Move a staff member up one staff rank *(Owner/Admin/Manage Roles)* |
| `/demote user [reason]` | Move a staff member down one staff rank *(Owner/Admin/Manage Roles)* |
| `/moderate …` | Warn / warnings / clearwarns / timeout / untimeout / kick / ban / unban / purge / slowmode / lock / unlock (also prefix `p!`, `P!`, `p`, `P`) |
| `/xp [user]` | Level, XP progress, and XP rank |
| `/levels` | Top 10 members by XP |
| `/levelroles setup\|list\|add\|remove` | Configure automatic level reward roles (create defaults, map/unmap custom roles) *(requires Manage Roles)* |
| `/levelchannel set\|off` | Choose where level-up announcements are posted *(requires Manage Channels or Manage Server)* |
| `/poll question options [hours] [multiple]` | Create a native Discord poll |
| `/b-day set\|remove\|list\|channel` | Save/list birthdays and set the announcement channel |
| `/makequote text [user]` | Turn a line into a quote-bot style PNG card and save it |
| `/quote [id] [user]` | Show a saved quote (random, by number, or by author) |
| `/drop role duration [winners] [color] [hoist]` | Start a temporary role drop with a **Claim** button; the role is auto-deleted when time is up *(requires Manage Roles)* |
| `/drops list` | Show active drops and time left *(requires Manage Roles)* |
| `/drops cancel id` | End a drop early and delete its role *(requires Manage Roles)* |
| `/drops extend id duration` | Add more time to an active drop *(requires Manage Roles)* |
| `/rivals night time [mode] [note] [remind]` | Schedule a Roblox Rivals Night with ✅/❓/❌ RSVP buttons, reminder, and LIVE announcement in the dedicated `#🎮・rivals-night` text channel *(requires Manage Events or Manage Server)* |
| `/rivals list` | Show upcoming and live Rivals Nights |
| `/rivals cancel [id]` | Cancel an upcoming Rivals Night *(requires Manage Events or Manage Server)* |
| `/rivals end [id]` | End the live Rivals Night now *(requires Manage Events or Manage Server)* |
| `/ai prompt [private] [reset]` | Chat with the AI assistant using a free provider API key (Gemini, Groq, or OpenRouter) |
| `/ticketpanel` | Post the **Create Ticket** panel *(requires Manage Channels)* |
| `.afk [reason]` | Mark yourself away; pings/replies show your AFK status until your next message |
| `/version` | Bot version, uptime, discord.js/Node versions |

### Per-server bot profile (`/bot`)

Discord lets bots override their avatar and nickname **per server** while keeping the global identity everywhere else.

- `/bot view` — shows whether the bot is using a custom server avatar/nickname and when it was saved
- `/bot set [avatar] [name]` — upload a PNG, JPG, or WEBP image (max 10 MB) and/or set a nickname (1–32 characters); either or both can be provided
- `/bot reset what:avatar|name|all` — clears the server avatar back to the global avatar, clears the nickname back to the global name, or both
- Requires **Manage Server** (or the server owner). Only affects the server where it is run; DMs and other servers keep the global avatar and name.
- The nickname needs the bot’s **Change Nickname** permission (included in the invite link above). The avatar is saved under `data/server-avatars/<guildId>.<ext>` with metadata in `data/bot-profile.json` and re-applied on startup if Discord loses it.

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

### Bundled emoji packs

On startup the bot adds up to **50 custom emojis** to the server (skipping any whose names already exist) and keeps them up to date on future updates:

- **Goofy DC Emojis** (from [emoji.gg/pack/5978](https://emoji.gg/pack/5978-goofy-dc-emojis)): `:pepehaha:` `:sad_sponge:` `:pepe_angry:` `:wtf:` `:goofysleep:` `:manface:` `:skibidi_roblox:`
- **Roblox Rivals Ranks** (from [emoji.gg/pack/73416](https://emoji.gg/pack/73416-roblox-rivals-ranks)): `:rivals_onyx:` `:rivals_silver:` `:rivals_nemesis:` `:rivals_bronze:` `:rivals_gold:` `:rivals_diamond:` `:rivals_platinum:`
- **Extra** (from emoji.gg): `:check_no:` `:check_yes:`
- **Cat Memes** (from [emoji.gg/pack/364889](https://emoji.gg/pack/364889-cat-memes), **non-animated only**): `:kittenpray:` `:thumbsupcat:` `:mlemcat:` `:drollingcat:` `:sadcat_thumbsup:` `:aliencat:` `:sad_cat:` `:confused_cat:` `:sillycatface:` `:kitty:` `:angycat:` `:cat_cry:`
- **Premium Pepe Collection Vol 2** (from [emoji.gg/pack/566320](https://emoji.gg/pack/566320-premium-pepe-collection-vol-2), **non-animated only**): `:justalittle:` `:pepeme:` `:pepeeww:` `:pepewtf:` `:boomer:` `:cool:` `:pepeno:` `:pepeyes:` `:pepecool:` `:pepesalute:` `:pepefu:` `:pepefu2:` `:pepewdym:` `:pepe_knife:` `:pepe_dislike:` `:pepe_star:` `:pepe_joke:` `:pepe_cry:` `:pepeheart:` `:pepe_drink:` `:pepegenius:` `:pepehmmcoffee:`

- **Permission:** the bot needs **Manage Expressions** to add emojis — use the updated invite link at the top of this README once (re-approving the same bot updates its permissions). If the permission is missing, the console warns and nothing breaks.
- **Storage:** the PNGs are bundled in `assets/emojis/` (all under Discord’s 256 KB limit) so startup never depends on emoji.gg being reachable. Animated `.gif` emojis from those packs are intentionally skipped.
- **Scope & controls:** imports only into `EMOJI_PACK_GUILD_ID` (defaults to `GUILD_ID`). Set `EMOJI_PACKS_ENABLED=false` to turn auto-import off completely; clear `EMOJI_PACK_GUILD_ID` and `GUILD_ID` to add the packs to every server the bot joins.
- **Slot limit:** Discord’s base servers have **50 emoji slots** (Level 1 = 100, Level 2 = 150, Level 3 = 250), and the bundle is sized to fit exactly 50 emojis. If the server already uses some slots, the rest are listed as pending in the console and added automatically on a later restart once slots are free (delete a few emojis or boost the server). Existing emojis are never overwritten or deleted.

### Rivals Night (`/rivals`)

Roblox Rivals events for the friend group: schedule a night, friends RSVP with buttons, the bot reminds the ✅ list, and posts a big **RIVALS NIGHT IS LIVE!** announcement at start time.

- **Schedule:** `/rivals night time:"8pm" [mode:Ranked] [note:"Custom lobbies after"] [remind:30]` — requires **Manage Events** or **Manage Server** (server owner always allowed).
- **Where it posts:** a dedicated text channel **`#🎮・rivals-night`** is created once automatically on startup if missing (needs bot **Manage Channels**). The bot remembers its channel ID, so **drag/move the channel anywhere you like** and events keep posting there — existing channels are never renamed, moved, or reorganized. Set `RIVALS_NIGHT_CHANNEL_ID` to use a specific channel instead, or if the bot cannot create the channel it falls back to the channel where the command was run.
- **Time formats:** `8pm`, `8:30pm`, `20:00`, `today 8pm`, `tomorrow 8pm`, `tmr 8pm`, or relative `in 2m` / `in 45s` / `1h30m` for quick tests. Times are read in `RIVALS_TIMEZONE` (or `TIMEZONE`), default **`Asia/Kolkata`**. If a clock time already passed today (without `today`), it schedules for tomorrow; `today 8am` in the past returns an error. Embed timestamps use Discord `<t:...:F>`/`<t:...:R>`, so everyone sees it in their own local time.
- **RSVP buttons:** **✅ I'm in**, **❓ Maybe**, **❌ Can't make it** — clicking toggles your RSVP and updates the counts/lists live in the embed. Buttons stay active while scheduled/live and disable once ended/cancelled.
- **Reminder:** 30 minutes before start by default (set `RIVALS_REMINDER_MINUTES` or the `remind` option; `0` disables). Pings only members who clicked ✅ plus `RIVALS_PING_ROLE_ID` if set — never `@everyone`. If the night is scheduled inside the reminder window, the reminder is skipped.
- **LIVE announcement:** at start time posts **🔴 RIVALS NIGHT IS LIVE!** with a **Play Rivals on Roblox** link button and pings the ✅ attendees (plus the optional role). No voice channels are ever created, moved, or deleted — if you set `RIVALS_NIGHT_VOICE_ID` to an existing voice channel, the live embed simply mentions it.
- **Management:** `/rivals list` shows upcoming/live nights, `/rivals cancel [id]` cancels the next upcoming night (pings the ✅ list so they know), `/rivals end [id]` ends the live night and closes the buttons. A live night auto-ends after 4 hours; if the bot was offline more than 30 minutes past start time, the event is marked missed quietly.
- **Persistence:** events and the remembered channel are saved in `data/rivals-night.json` and checked every 15 seconds, so restarts don't lose or duplicate anything.
- **Quick test:** `/rivals night time:"in 1m" mode:Test note:"Testing"` → click the RSVP buttons → wait for the LIVE announcement → `/rivals end`. Use `/rivals cancel` before the minute is up to test cancellation.

### AI chat (`/ai`)

`/ai prompt:...` chats with an AI assistant and replies with an embed. Add `private:true` to make the reply ephemeral (only you can see it), `reset:true` to clear your conversation in that channel, or combine `reset:true prompt:...` to start fresh and ask right away.

- **Free providers supported** (no paid plan needed):
  - **Google Gemini** (default) — get a free key at https://aistudio.google.com/api-keys. Set `AI_PROVIDER=gemini` (or leave it blank) and `AI_MODEL=gemini-helium` (default).
  - **Groq** — get a free key at https://console.groq.com/keys. Set `AI_PROVIDER=groq` (auto-detected for keys starting `gsk_`) and `AI_MODEL=openai/gpt-oss-20b` (default).
  - **OpenRouter** — get a free key at https://openrouter.ai/keys. Set `AI_PROVIDER=openrouter` (auto-detected for keys starting `sk-or-`) and `AI_MODEL=openrouter/free` (default).
  - **Any OpenAI-compatible endpoint** — set `AI_PROVIDER=openai`, `AI_BASE_URL=https://your-provider.example/v1`, and `AI_MODEL=...`. Setting `AI_BASE_URL` without `AI_PROVIDER` also selects this mode.
- Add `AI_API_KEY` as a Wispbyte Startup variable (or local `.env`) and restart. Keys are read only from the environment and are never committed or posted in Discord.
- Conversation memory is kept per user, per channel, and separately for public and private chats, so private questions never leak into public answers. OpenAI-compatible providers receive the last `AI_HISTORY_TURNS` turns (default 6) from memory; Gemini keeps the conversation chain via provider-side interaction IDs until `/ai reset:true` or a bot restart. All memory resets on restart or with `/ai reset:true`.
- Cooldown: 5 seconds per user by default (`AI_COOLDOWN_MS`). Replies have mentions disabled so the AI can’t ping `@everyone` or roles.
- If `AI_API_KEY` is missing, `/ai` replies with setup instructions. Free tiers have rate limits, and free-provider data-use terms apply — don’t paste passwords or private tokens into `/ai`.

### Landing page & live status dashboard (`web.js`)

The bot includes a small built-in web server (only Node built-ins — no extra npm packages) that serves a public **landing page + live status dashboard** for Potatoes INC. and exposes the bot's live status as JSON. It runs inside the same process as the Discord bot, so you don't need a second Wispbyte server.

- **Local preview first:** `npm run preview` → open http://localhost:4173 (uses sample data; does not connect to Discord).
- **Enable with the real bot:** set `WEB_PORT` (or `PORT` / `SERVER_PORT`) to the server's port, or set `WEB_ENABLED=true`. When no port variable is set, the web page stays off.
- **On Wispbyte:** set `WEB_PORT` (or `PORT`) to the port shown after `:` in the server's **Address** (e.g. `node.wispbyte.com:12345` → `12345`). Add a free subdomain from the server's **Subdomains** page, restart, and open the subdomain. The web server binds to `0.0.0.0` by default (`WEB_HOST`).
- **What it shows:** landing page with bot features and command reference, plus live status from `GET /api/status` — online/offline, version, uptime, WebSocket ping, servers, members reached, slash command count, Node.js and discord.js versions, bot avatar/name, and invite links. The dashboard refreshes every 15 seconds (the uptime ticks every second) and also has a **Refresh** button.
- **Endpoints:** `GET /` (landing page), `GET /api/status` (JSON, `no-store`), `GET /api/health`. Only `GET`/`HEAD` are allowed.
- **Invite buttons:** **Invite the Bot** uses the bot's application ID. **Join our Discord** only appears when `DISCORD_INVITE_URL` is set to a valid `https://discord.gg/...` invite.
- **Mr Potato mascot:** a cute interactive potato wearing a little top hat and handlebar mustache floats at the bottom-right of the page. He blinks, sways his sprout, waves when hovered, and his eyes follow your cursor. Click or tap him (or press Enter/Space when focused) for a happy hop, open-mouth smile, floating hearts/sparkles, and a speech bubble with rotating lines (including bot online/offline reactions from the live status). He greets visitors once on load, respects `prefers-reduced-motion`, and shrinks on mobile screens.
- The page is read-only and uses a strict Content Security Policy; no secrets or tokens are ever exposed in the page, status JSON, or logs.

### Moderation

- Prefix commands work with `p!`, `P!`, `p`, `P` — e.g. `p!warn @user reason`, `P timeout @user 10m`, `P!ban @user`, `p!purge 25`, `p!slowmode 10s`, `p!lock`, `p!unlock`, `p!unban <id>`, `p!help`.
- Slash equivalents live under `/moderate`.
- Actions log to `MOD_LOG_CHANNEL_ID` (or `#📋・mod-logs` if set in server state) and DM the target when possible.
- `/moderate lock` / `unlock` (and `p!lock` / `p!unlock`) keep the bot able to send in the channel and post a public **Channel locked / unlocked** embed there with the moderator and reason, plus log to mod-logs.

### Levels

Chatting earns 15–25 XP with a 60-second cooldown. Use `/xp [user]` for a member’s card and `/levels` for the top 10.

**Reward roles (defaults: Level 5, 10, 15, 20, 25, 30, 40, 50, 75, 100)**

- `/levelroles setup` — reuses existing roles with the configured names or creates any missing ones, then saves their IDs in `data/setup.json` *(Manage Roles)*. The bot’s highest role must sit above the reward roles.
- `/levelroles list` — shows every mapped level, any missing roles, role-order warnings, and the current announcement channel.
- `/levelroles add level:<n> role:<role>` — map any existing role to any level (1–1000) as a custom reward; overrides the default for that level.
- `/levelroles remove level:<n>` — unmap a level without deleting the role.
- On level up the highest earned reward role is assigned and lower reward roles are removed automatically. Existing roles with matching names are linked on startup, so reloading or restarting won’t lose mappings.
- `/levelchannel set channel:#channel` — set where level-up announcements are posted *(Manage Channels or Manage Server)*; `/levelchannel off` disables them. `LEVEL_CHANNEL_ID` remains the env fallback when no channel has been chosen in Discord.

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

### AFK

- `.afk` or `.afk <reason>` — marks you away (e.g. `.afk eating dinner`)
- Anyone who **@mentions** you or **replies** to one of your messages gets:
  > 😴 @you has been AFK for **42 min** — eating dinner.
- Your next message clears it and the bot replies with how long you were gone
- AFK state is saved to `data/afk.json`, so restarts don't wipe it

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
| `RIVALS_TIMEZONE` / `TIMEZONE` | Optional | IANA timezone used to read `/rivals night` times (default `Asia/Kolkata`) |
| `RIVALS_NIGHT_CHANNEL_ID` | Optional | Text channel for Rivals Night events (default: auto-created `#🎮・rivals-night`) |
| `RIVALS_NIGHT_VOICE_ID` | Optional | Existing voice channel to mention in the LIVE announcement; nothing is ever created/deleted |
| `RIVALS_PING_ROLE_ID` | Optional | Extra role to ping on reminders/LIVE announcements (✅ attendees are always pinged) |
| `RIVALS_REMINDER_MINUTES` | Optional | Default reminder minutes before start (default `30`; `0` = no reminder) |
| `EMOJI_PACKS_ENABLED` | Optional | Auto-add the bundled custom emoji packs on startup (default `true`) |
| `EMOJI_PACK_GUILD_ID` | Optional | Server that receives the bundled emojis (defaults to `GUILD_ID`) |
| `AI_API_KEY` | Optional | Free AI provider key for `/ai` (Gemini, Groq, or OpenRouter). Secret — never commit it |
| `AI_PROVIDER` | Optional | `gemini` (default), `groq`, `openrouter`, or `openai`. Auto-detected from the key prefix (`gsk_` → Groq, `sk-or-` → OpenRouter), `AI_BASE_URL`, or Gemini |
| `AI_MODEL` | Optional | Model override. Defaults: `gemini-helium`, `openai/gpt-oss-20b`, `openrouter/free`, or `gpt-4o-mini` for generic OpenAI-compatible |
| `AI_BASE_URL` | Optional | Base URL for an OpenAI-compatible provider (selects `openai` mode if `AI_PROVIDER` is blank) |
| `AI_SYSTEM_PROMPT` | Optional | Custom instructions for `/ai`; `{server}` becomes the server name |
| `AI_MAX_TOKENS` | Optional | Max answer tokens (default `1024`) |
| `AI_COOLDOWN_MS` | Optional | Per-user cooldown in milliseconds (default `5000`; `0` disables) |
| `AI_HISTORY_TURNS` | Optional | Conversation turns remembered per user/channel/mode for OpenAI-compatible providers (default `6`; `0` disables memory) |
| `AI_TIMEOUT_MS` | Optional | Provider request timeout in milliseconds (default `30000`) |
| `WEB_ENABLED` | Optional | Turn the landing page/status server on (`true`) or off (`false`). Defaults to on when a web port is set |
| `WEB_PORT` | Optional | Port for the landing page/status server (on Wispbyte: the port after `:` in **Address**) |
| `PORT` / `SERVER_PORT` | Optional | Fallback port names for `WEB_PORT` (useful on hosts that inject `PORT`) |
| `WEB_HOST` | Optional | Interface to bind (default `0.0.0.0`; use `127.0.0.1` for local-only) |
| `DISCORD_INVITE_URL` | Optional | Server invite shown as **Join our Discord** on the landing page (`https://discord.gg/...`) |
| `DATA_DIR` | Optional | State folder (defaults to `./data`) |

Only `DISCORD_TOKEN` and `AI_API_KEY` are secrets. Keep `.env` out of Git.

## Run locally

```bash
npm install
npm start
npm test
```

`npm test` runs the local Rivals Night and emoji pack tests (`tests/*.test.js`) — no Discord connection or token needed.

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
