# Deploying the Starter Bot to Wispbyte

Use a **separate Wispbyte server** from the RLRP bot (Wispbyte's free plan is one server per eligible account; don't use an alt account to get around that).

## 1. Discord setup (once)

- Bot application: **Potatoes INC.・[By Reyansk]** — `1583443029245825064`
- Target server (guild): `1583440654695010378`
- Invite the bot:

```
https://discord.com/oauth2/authorize?client_id=1583443029245825064&permissions=1409403920&integration_type=0&scope=bot%20applications.commands
```

- **Already invited?** Open the invite link above once and approve it: that adds **Manage Expressions** (for the bundled emoji packs: Goofy DC Emojis, Roblox Rivals Ranks, `check_no`, `check_yes`, Cat Memes, and Premium Pepe Collection Vol 2 — non-animated emojis only) and **Change Nickname** (for `/bot set name:...`). Re-approving the same bot updates its permissions without removing it.
- Per-server avatar/nickname: use `/bot set avatar:<image> name:<nickname>` in the server (Manage Server). It only changes the bot inside that server; `/bot reset` restores the global avatar/name. Avatar images are saved in `data/server-avatars/` and metadata in `data/bot-profile.json`.
- In the Developer Portal → Bot → **Privileged Gateway Intents**, enable **Server Members** (welcome) and **Message Content** (auto-replies) if you want those features. The bot still starts without them.

## 2. Wispbyte server setup

1. Open/create the second Wispbyte server.
2. Quick-start GitHub deploy:
   - Repository: `https://github.com/Reyanskk/potatoes-inc-bot.git`
   - Branch: `main`
   - Authentication: leave empty if public
   - **Auto-update on startup:** ON
3. Click **Clone**, then confirm `index.js`, `config.js`, `package.json` are in the server root.

## 3. Startup variables

In **Startup / Server Configuration**, add:

| Name | Value |
| --- | --- |
| `DISCORD_TOKEN` | the bot token (reset it in the Developer Portal and paste the new one here) |
| `CLIENT_ID` | `1583443029245825064` |
| `GUILD_ID` | `1583440654695010378` |
| `BOT_STATUS` | optional — `online` (default), `idle`, `dnd`, `invisible` |
| `BOT_ACTIVITY_TYPE` | optional — `watching` (default), `playing`, `listening`, `competing`, `custom` |
| `BOT_ACTIVITY_TEXT` | optional — default `over the server` shows “Watching over the server” |
| `WELCOME_CHANNEL_ID` | optional — welcome channel |
| `TICKET_PANEL_CHANNEL_ID` | optional — where the panel should post |
| `TICKET_CATEGORY_ID` | optional — category for ticket channels |
| `TICKET_STAFF_ROLE_ID` | optional — role that can see/claim tickets |
| `TICKET_LOG_CHANNEL_ID` | optional — ticket close logs |
| `BIRTHDAY_CHANNEL_ID` | optional — birthday announcements channel (or use `/b-day channel`) |
| `BIRTHDAY_TIMEZONE` | optional — default `Asia/Kolkata` |
| `RIVALS_TIMEZONE` | optional — timezone for `/rivals night` times, default `Asia/Kolkata` |
| `RIVALS_NIGHT_CHANNEL_ID` | optional — channel for Rivals Night events (default: auto-created `#🎮・rivals-night` text channel; move it anywhere) |
| `RIVALS_NIGHT_VOICE_ID` | optional — existing voice channel to mention in the LIVE announcement (no voice channel is ever created/deleted) |
| `RIVALS_PING_ROLE_ID` | optional — extra role to ping on reminders/LIVE announcements |
| `RIVALS_REMINDER_MINUTES` | optional — reminder minutes before start, default `30` (`0` disables) |
| `EMOJI_PACKS_ENABLED` | optional — auto-add bundled emoji packs on startup, default `true` |
| `EMOJI_PACK_GUILD_ID` | optional — server for the bundled emojis, defaults to `GUILD_ID` |
| `AI_API_KEY` | optional — free AI provider key for `/ai` (Gemini, Groq, or OpenRouter). Secret |
| `AI_PROVIDER` | optional — `gemini` (default), `groq`, `openrouter`, or `openai` (also auto-detected from key prefix) |
| `AI_MODEL` | optional — override the model (defaults: `gemini-helium`, `openai/gpt-oss-20b`, `openrouter/free`) |
| `AI_BASE_URL` | optional — OpenAI-compatible base URL (used with `AI_PROVIDER=openai`) |
| `AI_SYSTEM_PROMPT` | optional — custom AI instructions; `{server}` becomes the server name |
| `WEB_PORT` | optional — port for the landing page + status page. Set it to the port after `:` in the server's **Address** (e.g. `12345`) |
| `PORT` | optional — fallback name for `WEB_PORT` |
| `WEB_ENABLED` | optional — `true`/`false` to force the web page on/off (default: on when a port is set) |
| `DISCORD_INVITE_URL` | optional — server invite for the **Join our Discord** button (`https://discord.gg/...`) |

