require('dotenv').config();

const path = require('path');
const fs = require('fs');

function envId(name) {
  return String(process.env[name] || '').trim();
}

function envInt(name, fallback) {
  const parsed = Number.parseInt(envId(name), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function envBool(name, fallback) {
  const raw = envId(name).toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  return fallback;
}

module.exports = {
  token: envId('DISCORD_TOKEN'),
  clientId: envId('CLIENT_ID'),
  guildId: envId('GUILD_ID'),

  embedColor: 0x5865f2,

  // Bot presence shown in Discord (editable from Wispbyte env vars).
  // BOT_STATUS: online | idle | dnd | invisible
  // BOT_ACTIVITY_TYPE: playing | watching | listening | competing | custom
  // BOT_ACTIVITY_TEXT: e.g. "over the server" -> "Watching over the server"
  presence: {
    status: envId('BOT_STATUS') || 'online',
    activityType: envId('BOT_ACTIVITY_TYPE') || 'watching',
    activityText: envId('BOT_ACTIVITY_TEXT') || 'over the server',
  },

  // Optional channel for moderation action logs.
  modLogChannelId: envId('MOD_LOG_CHANNEL_ID'),

  // Optional channel for level-up announcements. Can also be set per server
  // with /levelchannel set (and turned off with /levelchannel off).
  leveling: {
    channelId: envId('LEVEL_CHANNEL_ID'),
    xpMin: 15,
    xpMax: 25,
    cooldownMs: 60_000,
  },

  // Default level reward roles for /levelroles setup. Each level maps to one
  // role; only the highest earned reward is kept on a member as they level up.
  // Add more with /levelroles add level:<n> role:<role>.
  levelRoles: [
    { level: 5, name: 'Level 5', color: 0x95a5a6 },
    { level: 10, name: 'Level 10', color: 0x1abc9c },
    { level: 15, name: 'Level 15', color: 0x2ecc71 },
    { level: 20, name: 'Level 20', color: 0x3498db },
    { level: 25, name: 'Level 25', color: 0x9b59b6 },
    { level: 30, name: 'Level 30', color: 0xe67e22 },
    { level: 40, name: 'Level 40', color: 0xe91e63 },
    { level: 50, name: 'Level 50', color: 0xf1c40f },
    { level: 75, name: 'Level 75', color: 0x00bcd4 },
    { level: 100, name: 'Level 100', color: 0xff4d4d },
  ],

  // Staff rank ladder for /promote and /demote, bottom → top. Only roles that
  // exist in the server are used (missing ranks are skipped).
  staffLadder: [
    'Trial Moderator',
    'Moderator',
    'Senior Moderator',
    'Admin',
    'Senior Admin',
    'Owner',
  ],

  // Roles that can run /promote and /demote (server owner and Manage Roles work too).
  promotionManagerRoles: ['Owner', 'Admin'],

  // Welcome message posted when a human member joins (needs Server Members intent).
  // Leave WELCOME_CHANNEL_ID empty to turn it off. Placeholders: {user}, {server}, {memberCount}.
  welcome: {
    channelId: envId('WELCOME_CHANNEL_ID'),
    message:
      envId('WELCOME_MESSAGE') || 'Welcome {user} to **{server}**! You are member #{memberCount}.',
  },

  // Support tickets. Set TICKET_STAFF_ROLE_ID so staff can see and claim tickets.
  tickets: {
    panelChannelId: envId('TICKET_PANEL_CHANNEL_ID'),
    categoryId: envId('TICKET_CATEGORY_ID'),
    staffRoleId: envId('TICKET_STAFF_ROLE_ID'),
    logChannelId: envId('TICKET_LOG_CHANNEL_ID'),
    panelTitle: envId('TICKET_PANEL_TITLE') || '🎫 Support Tickets',
    panelDescription:
      envId('TICKET_PANEL_DESCRIPTION') ||
      'Need help? Click **Create Ticket** and a private channel will be opened for you.',
  },

  // Exact-match auto-replies (case-insensitive, trailing punctuation ignored).
  // Example: { trigger: 'rules', reply: 'Read the rules in #rules.' }
  autoReplies: [],

  // Birthdays: /b-day channel sets the announcement channel per server.
  // BIRTHDAY_TIMEZONE uses IANA names (default Asia/Kolkata).
  birthdays: {
    channelId: envId('BIRTHDAY_CHANNEL_ID'),
    timezone: envId('BIRTHDAY_TIMEZONE') || 'Asia/Kolkata',
  },

  // Roblox Rivals events (/rivals): Rivals Night RSVP embed, reminder and LIVE
  // announcement. Posts in a dedicated text channel created once if missing
  // (move it anywhere — the bot remembers its ID). Times are read in
  // RIVALS_TIMEZONE (or TIMEZONE). No voice channels are ever created/deleted;
  // set RIVALS_NIGHT_VOICE_ID to mention an existing voice channel.
  rivals: {
    timezone: envId('RIVALS_TIMEZONE') || envId('TIMEZONE') || 'Asia/Kolkata',
    channelId: envId('RIVALS_NIGHT_CHANNEL_ID'),
    voiceChannelId: envId('RIVALS_NIGHT_VOICE_ID'),
    pingRoleId: envId('RIVALS_PING_ROLE_ID'),
    reminderMinutes: Math.min(1440, envInt('RIVALS_REMINDER_MINUTES', 30)),
  },

  // Bundled custom emoji packs (goofy DC emojis, Roblox Rivals ranks, check_no/check_yes,
  // Cat Memes, Premium Pepe Collection Vol 2 — non-animated only) are added to the
  // server on startup if missing (needs Manage Expressions).
  // EMOJI_PACK_GUILD_ID defaults to GUILD_ID so other servers are left alone
  // unless you clear both (then every server the bot joins gets the packs).
  emojiPacks: {
    enabled: envBool('EMOJI_PACKS_ENABLED', true),
    guildId: envId('EMOJI_PACK_GUILD_ID') || envId('GUILD_ID'),
  },

  // AI chat (/ai). Works with a free provider API key: Google Gemini (AI
  // Studio), Groq, OpenRouter, or any OpenAI-compatible endpoint via AI_BASE_URL.
  // When AI_PROVIDER is omitted, it is detected from the key prefix
  // (gsk_ → Groq, sk-or- → OpenRouter, otherwise Gemini) or AI_BASE_URL.
  ai: {
    apiKey: envId('AI_API_KEY'),
    provider: envId('AI_PROVIDER'),
    model: envId('AI_MODEL'),
    baseUrl: envId('AI_BASE_URL'),
    systemPrompt:
      envId('AI_SYSTEM_PROMPT') ||
      'You are a helpful, friendly AI assistant in the Discord server "{server}". Keep replies concise, clear, and suitable for a community chat.',
    maxTokens: envInt('AI_MAX_TOKENS', 1024),
    timeoutMs: envInt('AI_TIMEOUT_MS', 30_000),
    cooldownMs: envInt('AI_COOLDOWN_MS', 5_000),
    historyTurns: envInt('AI_HISTORY_TURNS', 6),
  },

  // Public landing page + live bot status. On Wispbyte, set WEB_PORT (or PORT)
  // to the port shown after ":" in the server's Address, then link the free
  // subdomain to the server. Disabled locally until a port or WEB_ENABLED is set.
  web: {
    enabled: envBool(
      'WEB_ENABLED',
      Boolean(envId('WEB_PORT') || envId('PORT') || envId('SERVER_PORT')),
    ),
    port: envInt('WEB_PORT', envInt('PORT', envInt('SERVER_PORT', 3000))),
    host: envId('WEB_HOST') || '0.0.0.0',
    inviteUrl: envId('DISCORD_INVITE_URL'),
  },

  // Optional data folder. Defaults to ./data next to this file.
  dataDir: envId('DATA_DIR') || path.join(__dirname, 'data'),
};