Startup command:

```bash
[ -d node_modules/@napi-rs/canvas ] || npm ci --omit=dev; node index.js
```

If you turn **Auto-update on startup** off, use:

```bash
git pull --ff-only && ([ -d node_modules/@napi-rs/canvas ] || npm ci --omit=dev) && node index.js
```

## 4. Verify

1. Start the server.
2. Console should show `Logged in as Potatoes INC.・[By Reyansk]` and `Registered … slash commands in guild 1583440654695010378`.
3. Run `/version` in the new server — it should show **v1.3.0**.
4. Run `/ticketpanel` in the desired channel, then click **Create Ticket** to test.
5. Test drops with `/drop role:"Test Drop" duration:1m winners:1` — click **Claim**, then confirm the role is deleted and the drop message updates when the minute is up. Use `/drops cancel id` to clean up immediately.
6. Test **Rivals Night**: after the bot starts, the dedicated text channel **`#🎮・rivals-night`** is created automatically (drag it wherever you want in the server). Run `/rivals night time:"in 1m" mode:Test note:"Testing"` → click the **✅ I'm in / ❓ Maybe / ❌ Can't make it** buttons and watch the counts update → wait for the **🔴 RIVALS NIGHT IS LIVE!** announcement with the **Play Rivals on Roblox** button → run `/rivals end` to close it. No voice channel is created or deleted. Use `/rivals list` and `/rivals cancel` to check the other actions.
7. **Emoji packs:** after re-inviting with the updated link (Manage Expressions), the console logs `Emoji packs: added … emoji(s) to …` on startup. Check **Server Settings → Emoji** for the Goofy DC Emojis, Roblox Rivals Ranks, `check_no`, `check_yes`, Cat Memes (static only), and Premium Pepe Collection Vol 2 (static only) — 50 emojis total. If the console says the permission is missing, re-open the invite link above and restart. If it says the emoji slot limit was reached, it lists the pending emojis: delete a few emojis or boost the server (Level 1 = 100 slots) and restart to add the rest.
8. Test staff ranks with `/promote user:@someone reason:test` / `/demote user:@someone reason:test` (uses existing Moderator/Admin/Owner roles; never creates roles). Make sure the bot’s role sits above the ranks it needs to assign.
9. Add a free AI key as `AI_API_KEY` (e.g. https://aistudio.google.com/api-keys, https://console.groq.com/keys, or https://openrouter.ai/keys) and restart. Test `/ai prompt:hello`, `/ai prompt:tell me a joke private:true`, and `/ai reset:true`. If the provider isn’t detected automatically, set `AI_PROVIDER` and optionally `AI_MODEL`.
10. Set the optional ticket/welcome variables and restart after adding them.
11. **Landing page + live status (free subdomain):**
   - On the server's main page, find **Address** (e.g. `node.wispbyte.com:12345`) and note the port number after `:`.
   - Add `WEB_PORT=12345` (your number) in Startup variables, then restart. The console should log `Web page listening on http://localhost:12345`.
   - Open the server's **Subdomains** page (beta) and add a free subdomain linked to this server/port.
   - Open the subdomain URL — you should see the Potatoes INC. landing page and live status (`/api/status`). The dashboard should show **Bot online**, the version, uptime, ping, servers, members, and slash command count. Click **Refresh** to confirm it updates.
   - Click the cute potato mascot in the bottom-right corner — he should hop, show a speech bubble, and release hearts/sparkles, and his eyes should follow your cursor.
   - Optional: set `DISCORD_INVITE_URL=https://discord.gg/...` to show the **Join our Discord** button.
   - Remember the `.wispbyte.com` domain (or server IP:port page) only shows this page while the bot process is running and listening on that exact port.

12. **Level rewards:** run `/levelroles setup` — it creates/reuses the 10 default roles (`Level 5, 10, 15, 20, 25, 30, 40, 50, 75, 100`). Run `/levelroles list` to confirm every role is mapped and none say “above my role”; move the bot’s role above the reward roles if needed. Set the announcement channel with `/levelchannel set channel:#level-up`, then test with `/levelroles add level:1 role:<existing role>` (or continue chatting) to see the reward assigned on level up. Remove custom test mappings with `/levelroles remove`.

## Troubleshooting

- **`GUILD_ID is set ... not in that server`** — use the invite link above first.
- **Commands missing** — wait a few seconds; guild commands register on startup. Check the console for errors.
- **CPU 100%** — make sure the startup command is not running `npm ci` on every restart.
- **Two replies to the same command** — a local copy is still running; stop it.
- **Never commit `.env`** — `.gitignore` already excludes it.
