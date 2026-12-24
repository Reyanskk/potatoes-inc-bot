const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionFlagsBits,
  ChannelType,
  ActivityType,
  ButtonStyle,
  ComponentType,
  AttachmentBuilder,
  PollLayoutType,
  version: discordJsVersion,
} = require('discord.js');
const path = require('path');
const fs = require('fs');
const config = require('./config');
const { AiError, askAi, providerLabel, resolveProvider } = require('./ai');
const { startWebServer } = require('./web');
const { RivalsNight } = require('./rivals');
const { ensureEmojiPacks } = require('./emoji-packs');
const {
  normalizeLevel,
  levelRoleRowList,
  rewardRolesForLevel,
} = require('./level-roles');
const {
  MAX_AVATAR_BYTES: MAX_BOT_AVATAR_BYTES,
  detectAvatarExtension,
  normalizeNickname,
} = require('./bot-profile');
const { version: BOT_VERSION } = require('./package.json');

const COLOR = config.embedColor;
let client;
let webServer = null;
const rivalsNight = new RivalsNight(config);

function textEmbed(description, extra = {}) {
  return { color: COLOR, description, ...extra };
}

async function respond(interaction, description, ephemeral = true) {
  const payload = { embeds: [textEmbed(description)], ephemeral };
  if (interaction.deferred || interaction.replied) return interaction.followUp(payload);
  return interaction.reply(payload);
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (!days && !hours) parts.push(`${seconds}s`);
  return parts.join(' ');
}

async function getTextChannel(guild, channelId) {
  if (!guild || !channelId) return null;
  let channel = guild.channels.cache.get(channelId);
  if (!channel) channel = await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return null;
  return channel;
}

// ---------------------------------------------------------------------------
// Per-server state (welcome/levels/tickets; loaded from data/setup.json)
// ---------------------------------------------------------------------------

const SETUP_STATE_FILE = path.join(config.dataDir, 'setup.json');
const setupState = { guilds: {} };

function loadSetupState() {
  try {
    const raw = JSON.parse(fs.readFileSync(SETUP_STATE_FILE, 'utf8'));
    setupState.guilds =
      raw.guilds && typeof raw.guilds === 'object' && !Array.isArray(raw.guilds)
        ? raw.guilds
        : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the setup state:', error.message);
    }
  }
}

function saveSetupState() {
  try {
    fs.mkdirSync(path.dirname(SETUP_STATE_FILE), { recursive: true });
    fs.writeFileSync(SETUP_STATE_FILE, JSON.stringify(setupState, null, 2));
  } catch (error) {
    console.warn('Could not save the setup state:', error.message);
  }
}

function guildSetup(guildId) {
  return setupState.guilds[guildId] || {};
}

function ensureGuildSetup(guildId) {
  if (
    !setupState.guilds[guildId] ||
    typeof setupState.guilds[guildId] !== 'object' ||
    Array.isArray(setupState.guilds[guildId])
  ) {
    setupState.guilds[guildId] = {};
  }
  return setupState.guilds[guildId];
}

function welcomeChannelId(guildId) {
  return guildSetup(guildId).welcomeChannelId || config.welcome.channelId;
}

function levelChannelId(guildId) {
  const setup = guildSetup(guildId);
  // undefined = never configured (use env fallback); null = explicitly off.
  return setup.levelChannelId === undefined ? config.leveling.channelId : setup.levelChannelId;
}

function modLogChannelId(guildId) {
  return guildSetup(guildId).modLogChannelId || config.modLogChannelId;
}

function ticketSettingsFor(guildId) {
  const setup = guildSetup(guildId);
  const staffRoleIds = [
    ...new Set(
      [
        setup.ticketStaffRoleId,
        ...(Array.isArray(setup.staffRoleIds) ? setup.staffRoleIds : []),
        config.tickets.staffRoleId,
      ].filter(Boolean),
    ),
  ];
  return {
    panelChannelId: setup.ticketPanelChannelId || config.tickets.panelChannelId,
    categoryId: setup.ticketCategoryId || config.tickets.categoryId,
    staffRoleId: setup.ticketStaffRoleId || config.tickets.staffRoleId,
    staffRoleIds,
    logChannelId: setup.ticketLogChannelId || config.tickets.logChannelId,
  };
}

// ---------------------------------------------------------------------------
// Per-server bot profile overrides (/bot): avatar image + nickname + metadata.
// Saved under data/bot-profile.json and data/server-avatars/<guildId>.<ext>.
// ---------------------------------------------------------------------------

const BOT_PROFILE_FILE = path.join(config.dataDir, 'bot-profile.json');
const SERVER_AVATAR_DIR = path.join(config.dataDir, 'server-avatars');
const botProfileState = { guilds: {} };

function loadBotProfiles() {
  try {
    const raw = JSON.parse(fs.readFileSync(BOT_PROFILE_FILE, 'utf8'));
    botProfileState.guilds =
      raw.guilds && typeof raw.guilds === 'object' && !Array.isArray(raw.guilds)
        ? raw.guilds
        : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the bot profile state:', error.message);
    }
  }
}

function saveBotProfiles() {
  try {
    fs.mkdirSync(path.dirname(BOT_PROFILE_FILE), { recursive: true });
    fs.writeFileSync(BOT_PROFILE_FILE, JSON.stringify(botProfileState, null, 2));
  } catch (error) {
    console.warn('Could not save the bot profile state:', error.message);
  }
}

function botProfileFor(guildId) {
  if (
    !botProfileState.guilds[guildId] ||
    typeof botProfileState.guilds[guildId] !== 'object' ||
    Array.isArray(botProfileState.guilds[guildId])
  ) {
    botProfileState.guilds[guildId] = {};
  }
  return botProfileState.guilds[guildId];
}

function savedAvatarPath(filename) {
  if (!filename) return null;
  return path.join(SERVER_AVATAR_DIR, path.basename(String(filename)));
}

// ---------------------------------------------------------------------------
// Slash commands
// ---------------------------------------------------------------------------

const commands = [
  new SlashCommandBuilder().setName('ping').setDescription('Check the bot latency'),
  new SlashCommandBuilder().setName('help').setDescription('List the available commands'),
  new SlashCommandBuilder()
    .setName('serverinfo')
    .setDescription('Show information about this server'),
  new SlashCommandBuilder()
    .setName('whois')
    .setDescription('Show information about a member')
    .addUserOption((option) =>
      option.setName('user').setDescription('The member (defaults to you)'),
    ),
  new SlashCommandBuilder()
    .setName('addrole')
    .setDescription('Give a member a role')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption((option) =>
      option.setName('user').setDescription('The member').setRequired(true),
    )
    .addRoleOption((option) =>
      option.setName('role').setDescription('The role to add').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('removerole')
    .setDescription('Take a role away from a member')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addUserOption((option) =>
      option.setName('user').setDescription('The member').setRequired(true),
    )
    .addRoleOption((option) =>
      option.setName('role').setDescription('The role to remove').setRequired(true),
    ),
  new SlashCommandBuilder()
    .setName('promote')
    .setDescription('Promote a staff member to the next staff rank')
    .addUserOption((option) =>
      option.setName('user').setDescription('The staff member to promote').setRequired(true),
    )
    .addStringOption((option) =>
      option.setName('reason').setDescription('Why they are being promoted').setMaxLength(300),
    ),
  new SlashCommandBuilder()
    .setName('demote')
    .setDescription('Demote a staff member to the previous staff rank')
    .addUserOption((option) =>
      option.setName('user').setDescription('The staff member to demote').setRequired(true),
    )
    .addStringOption((option) =>
      option.setName('reason').setDescription('Why they are being demoted').setMaxLength(300),
    ),
  new SlashCommandBuilder()
    .setName('moderate')
    .setDescription('Moderation commands')
    .addSubcommand((sub) =>
      sub
        .setName('warn')
        .setDescription('Warn a member')
        .addUserOption((option) =>
          option.setName('user').setDescription('The member').setRequired(true),
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('warnings')
        .setDescription('Show a member’s warnings')
        .addUserOption((option) =>
          option.setName('user').setDescription('The member').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('clearwarns')
        .setDescription('Clear all warnings for a member')
        .addUserOption((option) =>
          option.setName('user').setDescription('The member').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('timeout')
        .setDescription('Timeout a member (max 28 days)')
        .addUserOption((option) =>
          option.setName('user').setDescription('The member').setRequired(true),
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('e.g. 10m, 2h, 1d')
            .setRequired(true)
            .setMaxLength(20),
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('untimeout')
        .setDescription('Remove a timeout from a member')
        .addUserOption((option) =>
          option.setName('user').setDescription('The member').setRequired(true),
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('kick')
        .setDescription('Kick a member')
        .addUserOption((option) =>
          option.setName('user').setDescription('The member').setRequired(true),
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('ban')
        .setDescription('Ban a user')
        .addUserOption((option) =>
          option.setName('user').setDescription('The user').setRequired(true),
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('unban')
        .setDescription('Unban a user by ID')
        .addStringOption((option) =>
          option.setName('user_id').setDescription('User ID').setRequired(true),
        )
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('purge')
        .setDescription('Delete recent messages in this channel')
        .addIntegerOption((option) =>
          option
            .setName('count')
            .setDescription('How many messages (1–100)')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(100),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('slowmode')
        .setDescription('Set channel slowmode')
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('e.g. 10s, 1m, off')
            .setRequired(true)
            .setMaxLength(20),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('lock')
        .setDescription('Stop @everyone from chatting in this channel')
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('unlock')
        .setDescription('Allow @everyone to chat in this channel again')
        .addStringOption((option) =>
          option.setName('reason').setDescription('Why').setMaxLength(500),
        ),
    ),
  new SlashCommandBuilder()
    .setName('xp')
    .setDescription('Show your or another member’s level and XP')
    .addUserOption((option) =>
      option.setName('user').setDescription('The member (defaults to you)'),
    ),
  new SlashCommandBuilder().setName('levels').setDescription('Top 10 members by XP'),
  new SlashCommandBuilder()
    .setName('levelroles')
    .setDescription('Configure level reward roles')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Create missing reward roles and save their level mappings'),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Show configured level reward roles and status'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('Use an existing role as a reward for a level')
        .addIntegerOption((option) =>
          option
            .setName('level')
            .setDescription('Level required (1–1000)')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(1000),
        )
        .addRoleOption((option) =>
          option.setName('role').setDescription('Role to give').setRequired(true),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove')
        .setDescription('Stop giving a role for a level (does not delete the role)')
        .addIntegerOption((option) =>
          option
            .setName('level')
            .setDescription('Level to unmap')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(1000),
        ),
    ),
  new SlashCommandBuilder()
    .setName('levelchannel')
    .setDescription('Choose where level-up announcements are posted')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Post level-up announcements in a text channel')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Level-up announcement channel')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('off').setDescription('Turn off level-up announcements'),
    ),
  new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create a poll')
    .addStringOption((option) =>
      option
        .setName('question')
        .setDescription('The poll question')
        .setRequired(true)
        .setMaxLength(300),
    )
    .addStringOption((option) =>
      option
        .setName('options')
        .setDescription('Options separated by | or new lines (2–10)')
        .setRequired(true)
        .setMaxLength(500),
    )
    .addIntegerOption((option) =>
      option
        .setName('hours')
        .setDescription('How long the poll stays open, in hours (1–768, default 24)')
        .setMinValue(1)
        .setMaxValue(768),
    )
    .addBooleanOption((option) =>
      option
        .setName('multiple')
        .setDescription('Allow voting for more than one option (default false)'),
    ),
  new SlashCommandBuilder()
    .setName('b-day')
    .setDescription('Birthday tracking and announcements')
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Save your birthday')
        .addIntegerOption((option) =>
          option
            .setName('month')
            .setDescription('Month (1–12)')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(12),
        )
        .addIntegerOption((option) =>
          option
            .setName('day')
            .setDescription('Day (1–31)')
            .setRequired(true)
            .setMinValue(1)
            .setMaxValue(31),
        ),
    )
    .addSubcommand((sub) => sub.setName('remove').setDescription('Remove your saved birthday'))
    .addSubcommand((sub) => sub.setName('list').setDescription('Show upcoming birthdays'))
    .addSubcommand((sub) =>
      sub
        .setName('channel')
        .setDescription('Set the birthday announcement channel (Manage Channels)')
        .addChannelOption((option) =>
          option
            .setName('channel')
            .setDescription('Where birthdays are announced')
            .setRequired(true)
            .addChannelTypes(ChannelType.GuildText),
        ),
    ),
  new SlashCommandBuilder()
    .setName('makequote')
    .setDescription('Turn a line into a saved quote card')
    .addStringOption((option) =>
      option.setName('text').setDescription('What was said').setRequired(true).setMaxLength(1000),
    )
    .addUserOption((option) =>
      option.setName('user').setDescription('Who said it (defaults to you)'),
    ),
  new SlashCommandBuilder()
    .setName('quote')
    .setDescription('Show a saved quote card')
    .addIntegerOption((option) =>
      option.setName('id').setDescription('Quote number').setMinValue(1),
    )
    .addUserOption((option) =>
      option.setName('user').setDescription('Random quote said by this member'),
    ),
  new SlashCommandBuilder()
    .setName('drop')
    .setDescription('Start a temporary role drop — first clickers claim it, then the role is deleted')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addStringOption((option) =>
      option
        .setName('role')
        .setDescription('Name for the temporary role')
        .setRequired(true)
        .setMaxLength(80),
    )
    .addStringOption((option) =>
      option
        .setName('duration')
        .setDescription('How long the role lasts (10s–30d, e.g. 10m, 1h, 2d)')
        .setRequired(true)
        .setMaxLength(20),
    )
    .addIntegerOption((option) =>
      option
        .setName('winners')
        .setDescription('How many people can claim it (1–25, default 1)')
        .setMinValue(1)
        .setMaxValue(25),
    )
    .addStringOption((option) =>
      option
        .setName('color')
        .setDescription('Role color as hex, e.g. #ffcc00 (omit for a random color)')
        .setMaxLength(10),
    )
    .addBooleanOption((option) =>
      option
        .setName('hoist')
        .setDescription('Show the role separately in the member list (default false)'),
    ),
  new SlashCommandBuilder()
    .setName('drops')
    .setDescription('Manage active temporary role drops')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addSubcommand((sub) => sub.setName('list').setDescription('Show active drops and time left'))
    .addSubcommand((sub) =>
      sub
        .setName('cancel')
        .setDescription('End a drop now and delete its role')
        .addIntegerOption((option) =>
          option.setName('id').setDescription('Drop number').setRequired(true).setMinValue(1),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('extend')
        .setDescription('Add more time to an active drop')
        .addIntegerOption((option) =>
          option.setName('id').setDescription('Drop number').setRequired(true).setMinValue(1),
        )
        .addStringOption((option) =>
          option
            .setName('duration')
            .setDescription('Time to add, e.g. 30m, 2h, 1d')
            .setRequired(true)
            .setMaxLength(20),
        ),
    ),
  new SlashCommandBuilder()
    .setName('ticketpanel')
    .setDescription('Post the ticket panel (Create Ticket button)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
  new SlashCommandBuilder()
    .setName('ai')
    .setDescription('Chat with the AI assistant')
    .addStringOption((option) =>
      option
        .setName('prompt')
        .setDescription('What do you want to ask?')
        .setMaxLength(2000),
    )
    .addBooleanOption((option) =>
      option
        .setName('private')
        .setDescription('Only you can see the answer (default false)'),
    )
    .addBooleanOption((option) =>
      option
        .setName('reset')
        .setDescription('Forget this conversation in this channel and start fresh'),
    ),
  new SlashCommandBuilder()
    .setName('rivals')
    .setDescription('Roblox Rivals events — Rivals Night RSVP, reminders and live announcements')
    .addSubcommand((sub) =>
      sub
        .setName('night')
        .setDescription('Schedule a Rivals Night (RSVP buttons, reminder, live announcement)')
        .addStringOption((option) =>
          option
            .setName('time')
            .setDescription('When? e.g. 8pm, 20:30, tomorrow 8pm, in 2m (quick test)')
            .setRequired(true)
            .setMaxLength(40),
        )
        .addStringOption((option) =>
          option
            .setName('mode')
            .setDescription('Mode shown on the event (default Ranked)')
            .setMaxLength(60),
        )
        .addStringOption((option) =>
          option
            .setName('note')
            .setDescription('Optional note shown on the event')
            .setMaxLength(200),
        )
        .addIntegerOption((option) =>
          option
            .setName('remind')
            .setDescription('Reminder minutes before start (default 30; 0 = no reminder)')
            .setMinValue(0)
            .setMaxValue(1440),
        ),
    )
    .addSubcommand((sub) =>
      sub.setName('list').setDescription('Show upcoming and live Rivals Nights'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('cancel')
        .setDescription('Cancel an upcoming Rivals Night (defaults to the next one)')
        .addIntegerOption((option) =>
          option
            .setName('id')
            .setDescription('Event number from /rivals list')
            .setMinValue(1),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('end')
        .setDescription('End the live Rivals Night now')
        .addIntegerOption((option) =>
          option
            .setName('id')
            .setDescription('Event number from /rivals list')
            .setMinValue(1),
        ),
    ),
  new SlashCommandBuilder()
    .setName('bot')
    .setDescription('Customize the bot’s avatar and nickname in this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('view')
        .setDescription('Show the bot’s per-server avatar and nickname'),
    )
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('Set a server-specific avatar and/or nickname')
        .addAttachmentOption((option) =>
          option
            .setName('avatar')
            .setDescription('New avatar image (PNG, JPG or WEBP, max 10 MB)'),
        )
        .addStringOption((option) =>
          option
            .setName('name')
            .setDescription('Server nickname for the bot (1–32 characters)')
            .setMaxLength(32),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('reset')
        .setDescription('Remove the server-specific avatar and/or nickname')
        .addStringOption((option) =>
          option
            .setName('what')
            .setDescription('What to reset')
            .setRequired(true)
            .addChoices(
              { name: 'Avatar', value: 'avatar' },
              { name: 'Nickname', value: 'name' },
              { name: 'Both', value: 'all' },
            ),
        ),
    ),
  new SlashCommandBuilder()
    .setName('version')
    .setDescription('Show the bot version and uptime'),
].map((command) => command.toJSON());

const rest = new REST().setToken(config.token);

function resolveAppId(readyClient) {
  // The logged-in bot's own user ID is always the application ID; this avoids
  // bad/stale CLIENT_ID values in Wispbyte variables breaking registration.
  return readyClient?.user?.id || readyClient?.application?.id || config.clientId;
}

async function syncGuildCommands(readyClient, guildId) {
  const appId = resolveAppId(readyClient);
  await rest.put(Routes.applicationGuildCommands(appId, guildId), { body: commands });
  return commands.length;
}

async function registerCommands(readyClient) {
  const appId = resolveAppId(readyClient);

  if (config.clientId && config.clientId !== appId) {
    console.warn(
      `CLIENT_ID (${config.clientId}) does not match the logged-in bot (${appId}) — using ${appId}.`,
    );
  }

  // Register per-server commands so updates show up instantly. If GUILD_ID is
  // missing or wrong, fall back to every server the bot is in.
  let guildIds;
  if (config.guildId && readyClient.guilds.cache.has(config.guildId)) {
    guildIds = [config.guildId];
  } else {
    if (config.guildId) {
      console.warn(
        `GUILD_ID ${config.guildId} is not one of the bot's servers — syncing all servers the bot is in instead.`,
      );
    }
    guildIds = [...readyClient.guilds.cache.keys()];
  }

  if (!guildIds.length) {
    console.warn('The bot is not in any server yet — invite it, then restart.');
    return;
  }

  for (const guildId of guildIds) {
    try {
      const count = await syncGuildCommands(readyClient, guildId);
      console.log(`Registered ${count} slash commands in guild ${guildId}`);
    } catch (error) {
      console.error(
        `Failed to register slash commands in guild ${guildId}:`,
        error?.message || error,
      );
    }
  }

  // Remove any old global commands so they can't linger or delay updates.
  try {
    await rest.put(Routes.applicationCommands(appId), { body: [] });
    console.log('Cleared global slash commands (using per-server commands).');
  } catch (error) {
    console.warn('Could not clear global slash commands:', error?.message || error);
  }
}

// ---------------------------------------------------------------------------
// Role hierarchy checks
// ---------------------------------------------------------------------------

function checkRoleAction(actor, target, role, guild, action) {
  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return { ok: false, message: 'I need the **Manage Roles** permission.' };
  }
  if (role.name === '@everyone') {
    return { ok: false, message: 'That role cannot be assigned.' };
  }
  if (role.managed) {
    return { ok: false, message: 'That role is managed by an integration and cannot be assigned.' };
  }
  if (me.roles.highest.position <= role.position) {
    return { ok: false, message: 'That role is above or equal to my highest role.' };
  }

  const isOwner = guild.ownerId === actor.id;
  if (!isOwner) {
    if (actor.roles.highest.position <= role.position) {
      return { ok: false, message: 'That role is above or equal to your highest role.' };
    }
    if (actor.id !== target.id && actor.roles.highest.position <= target.roles.highest.position) {
      return {
        ok: false,
        message: 'That member has a role above or equal to your highest role.',
      };
    }
  }

  const hasRole = target.roles.cache.has(role.id);
  if (action === 'add' && hasRole) {
    return { ok: false, message: `<@${target.id}> already has **${role.name}**.` };
  }
  if (action === 'remove' && !hasRole) {
    return { ok: false, message: `<@${target.id}> does not have **${role.name}**.` };
  }

  return { ok: true };
}

async function handleRoleCommand(interaction, action) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('user', true);
  const role = interaction.options.getRole('role', true);
  const target = await guild.members.fetch(user.id).catch(() => null);

  if (!target) return respond(interaction, 'That user is not in this server.');

  const check = checkRoleAction(interaction.member, target, role, guild, action);
  if (!check.ok) return respond(interaction, check.message);

  const reason = `${action === 'add' ? 'Added' : 'Removed'} by ${interaction.user.tag} via /${
    action === 'add' ? 'addrole' : 'removerole'
  }`;

  try {
    if (action === 'add') {
      await target.roles.add(role, reason);
    } else {
      await target.roles.remove(role, reason);
    }
  } catch (error) {
    console.error(`Failed to ${action} role ${role.id}:`, error);
    return respond(
      interaction,
      `I couldn't ${action} **${role.name}**. Check my **Manage Roles** permission and role position.`,
    );
  }

  const verb = action === 'add' ? 'Added' : 'Removed';
  const preposition = action === 'add' ? 'to' : 'from';
  return respond(interaction, `✅ ${verb} **${role.name}** ${preposition} **${user.tag}**.`);
}

// ---------------------------------------------------------------------------
// Staff ranks: /promote and /demote
// Moves a member through the roles in config.staffLadder that exist in the
// server, in the configured bottom-to-top order. Never creates roles.
// ---------------------------------------------------------------------------

function staffLadderFor(guild) {
  const seen = new Set();
  const ranks = [];
  for (const name of config.staffLadder || []) {
    const wanted = String(name || '')
      .trim()
      .toLowerCase();
    if (!wanted || seen.has(wanted)) continue;
    seen.add(wanted);
    const role = guild.roles.cache.find(
      (entry) =>
        !entry.managed && entry.id !== guild.id && entry.name.toLowerCase() === wanted,
    );
    if (role) ranks.push({ name: role.name, roleId: role.id, role });
  }
  return ranks;
}

function canManageStaffRanks(member, guild) {
  if (!member) return false;
  if (guild.ownerId === member.id) return true;
  if (member.permissions?.has(PermissionFlagsBits.ManageRoles)) return true;
  const managers = new Set(
    (config.promotionManagerRoles || []).map((name) =>
      String(name || '').trim().toLowerCase(),
    ),
  );
  return member.roles.cache.some(
    (role) => role.id !== guild.id && managers.has(role.name.toLowerCase()),
  );
}

function currentStaffRankIndex(member, ladder) {
  for (let index = ladder.length - 1; index >= 0; index--) {
    if (member.roles.cache.has(ladder[index].roleId)) return index;
  }
  return -1;
}

async function handleStaffRankCommand(interaction, action) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Staff ranks only work inside a server.');

  if (!canManageStaffRanks(interaction.member, guild)) {
    return respond(
      interaction,
      'Only **Owner**, **Admin**, or members with **Manage Roles** can manage staff ranks.',
    );
  }

  const user = interaction.options.getUser('user', true);
  const reason = cleanReason(interaction.options.getString('reason'));
  const verb = action === 'promote' ? 'promote' : 'demote';
  const pastVerb = action === 'promote' ? 'Promoted' : 'Demoted';
  const color = action === 'promote' ? 0x57f287 : 0xed4245;

  if (user.id === interaction.user.id) {
    return respond(interaction, `You can’t ${verb} yourself.`);
  }
  if (user.bot) return respond(interaction, 'Bots don’t have staff ranks.');
  if (user.id === guild.ownerId) {
    return respond(
      interaction,
      `The server owner can’t be ${action === 'promote' ? 'promoted' : 'demoted'}.`,
    );
  }

  let member = interaction.options.getMember('user');
  if (!member) member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return respond(interaction, 'That user is not in this server.');
  member = await guild.members.fetch({ user: user.id, force: true }).catch(() => member);

  const ladder = staffLadderFor(guild);
  if (!ladder.length) {
    return respond(
      interaction,
      'No staff roles found. Create roles such as **Moderator**, **Admin**, **Owner**, or update `staffLadder` in `config.js`.',
    );
  }

  const fromIndex = currentStaffRankIndex(member, ladder);
  let toIndex;
  if (action === 'promote') {
    if (fromIndex === ladder.length - 1) {
      return respond(
        interaction,
        `**${user.tag}** is already at the top staff rank (**${ladder[fromIndex].name}**).`,
      );
    }
    toIndex = fromIndex + 1;
  } else {
    if (fromIndex === -1) {
      return respond(interaction, `**${user.tag}** has no staff rank to demote.`);
    }
    toIndex = fromIndex - 1;
  }

  const newRank = toIndex >= 0 ? ladder[toIndex] : null;
  const newRole = newRank?.role || null;
  const botMember = guild.members.me;
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return respond(interaction, 'I need the **Manage Roles** permission to change staff ranks.');
  }
  if (member.roles.highest.position >= botMember.roles.highest.position) {
    return respond(
      interaction,
      `I can’t manage **${user.tag}** — their highest role is above or equal to mine.`,
    );
  }

  const invoker = interaction.member;
  const isServerOwner = guild.ownerId === interaction.user.id;
  if (!isServerOwner && member.roles.highest.position >= invoker.roles.highest.position) {
    return respond(
      interaction,
      `You can’t change ranks for **${user.tag}** — their highest role is above or equal to yours.`,
    );
  }
  if (newRole && newRole.position >= botMember.roles.highest.position) {
    return respond(
      interaction,
      `I can’t assign **${newRole.name}** — it’s above or equal to my highest role.`,
    );
  }
  if (newRole && !isServerOwner && newRole.position >= invoker.roles.highest.position) {
    return respond(
      interaction,
      `You can’t assign **${newRole.name}** — it’s at or above your highest role.`,
    );
  }

  const alreadyHadNewRole = newRole ? member.roles.cache.has(newRole.id) : false;
  const oldRoles = ladder
    .filter((_, index) => index !== toIndex)
    .map((rank) => rank.role)
    .filter((role) => role.id !== newRole?.id && member.roles.cache.has(role.id));

  const auditReason = `${pastVerb} by ${interaction.user.tag}: ${reason}`.slice(0, 512);
  try {
    if (newRole) await member.roles.add(newRole, auditReason);
    if (oldRoles.length) await member.roles.remove(oldRoles, auditReason);
  } catch (error) {
    console.error(`Failed to ${verb} ${user.tag}:`, error);
    if (newRole && !alreadyHadNewRole) {
      await member.roles.remove(newRole, 'Rollback failed staff rank change').catch(() => {});
    }
    if (oldRoles.length) {
      await member.roles.add(oldRoles, 'Rollback failed staff rank change').catch(() => {});
    }
    return respond(
      interaction,
      `I couldn’t ${verb} **${user.tag}**. Check my **Manage Roles** permission and role position.`,
    );
  }

  const fromLabel = fromIndex >= 0 ? ladder[fromIndex].name : 'No staff rank';
  const toLabel = newRank ? newRank.name : 'No staff rank';

  await notifyUser(
    user.id,
    `${action === 'promote' ? '📈' : '📉'} You were **${pastVerb.toLowerCase()}** in **${guild.name}**.\n**Rank:** ${fromLabel} → ${toLabel}\n**Reason:** ${reason}`,
  );
  await logModeration(guild, {
    action: action === 'promote' ? 'Staff promoted' : 'Staff demoted',
    actor: interaction.user,
    targetText: `<@${user.id}> (${user.tag})`,
    reason,
    fields: [{ name: 'Rank', value: `**${fromLabel}** → **${toLabel}**`, inline: true }],
    color,
  });

  return interaction.reply({
    embeds: [
      {
        color,
        title: action === 'promote' ? '📈 Staff Promotion' : '📉 Staff Demotion',
        description: `<@${user.id}> — **${fromLabel}** → **${toLabel}**`,
        fields: [
          { name: 'Reason', value: reason },
          { name: 'By', value: `<@${interaction.user.id}>`, inline: true },
        ],
        timestamp: new Date().toISOString(),
      },
    ],
    allowedMentions: { parse: [] },
    ephemeral: true,
  });
}

// ---------------------------------------------------------------------------
// Moderation: /moderate and p! / P! / p / P prefix commands
// ---------------------------------------------------------------------------

const TIME_UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
const TIMEOUT_MAX_MS = 28 * 86_400_000;
const SLOWMODE_MAX_SECONDS = 21_600;

function parseDurationMs(value) {
  const text = String(value || '').trim().toLowerCase();
  const match = /^(\d+)\s*(s|m|h|d|w)?$/.exec(text);
  if (!match) return null;
  const unit = match[2] || 's';
  const ms = Number(match[1]) * TIME_UNIT_MS[unit];
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

function parseSlowmodeSeconds(value) {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'off' || text === '0' || text === '0s') return 0;
  const ms = parseDurationMs(text);
  if (!ms) return null;
  const seconds = Math.floor(ms / 1000);
  return seconds >= 1 && seconds <= SLOWMODE_MAX_SECONDS ? seconds : null;
}

const MODERATION_STATE_FILE = path.join(config.dataDir, 'moderation.json');
const moderationState = { warnCounter: 0, warnings: [] };

function loadModerationState() {
  try {
    const raw = JSON.parse(fs.readFileSync(MODERATION_STATE_FILE, 'utf8'));
    moderationState.warnCounter = Number(raw.warnCounter) || 0;
    moderationState.warnings = Array.isArray(raw.warnings)
      ? raw.warnings.filter((warning) => warning && warning.guildId && warning.userId)
      : [];
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the moderation state:', error.message);
    }
  }
}

function saveModerationState() {
  try {
    fs.mkdirSync(path.dirname(MODERATION_STATE_FILE), { recursive: true });
    if (moderationState.warnings.length > 20_000) {
      moderationState.warnings = moderationState.warnings.slice(-20_000);
    }
    fs.writeFileSync(MODERATION_STATE_FILE, JSON.stringify(moderationState, null, 2));
  } catch (error) {
    console.warn('Could not save the moderation state:', error.message);
  }
}

function cleanReason(reason) {
  return String(reason || '').trim().slice(0, 500) || 'No reason provided.';
}

function auditReason(actor, reason) {
  return `${actor.user.tag}: ${cleanReason(reason)}`.slice(0, 512);
}

function hasGuildPermission(member, guild, permission) {
  if (!member) return false;
  if (guild && guild.ownerId === member.id) return true;
  return Boolean(member.permissions?.has(permission));
}

function checkActorPermission(guild, actor, permission, label) {
  if (hasGuildPermission(actor, guild, permission)) return null;
  return `You need the **${label}** permission to use this.`;
}

function checkBotPermission(guild, permission, label) {
  if (guild.members.me?.permissions.has(permission)) return null;
  return `I need the **${label}** permission to do that.`;
}

function checkModerationHierarchy(guild, actor, target, requireBotAbove = true) {
  if (target.id === actor.id) return 'You can’t moderate yourself.';
  if (target.id === client.user?.id) return 'I can’t moderate myself.';
  if (guild.ownerId === target.id) return 'The server owner can’t be moderated.';
  if (
    actor.id !== guild.ownerId &&
    actor.roles.highest.position <= target.roles.highest.position
  ) {
    return 'That member has a role above or equal to yours.';
  }
  if (
    requireBotAbove &&
    guild.members.me &&
    guild.members.me.roles.highest.position <= target.roles.highest.position
  ) {
    return 'My highest role needs to be above that member’s highest role.';
  }
  return null;
}

async function notifyUser(userId, description) {
  const user = await client.users.fetch(userId).catch(() => null);
  if (!user) return;
  await user
    .send({ embeds: [textEmbed(description)] })
    .catch(() => {});
}

async function logModeration(guild, { action, actor, targetText, reason, fields = [], color }) {
  const channel = await getTextChannel(guild, modLogChannelId(guild.id));
  if (!channel) return;

  const embed = {
    color: color ?? COLOR,
    title: `🛡️ ${action}`,
    fields: [
      ...(targetText ? [{ name: 'Target', value: targetText, inline: true }] : []),
      { name: 'Moderator', value: `<@${actor.id}>`, inline: true },
      ...(reason ? [{ name: 'Reason', value: cleanReason(reason) }] : []),
      ...fields,
    ],
    timestamp: new Date().toISOString(),
  };

  await channel
    .send({ embeds: [embed] })
    .catch((error) => console.warn('Could not log the moderation action:', error.message));
}

async function performWarn({ guild, actor, targetUser, member, reason }) {
  const denied = checkActorPermission(
    guild,
    actor,
    PermissionFlagsBits.ModerateMembers,
    'Moderate Members',
  );
  if (denied) return { ok: false, message: denied };
  if (!member) return { ok: false, message: 'That user is not in this server.' };

  const hierarchy = checkModerationHierarchy(guild, actor, member, false);
  if (hierarchy) return { ok: false, message: hierarchy };

  const clean = cleanReason(reason);
  moderationState.warnCounter += 1;
  moderationState.warnings.push({
    id: moderationState.warnCounter,
    guildId: guild.id,
    userId: targetUser.id,
    moderatorId: actor.id,
    reason: clean,
    createdAt: Date.now(),
  });
  saveModerationState();

  const count = moderationState.warnings.filter(
    (warning) => warning.guildId === guild.id && warning.userId === targetUser.id,
  ).length;

  await notifyUser(
    targetUser.id,
    `⚠️ You were warned in **${guild.name}**.\n**Reason:** ${clean}`,
  );
  await logModeration(guild, {
    action: 'Member warned',
    actor,
    targetText: `<@${targetUser.id}> (${targetUser.tag})`,
    reason: clean,
    fields: [{ name: 'Total warnings', value: String(count), inline: true }],
    color: 0xfee75c,
  });

  return {
    ok: true,
    message: `⚠️ Warned <@${targetUser.id}> — warning **#${count}**.\n**Reason:** ${clean}`,
  };
}

async function performWarnings({ guild, actor, targetUser }) {
  const denied = checkActorPermission(
    guild,
    actor,
    PermissionFlagsBits.ModerateMembers,
    'Moderate Members',
  );
  if (denied) return { ok: false, message: denied };

  const warnings = moderationState.warnings.filter(
    (warning) => warning.guildId === guild.id && warning.userId === targetUser.id,
  );
  if (!warnings.length) {
    return { ok: true, message: `✅ <@${targetUser.id}> has no warnings.` };
  }

  const recent = warnings.slice(-10);
  const lines = recent.map(
    (warning) =>
      `**#${warning.id}** • <t:${Math.floor(warning.createdAt / 1000)}:R> • ${warning.reason} — <@${warning.moderatorId}>`,
  );
  if (warnings.length > recent.length) {
    lines.unshift(`…and **${warnings.length - recent.length}** older warning(s)`);
  }

  return {
    ok: true,
    message: `⚠️ **${warnings.length}** warning(s) for <@${targetUser.id}>:\n${lines.join('\n')}`,
  };
}

async function performClearWarns({ guild, actor, targetUser, member }) {
  const denied = checkActorPermission(
    guild,
    actor,
    PermissionFlagsBits.ModerateMembers,
    'Moderate Members',
  );
  if (denied) return { ok: false, message: denied };

  if (member) {
    const hierarchy = checkModerationHierarchy(guild, actor, member, false);
    if (hierarchy) return { ok: false, message: hierarchy };
  }

  const before = moderationState.warnings.length;
  moderationState.warnings = moderationState.warnings.filter(
    (warning) => !(warning.guildId === guild.id && warning.userId === targetUser.id),
  );
  const removed = before - moderationState.warnings.length;
  saveModerationState();

  if (removed) {
    await logModeration(guild, {
      action: 'Warnings cleared',
      actor,
      targetText: `<@${targetUser.id}> (${targetUser.tag})`,
      fields: [{ name: 'Removed', value: String(removed), inline: true }],
    });
  }

  return {
    ok: true,
    message: removed
      ? `🧹 Cleared **${removed}** warning(s) for <@${targetUser.id}>.`
      : `✅ <@${targetUser.id}> had no warnings to clear.`,
  };
}

async function performTimeout({ guild, actor, member, ms, reason }) {
  const denied = checkActorPermission(
    guild,
    actor,
    PermissionFlagsBits.ModerateMembers,
    'Moderate Members',
  );
  if (denied) return { ok: false, message: denied };
  if (!member) return { ok: false, message: 'That user is not in this server.' };

  const hierarchy = checkModerationHierarchy(guild, actor, member, true);
  if (hierarchy) return { ok: false, message: hierarchy };

  const botDenied = checkBotPermission(
    guild,
    PermissionFlagsBits.ModerateMembers,
    'Moderate Members',
  );
  if (botDenied) return { ok: false, message: botDenied };

  const clean = cleanReason(reason);
  try {
    await member.timeout(ms, auditReason(actor, clean));
  } catch (error) {
    console.error('Timeout failed:', error);
    return {
      ok: false,
      message: 'I couldn’t time them out. Check my **Moderate Members** permission and role position.',
    };
  }

  await notifyUser(
    member.id,
    `⏳ You were timed out in **${guild.name}** for **${formatDuration(ms)}**.\n**Reason:** ${clean}`,
  );
  await logModeration(guild, {
    action: 'Member timed out',
    actor,
    targetText: `<@${member.id}> (${member.user.tag})`,
    reason: clean,
    fields: [{ name: 'Duration', value: formatDuration(ms), inline: true }],
    color: 0xfee75c,
  });

  return {
    ok: true,
    message: `⏳ Timed out <@${member.id}> for **${formatDuration(ms)}**.\n**Reason:** ${clean}`,
  };
}

async function performUntimeout({ guild, actor, member, reason }) {
  const denied = checkActorPermission(
    guild,
    actor,
    PermissionFlagsBits.ModerateMembers,
    'Moderate Members',
  );
  if (denied) return { ok: false, message: denied };
  if (!member) return { ok: false, message: 'That user is not in this server.' };

  const hierarchy = checkModerationHierarchy(guild, actor, member, true);
  if (hierarchy) return { ok: false, message: hierarchy };

  const botDenied = checkBotPermission(
    guild,
    PermissionFlagsBits.ModerateMembers,
    'Moderate Members',
  );
  if (botDenied) return { ok: false, message: botDenied };

  const clean = cleanReason(reason);
  try {
    await member.timeout(null, auditReason(actor, clean));
  } catch (error) {
    console.error('Untimeout failed:', error);
    return { ok: false, message: 'I couldn’t remove their timeout.' };
  }

  await notifyUser(member.id, `✅ Your timeout in **${guild.name}** was removed.`);
  await logModeration(guild, {
    action: 'Timeout removed',
    actor,
    targetText: `<@${member.id}> (${member.user.tag})`,
    reason: clean,
    color: 0x57f287,
  });

  return {
    ok: true,
    message: `✅ Removed the timeout from <@${member.id}>.\n**Reason:** ${clean}`,
  };
}

async function performKick({ guild, actor, member, reason }) {
  const denied = checkActorPermission(guild, actor, PermissionFlagsBits.KickMembers, 'Kick Members');
  if (denied) return { ok: false, message: denied };
  if (!member) return { ok: false, message: 'That user is not in this server.' };

  const hierarchy = checkModerationHierarchy(guild, actor, member, true);
  if (hierarchy) return { ok: false, message: hierarchy };

  const botDenied = checkBotPermission(guild, PermissionFlagsBits.KickMembers, 'Kick Members');
  if (botDenied) return { ok: false, message: botDenied };

  const clean = cleanReason(reason);
  await notifyUser(
    member.id,
    `👢 You were kicked from **${guild.name}**.\n**Reason:** ${clean}`,
  );

  try {
    await member.kick(auditReason(actor, clean));
  } catch (error) {
    console.error('Kick failed:', error);
    return { ok: false, message: 'I couldn’t kick them. Check my **Kick Members** permission and role position.' };
  }

  await logModeration(guild, {
    action: 'Member kicked',
    actor,
    targetText: `<@${member.id}> (${member.user.tag})`,
    reason: clean,
    color: 0xed4245,
  });

  return { ok: true, message: `👢 Kicked <@${member.id}>.\n**Reason:** ${clean}` };
}

async function performBan({ guild, actor, targetUser, member, userId, reason }) {
  const denied = checkActorPermission(guild, actor, PermissionFlagsBits.BanMembers, 'Ban Members');
  if (denied) return { ok: false, message: denied };

  const targetId = targetUser?.id || userId;
  if (!/^\d{17,20}$/.test(String(targetId || ''))) {
    return { ok: false, message: 'Provide a valid user mention or user ID.' };
  }
  if (targetId === actor.id) return { ok: false, message: 'You can’t ban yourself.' };
  if (targetId === client.user?.id) return { ok: false, message: 'I can’t ban myself.' };
  if (guild.ownerId === targetId) return { ok: false, message: 'The server owner can’t be banned.' };

  if (member) {
    const hierarchy = checkModerationHierarchy(guild, actor, member, true);
    if (hierarchy) return { ok: false, message: hierarchy };
  }

  const botDenied = checkBotPermission(guild, PermissionFlagsBits.BanMembers, 'Ban Members');
  if (botDenied) return { ok: false, message: botDenied };

  const clean = cleanReason(reason);
  const user = targetUser || (await client.users.fetch(targetId).catch(() => null));
  const mention = `<@${targetId}>`;
  const targetText = user ? `${mention} (${user.tag ?? user.username})` : mention;

  await notifyUser(targetId, `🔨 You were banned from **${guild.name}**.\n**Reason:** ${clean}`);

  try {
    await guild.members.ban(targetId, { reason: auditReason(actor, clean) });
  } catch (error) {
    console.error('Ban failed:', error);
    return { ok: false, message: 'I couldn’t ban them. Check my **Ban Members** permission and role position.' };
  }

  await logModeration(guild, {
    action: 'User banned',
    actor,
    targetText,
    reason: clean,
    color: 0xed4245,
  });

  return { ok: true, message: `🔨 Banned ${mention}.\n**Reason:** ${clean}` };
}

async function performUnban({ guild, actor, userId, reason }) {
  const denied = checkActorPermission(guild, actor, PermissionFlagsBits.BanMembers, 'Ban Members');
  if (denied) return { ok: false, message: denied };

  const id = String(userId || '').trim();
  if (!/^\d{17,20}$/.test(id)) return { ok: false, message: 'Provide a valid user ID.' };

  const botDenied = checkBotPermission(guild, PermissionFlagsBits.BanMembers, 'Ban Members');
  if (botDenied) return { ok: false, message: botDenied };

  const clean = cleanReason(reason);
  let user = null;
  try {
    const ban = await guild.bans.fetch(id);
    user = ban.user;
  } catch (error) {
    if (error?.code === 10026) {
      return { ok: false, message: `<@${id}> is not banned.` };
    }
    user = await client.users.fetch(id).catch(() => null);
  }

  try {
    await guild.members.unban(id, auditReason(actor, clean));
  } catch (error) {
    console.error('Unban failed:', error);
    return { ok: false, message: 'I couldn’t unban that user.' };
  }

  const targetText = user ? `<@${id}> (${user.tag ?? user.username})` : `<@${id}>`;
  await logModeration(guild, {
    action: 'User unbanned',
    actor,
    targetText,
    reason: clean,
    color: 0x57f287,
  });

  return { ok: true, message: `✅ Unbanned <@${id}>.\n**Reason:** ${clean}` };
}

async function performPurge({ guild, actor, channel, count }) {
  const denied = checkActorPermission(guild, actor, PermissionFlagsBits.ManageMessages, 'Manage Messages');
  if (denied) return { ok: false, message: denied };

  const botDenied = checkBotPermission(guild, PermissionFlagsBits.ManageMessages, 'Manage Messages');
  if (botDenied) return { ok: false, message: botDenied };

  if (!channel || typeof channel.bulkDelete !== 'function') {
    return { ok: false, message: 'I can’t purge messages in this channel.' };
  }
  if (count < 1 || count > 100) {
    return { ok: false, message: 'Choose a count between **1** and **100**.' };
  }

  let deleted;
  try {
    deleted = await channel.bulkDelete(count, true);
  } catch (error) {
    console.error('Purge failed:', error);
    return {
      ok: false,
      message: 'I couldn’t delete those messages. Messages older than 14 days can’t be bulk-deleted.',
    };
  }

  await logModeration(guild, {
    action: 'Messages purged',
    actor,
    targetText: `<#${channel.id}>`,
    fields: [{ name: 'Deleted', value: String(deleted.size), inline: true }],
  });

  return {
    ok: true,
    message: `🧹 Deleted **${deleted.size}** message${deleted.size === 1 ? '' : 's'} in <#${channel.id}>.`,
  };
}

async function performSlowmode({ guild, actor, channel, seconds }) {
  const denied = checkActorPermission(guild, actor, PermissionFlagsBits.ManageChannels, 'Manage Channels');
  if (denied) return { ok: false, message: denied };

  const botDenied = checkBotPermission(guild, PermissionFlagsBits.ManageChannels, 'Manage Channels');
  if (botDenied) return { ok: false, message: botDenied };

  if (!channel || typeof channel.setRateLimitPerUser !== 'function') {
    return { ok: false, message: 'I can’t set slowmode in this channel.' };
  }

  try {
    await channel.setRateLimitPerUser(seconds, auditReason(actor, 'Slowmode updated'));
  } catch (error) {
    console.error('Slowmode failed:', error);
    return { ok: false, message: 'I couldn’t update slowmode. Check my **Manage Channels** permission.' };
  }

  const label = seconds === 0 ? 'off' : formatDuration(seconds * 1000);
  await logModeration(guild, {
    action: 'Slowmode updated',
    actor,
    targetText: `<#${channel.id}>`,
    reason: `Slowmode: ${label}`,
  });

  return {
    ok: true,
    message: seconds === 0 ? '🐢 Slowmode turned **off**.' : `🐢 Slowmode set to **${label}**.`,
  };
}

async function performChannelLock({ guild, actor, channel, lock, reason }) {
  const denied = checkActorPermission(guild, actor, PermissionFlagsBits.ManageChannels, 'Manage Channels');
  if (denied) return { ok: false, message: denied };

  const botDenied =
    checkBotPermission(guild, PermissionFlagsBits.ManageChannels, 'Manage Channels') ||
    checkBotPermission(guild, PermissionFlagsBits.ManageRoles, 'Manage Roles');
  if (botDenied) return { ok: false, message: botDenied };

  if (!channel || typeof channel.permissionOverwrites?.edit !== 'function') {
    return { ok: false, message: 'I can’t change permissions in this channel.' };
  }

  const rawReason = String(reason || '').trim().slice(0, 500);
  const clean = cleanReason(reason);
  try {
    // Keep the bot able to post the lock/unlock notice in the channel even
    // after @everyone loses Send Messages.
    if (lock && guild.members.me) {
      await channel.permissionOverwrites
        .edit(
          guild.members.me.id,
          { SendMessages: true },
          { reason: auditReason(actor, 'Allow the bot to post lock notices') },
        )
        .catch((error) =>
          console.warn('Could not keep bot send access in the locked channel:', error.message),
        );
    }
    await channel.permissionOverwrites.edit(
      guild.roles.everyone,
      { SendMessages: lock ? false : null },
      { reason: auditReason(actor, clean) },
    );
  } catch (error) {
    console.error('Channel lock/unlock failed:', error);
    return { ok: false, message: 'I couldn’t update this channel’s permissions.' };
  }

  await logModeration(guild, {
    action: lock ? 'Channel locked' : 'Channel unlocked',
    actor,
    targetText: `<#${channel.id}>`,
    reason: clean,
    color: lock ? 0xed4245 : 0x57f287,
  });

  // Public notice in the channel itself so members can see why it went
  // read-only (or that it is open again).
  let noticeSent = false;
  const notice = [
    lock
      ? `🔒 This channel has been locked by <@${actor.id}>.`
      : `🔓 This channel has been unlocked by <@${actor.id}>.`,
    rawReason ? `**Reason:** ${rawReason}` : null,
  ]
    .filter(Boolean)
    .join('\n');
  try {
    await channel.send({
      embeds: [
        {
          color: lock ? 0xed4245 : 0x57f287,
          title: lock ? 'Channel locked' : 'Channel unlocked',
          description: notice,
          footer: {
            text: lock ? 'Chat is read-only for @everyone' : 'Chat is open again',
          },
          timestamp: new Date().toISOString(),
        },
      ],
      allowedMentions: { parse: [] },
    });
    noticeSent = true;
  } catch (error) {
    console.warn('Could not post the channel lock/unlock notice:', error.message);
  }

  return {
    ok: true,
    noticeSent,
    message: lock
      ? `🔒 Locked <#${channel.id}> — @everyone can’t send messages.`
      : `🔓 Unlocked <#${channel.id}> — @everyone can chat again.`,
  };
}

const MOD_PREFIX_COMMANDS = new Set([
  'warn',
  'warnings',
  'clearwarns',
  'timeout',
  'untimeout',
  'kick',
  'ban',
  'unban',
  'purge',
  'slowmode',
  'lock',
  'unlock',
  'help',
  'modhelp',
]);

function parsePrefixCommand(content) {
  if (typeof content !== 'string' || !content) return null;
  if (content[0] !== 'p' && content[0] !== 'P') return null;

  let rest;
  if (content[1] === '!') {
    rest = content.slice(2);
  } else {
    rest = content.slice(1);
  }
  rest = rest.trimStart();

  const match = /^([a-zA-Z]+)(?:\s+([\s\S]*))?$/.exec(rest);
  if (!match) return null;
  const command = match[1].toLowerCase();
  if (!MOD_PREFIX_COMMANDS.has(command)) return null;
  return { command, rawArgs: (match[2] || '').trim() };
}

function extractUserId(token) {
  if (!token) return null;
  const mention = /^<@!?(\d{17,20})>$/.exec(token);
  if (mention) return mention[1];
  if (/^\d{17,20}$/.test(token)) return token;
  return null;
}

const PREFIX_HELP = [
  '**Moderation prefixes:** `p!`, `P!`, `p`, `P` — e.g. `p!warn @user`, `P warn @user`, `P!ban @user`',
  '',
  '`warn @user [reason]` — add a warning',
  '`warnings @user` — list a member’s warnings',
  '`clearwarns @user` — clear all warnings',
  '`timeout @user 10m [reason]` — time them out (max 28d)',
  '`untimeout @user [reason]` — remove a timeout',
  '`kick @user [reason]` — kick a member',
  '`ban @user [reason]` — ban a user',
  '`unban <user id> [reason]` — unban by ID',
  '`purge 25` — delete recent messages (1–100)',
  '`slowmode 10s` / `slowmode off` — channel slowmode',
  '`lock [reason]` / `unlock [reason]` — toggle @everyone chat',
].join('\n');

async function handlePrefixCommand(message) {
  if (!message.guild || message.author.bot) return;
  const parsed = parsePrefixCommand(message.content);
  if (!parsed) return;

  const guild = message.guild;
  const actor = message.member;
  if (!actor) return;

  const reply = (text) =>
    message
      .reply({
        embeds: [textEmbed(text)],
        allowedMentions: { repliedUser: false, parse: [] },
      })
      .catch(() => {});

  const { command, rawArgs } = parsed;
  const tokens = rawArgs ? rawArgs.split(/\s+/).filter(Boolean) : [];

  if (command === 'help' || command === 'modhelp') {
    return reply(PREFIX_HELP);
  }

  if (command === 'lock' || command === 'unlock') {
    const result = await performChannelLock({
      guild,
      actor,
      channel: message.channel,
      lock: command === 'lock',
      reason: tokens.join(' '),
    });
    // On success the public embed was already posted in the channel; only
    // reply when the lock failed or the notice couldn't be sent.
    if (result.ok && result.noticeSent) return;
    return reply(result.message);
  }

  if (command === 'purge') {
    const count = Number(tokens[0]);
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      return reply('Usage: `p!purge <1–100>`');
    }
    const result = await performPurge({ guild, actor, channel: message.channel, count });
    return reply(result.message);
  }

  if (command === 'slowmode') {
    if (!tokens[0]) return reply('Usage: `p!slowmode <10s | 1m | off>`');
    const seconds = parseSlowmodeSeconds(tokens[0]);
    if (seconds === null) {
      return reply('Use a duration like `10s`, `1m`, `1h`, or `off` (max 6h).');
    }
    const result = await performSlowmode({
      guild,
      actor,
      channel: message.channel,
      seconds,
    });
    return reply(result.message);
  }

  if (command === 'unban') {
    const userId = extractUserId(tokens[0]);
    if (!userId) return reply('Usage: `p!unban <user id> [reason]`');
    const result = await performUnban({
      guild,
      actor,
      userId,
      reason: tokens.slice(1).join(' '),
    });
    return reply(result.message);
  }

  const targetId = extractUserId(tokens[0]);
  if (!targetId) {
    return reply(`Usage: \`p!${command} @user${command === 'timeout' ? ' 10m' : ' [reason]'}\``);
  }

  const rest = tokens.slice(1);
  const member = await guild.members.fetch(targetId).catch(() => null);
  const targetUser = member?.user || (await client.users.fetch(targetId).catch(() => null));

  if (command === 'timeout') {
    if (!rest[0]) return reply('Usage: `p!timeout @user 10m [reason]`');
    const ms = parseDurationMs(rest[0]);
    if (!ms) return reply('Use a duration like `10m`, `2h`, or `1d` (max 28d).');
    if (ms > TIMEOUT_MAX_MS) return reply('Timeouts can be at most **28 days**.');
    const result = await performTimeout({
      guild,
      actor,
      member,
      ms,
      reason: rest.slice(1).join(' '),
    });
    return reply(result.message);
  }

  if (command === 'untimeout') {
    const result = await performUntimeout({
      guild,
      actor,
      member,
      reason: rest.join(' '),
    });
    return reply(result.message);
  }

  if (command === 'kick') {
    const result = await performKick({ guild, actor, member, reason: rest.join(' ') });
    return reply(result.message);
  }

  if (command === 'ban') {
    const result = await performBan({
      guild,
      actor,
      targetUser,
      member,
      userId: targetId,
      reason: rest.join(' '),
    });
    return reply(result.message);
  }

  if (command === 'warn') {
    if (!targetUser) return reply('That user could not be found.');
    const result = await performWarn({
      guild,
      actor,
      targetUser,
      member,
      reason: rest.join(' '),
    });
    return reply(result.message);
  }

  if (command === 'warnings') {
    if (!targetUser) return reply('That user could not be found.');
    const result = await performWarnings({ guild, actor, targetUser });
    return reply(result.message);
  }

  if (command === 'clearwarns') {
    if (!targetUser) return reply('That user could not be found.');
    const result = await performClearWarns({ guild, actor, targetUser, member });
    return reply(result.message);
  }
}

async function handleModerateCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Moderation commands only work inside a server.');

  const sub = interaction.options.getSubcommand();
  await interaction.deferReply({ ephemeral: true });

  let result;
  try {
    switch (sub) {
      case 'warn': {
        const user = interaction.options.getUser('user', true);
        const member = await guild.members.fetch(user.id).catch(() => null);
        result = await performWarn({
          guild,
          actor: interaction.member,
          targetUser: user,
          member,
          reason: interaction.options.getString('reason'),
        });
        break;
      }
      case 'warnings': {
        const user = interaction.options.getUser('user', true);
        result = await performWarnings({ guild, actor: interaction.member, targetUser: user });
        break;
      }
      case 'clearwarns': {
        const user = interaction.options.getUser('user', true);
        const member = await guild.members.fetch(user.id).catch(() => null);
        result = await performClearWarns({
          guild,
          actor: interaction.member,
          targetUser: user,
          member,
        });
        break;
      }
      case 'timeout': {
        const user = interaction.options.getUser('user', true);
        const duration = interaction.options.getString('duration', true);
        const ms = parseDurationMs(duration);
        if (!ms) {
          result = { ok: false, message: 'Use a duration like `10m`, `2h`, or `1d` (max 28d).' };
          break;
        }
        if (ms > TIMEOUT_MAX_MS) {
          result = { ok: false, message: 'Timeouts can be at most **28 days**.' };
          break;
        }
        const member = await guild.members.fetch(user.id).catch(() => null);
        result = await performTimeout({
          guild,
          actor: interaction.member,
          member,
          ms,
          reason: interaction.options.getString('reason'),
        });
        break;
      }
      case 'untimeout': {
        const user = interaction.options.getUser('user', true);
        const member = await guild.members.fetch(user.id).catch(() => null);
        result = await performUntimeout({
          guild,
          actor: interaction.member,
          member,
          reason: interaction.options.getString('reason'),
        });
        break;
      }
      case 'kick': {
        const user = interaction.options.getUser('user', true);
        const member = await guild.members.fetch(user.id).catch(() => null);
        result = await performKick({
          guild,
          actor: interaction.member,
          member,
          reason: interaction.options.getString('reason'),
        });
        break;
      }
      case 'ban': {
        const user = interaction.options.getUser('user', true);
        const member = await guild.members.fetch(user.id).catch(() => null);
        result = await performBan({
          guild,
          actor: interaction.member,
          targetUser: user,
          member,
          userId: user.id,
          reason: interaction.options.getString('reason'),
        });
        break;
      }
      case 'unban': {
        result = await performUnban({
          guild,
          actor: interaction.member,
          userId: interaction.options.getString('user_id', true),
          reason: interaction.options.getString('reason'),
        });
        break;
      }
      case 'purge': {
        result = await performPurge({
          guild,
          actor: interaction.member,
          channel: interaction.channel,
          count: interaction.options.getInteger('count', true),
        });
        break;
      }
      case 'slowmode': {
        const seconds = parseSlowmodeSeconds(interaction.options.getString('duration', true));
        if (seconds === null) {
          result = {
            ok: false,
            message: 'Use a duration like `10s`, `1m`, `1h`, or `off` (max 6h).',
          };
          break;
        }
        result = await performSlowmode({
          guild,
          actor: interaction.member,
          channel: interaction.channel,
          seconds,
        });
        break;
      }
      case 'lock':
      case 'unlock': {
        result = await performChannelLock({
          guild,
          actor: interaction.member,
          channel: interaction.channel,
          lock: sub === 'lock',
          reason: interaction.options.getString('reason'),
        });
        break;
      }
      default:
        result = { ok: false, message: 'Unknown moderation command.' };
    }
  } catch (error) {
    console.error('Moderation command failed:', error);
    result = { ok: false, message: 'Something went wrong running that moderation command.' };
  }

  return interaction.editReply({ embeds: [textEmbed(result.message)] });
}

// ---------------------------------------------------------------------------
// Support tickets
// ---------------------------------------------------------------------------

const TICKET_STATE_FILE = path.join(config.dataDir, 'tickets.json');
const ticketState = { counter: 0, open: {} };

function loadTicketState() {
  try {
    const raw = JSON.parse(fs.readFileSync(TICKET_STATE_FILE, 'utf8'));
    ticketState.counter = Number(raw.counter) || 0;
    ticketState.open =
      raw.open && typeof raw.open === 'object' && !Array.isArray(raw.open) ? raw.open : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the ticket state:', error.message);
    }
  }
}

function saveTicketState() {
  try {
    fs.mkdirSync(path.dirname(TICKET_STATE_FILE), { recursive: true });
    fs.writeFileSync(TICKET_STATE_FILE, JSON.stringify(ticketState, null, 2));
  } catch (error) {
    console.warn('Could not save the ticket state:', error.message);
  }
}

function ticketNumberLabel(number) {
  return `#${String(number).padStart(4, '0')}`;
}

function canHandleTickets(member, guild) {
  if (!member) return false;
  if (guild && guild.ownerId === member.id) return true;
  if (member.permissions?.has(PermissionFlagsBits.Administrator)) return true;
  if (member.permissions?.has(PermissionFlagsBits.ManageChannels)) return true;
  const { staffRoleIds } = ticketSettingsFor(guild.id);
  return staffRoleIds.some((roleId) => member.roles.cache.has(roleId));
}

function ticketEmbed(ticket) {
  return {
    color: COLOR,
    title: `🎫 Ticket ${ticketNumberLabel(ticket.ticketId)}`,
    description: `Opened by <@${ticket.userId}>.`,
    fields: [
      {
        name: 'Status',
        value: ticket.claimedBy ? `Claimed by <@${ticket.claimedBy}>` : '🟡 Waiting for staff',
        inline: true,
      },
      {
        name: 'Opened',
        value: `<t:${Math.floor(ticket.createdAt / 1000)}:R>`,
        inline: true,
      },
    ],
    footer: { text: 'Use the buttons below to claim or close this ticket' },
    timestamp: new Date(ticket.createdAt).toISOString(),
  };
}

function ticketComponents(ticket) {
  return [
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Success,
          custom_id: 'ticket_claim',
          label: ticket.claimedBy ? 'Claimed' : 'Claim ticket',
          emoji: { name: '🙋' },
          disabled: Boolean(ticket.claimedBy),
        },
        {
          type: ComponentType.Button,
          style: ButtonStyle.Danger,
          custom_id: 'ticket_close',
          label: 'Close ticket',
          emoji: { name: '🔒' },
        },
      ],
    },
  ];
}

function ticketPanelPayload() {
  return {
    embeds: [
      {
        color: COLOR,
        title: config.tickets.panelTitle,
        description: config.tickets.panelDescription,
        footer: { text: 'One open ticket per member' },
      },
    ],
    components: [
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Primary,
            custom_id: 'ticket_create',
            label: 'Create Ticket',
            emoji: { name: '🎫' },
          },
        ],
      },
    ],
  };
}

async function handleTicketPanel(interaction) {
  const guild = interaction.guild;
  const { panelChannelId } = ticketSettingsFor(guild.id);
  const channel = panelChannelId
    ? await getTextChannel(guild, panelChannelId)
    : interaction.channel;

  if (!channel || !channel.isTextBased()) {
    return respond(
      interaction,
      'I couldn’t find the ticket panel channel. Check `TICKET_PANEL_CHANNEL_ID`.',
    );
  }

  const permissions = channel.permissionsFor(guild.members.me);
  if (
    permissions &&
    !permissions.has([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ])
  ) {
    return respond(
      interaction,
      `I don’t have permission to post in <#${channel.id}> (need View Channel, Send Messages, Embed Links).`,
    );
  }

  try {
    await channel.send(ticketPanelPayload());
  } catch (error) {
    console.error('Failed to post the ticket panel:', error);
    return respond(interaction, 'I couldn’t post the ticket panel there.');
  }

  return respond(interaction, `✅ Ticket panel posted in <#${channel.id}>.`);
}

async function handleTicketCreate(interaction) {
  const guild = interaction.guild;
  if (!guild || !interaction.member) {
    return respond(interaction, 'Tickets can only be opened inside a server.');
  }

  const existing = Object.entries(ticketState.open).find(
    ([, ticket]) => ticket.guildId === guild.id && ticket.userId === interaction.user.id,
  );
  if (existing) {
    const [channelId] = existing;
    const channel =
      guild.channels.cache.get(channelId) ||
      (await guild.channels.fetch(channelId).catch(() => null));
    if (channel) {
      return respond(interaction, `You already have an open ticket: <#${channel.id}>.`);
    }
    delete ticketState.open[channelId];
    saveTicketState();
  }

  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return respond(interaction, 'I need **Manage Channels** to open ticket channels.');
  }

  const settings = ticketSettingsFor(guild.id);

  let category = null;
  if (settings.categoryId) {
    category = guild.channels.cache.get(settings.categoryId) || null;
    if (!category) {
      return respond(
        interaction,
        'The configured ticket category was not found. Update `TICKET_CATEGORY_ID` (or re-run `/ticketpanel` after fixing it).',
      );
    }
  }

  const staffRoles = settings.staffRoleIds
    .map((roleId) => guild.roles.cache.get(roleId))
    .filter(Boolean);
  const pingRole = staffRoles[0] || null;

  if (settings.staffRoleIds.length && !staffRoles.length) {
    console.warn('Ticket staff roles are configured but could not be found in this server.');
  }

  const safeName =
    interaction.user.username
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'user';
  let channelName = `ticket-${safeName}`;
  if (guild.channels.cache.some((channel) => channel.name === channelName)) {
    channelName = `${channelName}-${Date.now().toString(36).slice(-4)}`;
  }

  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: [PermissionFlagsBits.ViewChannel],
    },
    {
      id: interaction.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
    {
      id: me.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    },
  ];

  for (const staffRole of staffRoles) {
    overwrites.push({
      id: staffRole.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
        PermissionFlagsBits.EmbedLinks,
      ],
    });
  }

  let channel;
  try {
    channel = await guild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: category?.id,
      topic: `Support ticket for ${interaction.user.tag} (${interaction.user.id})`,
      permissionOverwrites: overwrites,
      reason: `Ticket opened by ${interaction.user.tag}`,
    });
  } catch (error) {
    console.error('Failed to create ticket channel:', error);
    return respond(
      interaction,
      'I couldn’t create the ticket channel. Check **Manage Channels** and the configured category.',
    );
  }

  ticketState.counter += 1;
  const ticket = {
    ticketId: ticketState.counter,
    guildId: guild.id,
    userId: interaction.user.id,
    channelId: channel.id,
    claimedBy: null,
    createdAt: Date.now(),
    messageId: null,
  };

  try {
    const notice = await channel.send({
      content: `<@${interaction.user.id}>${pingRole ? ` <@&${pingRole.id}>` : ''}`,
      embeds: [ticketEmbed(ticket)],
      components: ticketComponents(ticket),
      allowedMentions: {
        users: [interaction.user.id],
        roles: pingRole ? [pingRole.id] : [],
      },
    });
    ticket.messageId = notice.id;
  } catch (error) {
    console.warn('Could not post the ticket notice:', error.message);
  }

  ticketState.open[channel.id] = ticket;
  saveTicketState();

  return respond(interaction, `🎫 Created your ticket: <#${channel.id}>.`);
}

async function handleTicketClaim(interaction) {
  const ticket = ticketState.open[interaction.channelId];
  if (!ticket) return respond(interaction, 'This channel is not an open ticket.');
  if (!canHandleTickets(interaction.member, interaction.guild)) {
    return respond(interaction, 'Only staff can claim tickets.');
  }
  if (ticket.claimedBy && ticket.claimedBy !== interaction.user.id) {
    return respond(interaction, `This ticket is already claimed by <@${ticket.claimedBy}>.`);
  }
  if (ticket.claimedBy === interaction.user.id) {
    return respond(interaction, 'You already claimed this ticket.');
  }

  ticket.claimedBy = interaction.user.id;
  saveTicketState();

  try {
    return await interaction.update({
      embeds: [ticketEmbed(ticket)],
      components: ticketComponents(ticket),
    });
  } catch (error) {
    console.warn('Could not update the ticket notice:', error.message);
    return respond(interaction, `🙋 Claimed by <@${interaction.user.id}>.`);
  }
}

function canCloseTicket(member, guild, ticket) {
  if (!member) return false;
  if (member.id === ticket.userId) return true;
  return canHandleTickets(member, guild);
}

async function handleTicketClose(interaction) {
  const ticket = ticketState.open[interaction.channelId];
  if (!ticket) return respond(interaction, 'This channel is not an open ticket.');
  if (!canCloseTicket(interaction.member, interaction.guild, ticket)) {
    return respond(interaction, 'Only the ticket owner or staff can close this ticket.');
  }

  return interaction.reply({
    embeds: [textEmbed('Close this ticket? The channel will be deleted in 4 seconds.')],
    components: [
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Danger,
            custom_id: 'ticket_close_confirm',
            label: 'Close ticket',
            emoji: { name: '🔒' },
          },
          {
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            custom_id: 'ticket_close_cancel',
            label: 'Cancel',
          },
        ],
      },
    ],
    ephemeral: true,
  });
}

async function handleTicketCloseConfirm(interaction) {
  const ticket = ticketState.open[interaction.channelId];
  if (!ticket) return respond(interaction, 'This ticket is already closed.');
  if (!canCloseTicket(interaction.member, interaction.guild, ticket)) {
    return respond(interaction, 'Only the ticket owner or staff can close this ticket.');
  }

  await interaction
    .update({ embeds: [textEmbed('🔒 Closing this ticket in 4 seconds...')], components: [] })
    .catch(() => {});

  delete ticketState.open[interaction.channelId];
  saveTicketState();

  const ticketSettings = ticketSettingsFor(interaction.guild.id);
  if (ticketSettings.logChannelId) {
    const logChannel = await getTextChannel(interaction.guild, ticketSettings.logChannelId);
    if (logChannel) {
      await logChannel
        .send({
          embeds: [
            {
              color: 0xed4245,
              title: `🎫 Ticket ${ticketNumberLabel(ticket.ticketId)} closed`,
              fields: [
                { name: 'Opened by', value: `<@${ticket.userId}>`, inline: true },
                {
                  name: 'Claimed by',
                  value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Nobody',
                  inline: true,
                },
                { name: 'Closed by', value: `<@${interaction.user.id}>`, inline: true },
              ],
              timestamp: new Date().toISOString(),
            },
          ],
        })
        .catch((error) => console.warn('Could not log the ticket close:', error.message));
    }
  }

  const channel = interaction.channel;
  setTimeout(() => {
    channel?.delete(`Ticket closed by ${interaction.user.tag}`).catch(() => {});
  }, 4000);
}

async function handleTicketCloseCancel(interaction) {
  return interaction
    .update({ embeds: [textEmbed('Close cancelled.')], components: [] })
    .catch(() => {});
}

async function pruneTickets(readyClient) {
  let changed = false;
  for (const [channelId, ticket] of Object.entries(ticketState.open)) {
    const guild = readyClient.guilds.cache.get(ticket.guildId);
    if (!guild) continue;
    const channel =
      guild.channels.cache.get(channelId) ||
      (await guild.channels.fetch(channelId).catch(() => null));
    if (!channel) {
      delete ticketState.open[channelId];
      changed = true;
    }
  }
  if (changed) saveTicketState();
}

// ---------------------------------------------------------------------------
// Welcome and auto-replies
// ---------------------------------------------------------------------------

async function handleWelcome(member) {
  if (member.user.bot) return;
  let channel = await getTextChannel(member.guild, welcomeChannelId(member.guild.id));
  if (!channel) {
    channel = findChannelByKey(member.guild, 'welcome', ChannelType.GuildText);
  }
  if (!channel) return;

  const description = String(config.welcome.message || '')
    .replaceAll('{user}', `<@${member.id}>`)
    .replaceAll('{server}', member.guild.name)
    .replaceAll('{memberCount}', String(member.guild.memberCount));

  await channel
    .send({
      embeds: [
        textEmbed(description, {
          title: '👋 Welcome!',
          timestamp: new Date().toISOString(),
        }),
      ],
      allowedMentions: { users: [member.id] },
    })
    .catch((error) => console.warn('Could not send the welcome message:', error.message));
}

const autoReplyCooldowns = new Map();
const AUTO_REPLY_COOLDOWN_MS = 10_000;

function normaliseTrigger(content) {
  return String(content || '')
    .trim()
    .toLowerCase()
    .replace(/[!?.,]+$/g, '')
    .trim();
}

const AUTO_REPLIES = (config.autoReplies || [])
  .filter((entry) => entry && entry.trigger && entry.reply)
  .map((entry) => ({ trigger: normaliseTrigger(entry.trigger), reply: String(entry.reply) }));

async function handleAutoReply(message) {
  if (!message.guild || message.author.bot) return;
  if (typeof message.content !== 'string' || !message.content.trim()) return;
  if (!AUTO_REPLIES.length) return;

  const text = normaliseTrigger(message.content);
  const entry = AUTO_REPLIES.find((reply) => reply.trigger === text);
  if (!entry) return;

  const key = `${message.channelId}:${entry.trigger}`;
  const now = Date.now();
  if ((autoReplyCooldowns.get(key) ?? 0) > now) return;
  autoReplyCooldowns.set(key, now + AUTO_REPLY_COOLDOWN_MS);

  await message
    .reply({
      embeds: [textEmbed(entry.reply)],
      allowedMentions: { repliedUser: true },
    })
    .catch(() => {});
}

// ---------------------------------------------------------------------------
// AFK: .afk [reason] marks a member away. Mentioning or replying to them tells
// everyone how long they've been gone; their next message clears it.
// ---------------------------------------------------------------------------

const AFK_STATE_FILE = path.join(config.dataDir, 'afk.json');
const AFK_COMMAND = '.afk';
const afkMembers = new Map(); // `${guildId}:${userId}` -> { reason, since }

function afkKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function loadAfk() {
  try {
    const raw = JSON.parse(fs.readFileSync(AFK_STATE_FILE, 'utf8'));
    for (const [key, state] of Object.entries(raw)) {
      if (!state || typeof state.since !== 'number') continue;
      afkMembers.set(key, {
        reason: typeof state.reason === 'string' && state.reason ? state.reason : null,
        since: state.since,
      });
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the AFK state:', error.message);
    }
  }
}

function saveAfk() {
  try {
    fs.mkdirSync(path.dirname(AFK_STATE_FILE), { recursive: true });
    const plain = {};
    for (const [key, state] of afkMembers) plain[key] = state;
    fs.writeFileSync(AFK_STATE_FILE, JSON.stringify(plain, null, 2));
  } catch (error) {
    console.warn('Could not save the AFK state:', error.message);
  }
}

function afkDuration(since) {
  const minutes = Math.max(0, Math.floor((Date.now() - since) / 60000));
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const mins = minutes % 60;
    return mins ? `${hours}h ${mins}m` : `${hours}h`;
  }

  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function afkNotice(userId, state) {
  const reason = state.reason ? ` — ${state.reason}` : '';
  return `😴 <@${userId}> has been AFK for **${afkDuration(state.since)}**${reason}.`;
}

async function handleAfk(message) {
  if (!message.guild || message.author.bot) return;
  if (typeof message.content !== 'string') return;

  const content = message.content.trim();
  const lower = content.toLowerCase();
  const key = afkKey(message.guild.id, message.author.id);

  if (lower === AFK_COMMAND || lower.startsWith(`${AFK_COMMAND} `)) {
    const reason = content.slice(AFK_COMMAND.length).trim();
    const existed = afkMembers.has(key);
    afkMembers.set(key, { reason: reason || null, since: Date.now() });
    saveAfk();

    return message
      .reply({
        embeds: [
          textEmbed(
            existed
              ? `😴 AFK timer restarted${reason ? ` — ${reason}` : ''}.`
              : reason
                ? `😴 You're now AFK — ${reason}. I'll tell anyone who pings or replies to you.`
                : "😴 You're now AFK. I'll tell anyone who pings or replies to you.",
          ),
        ],
        allowedMentions: { repliedUser: true },
      })
      .catch(() => {});
  }

  const own = afkMembers.get(key);
  if (own) {
    afkMembers.delete(key);
    saveAfk();
    await message
      .reply({
        embeds: [
          textEmbed(
            `👋 Welcome back <@${message.author.id}>! You were AFK for **${afkDuration(own.since)}**.`,
          ),
        ],
        allowedMentions: { repliedUser: true },
      })
      .catch(() => {});
  }

  const targets = new Set();
  for (const user of message.mentions.users.values()) {
    if (user.id !== message.author.id && !user.bot) targets.add(user.id);
  }
  if (message.mentions.repliedUser && message.mentions.repliedUser.id !== message.author.id) {
    targets.add(message.mentions.repliedUser.id);
  }

  const notices = [];
  for (const id of [...targets].slice(0, 3)) {
    const state = afkMembers.get(afkKey(message.guild.id, id));
    if (state) notices.push(afkNotice(id, state));
  }

  if (notices.length) {
    await message
      .reply({
        embeds: [textEmbed(notices.join('\n'))],
        allowedMentions: { repliedUser: false, parse: [] },
      })
      .catch(() => {});
  }
}

loadAfk();

// ---------------------------------------------------------------------------
// Levels: XP from chat, /xp, /levels, level-up announcements + reward roles
// ---------------------------------------------------------------------------

const LEVEL_STATE_FILE = path.join(config.dataDir, 'levels.json');
const levelState = { guilds: {} };

function loadLevels() {
  try {
    const raw = JSON.parse(fs.readFileSync(LEVEL_STATE_FILE, 'utf8'));
    levelState.guilds =
      raw.guilds && typeof raw.guilds === 'object' && !Array.isArray(raw.guilds)
        ? raw.guilds
        : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the level state:', error.message);
    }
  }
}

function saveLevels() {
  try {
    fs.mkdirSync(path.dirname(LEVEL_STATE_FILE), { recursive: true });
    fs.writeFileSync(LEVEL_STATE_FILE, JSON.stringify(levelState, null, 2));
  } catch (error) {
    console.warn('Could not save the level state:', error.message);
  }
}

function xpForNextLevel(level) {
  return 5 * level * level + 50 * level + 100;
}

function levelInfo(totalXp) {
  let level = 1;
  let remaining = Math.max(0, Number(totalXp) || 0);
  while (remaining >= xpForNextLevel(level) && level < 1000) {
    remaining -= xpForNextLevel(level);
    level += 1;
  }
  return {
    level,
    xpIntoLevel: remaining,
    xpNeeded: xpForNextLevel(level),
  };
}

function levelProgressBar(ratio) {
  const blocks = 10;
  const filled = Math.max(0, Math.min(blocks, Math.round(ratio * blocks)));
  return `${'█'.repeat(filled)}${'░'.repeat(blocks - filled)}`;
}

function guildLevelUsers(guildId) {
  if (!levelState.guilds[guildId]) levelState.guilds[guildId] = {};
  return levelState.guilds[guildId];
}

async function announceLevelUp(guild, userId, level) {
  const channel = await getTextChannel(guild, levelChannelId(guild.id));
  if (!channel) return;

  await channel
    .send({
      embeds: [
        textEmbed(`🎉 <@${userId}> reached **Level ${level}**!`, {
          title: '⬆️ Level Up!',
          timestamp: new Date().toISOString(),
        }),
      ],
      allowedMentions: { users: [userId] },
    })
    .catch((error) => console.warn('Could not announce the level up:', error.message));
}

// Keeps level role mappings in sync with roles that exist in the server:
// drops deleted role IDs and links existing roles whose names match the
// defaults in config.levelRoles. Never creates roles (use /levelroles setup).
function backfillLevelRoles(guild) {
  if (!guild) return;
  const setup = ensureGuildSetup(guild.id);
  const hadValue = setup.levelRoleIds !== undefined;
  const valid =
    setup.levelRoleIds &&
    typeof setup.levelRoleIds === 'object' &&
    !Array.isArray(setup.levelRoleIds);
  const next = valid ? { ...setup.levelRoleIds } : {};
  const disabled = new Set(
    Array.isArray(setup.levelRoleDisabled) ? setup.levelRoleDisabled.map(String) : [],
  );
  let changed = hadValue && !valid;

  for (const [key, roleId] of Object.entries(next)) {
    const level = normalizeLevel(key);
    if (!level || typeof roleId !== 'string' || !guild.roles.cache.has(roleId)) {
      delete next[key];
      changed = true;
    } else if (String(level) !== key) {
      delete next[key];
      next[String(level)] = roleId;
      changed = true;
    }
  }

  for (const entry of config.levelRoles || []) {
    const level = normalizeLevel(entry.level);
    if (!level) continue;
    const key = String(level);
    if (next[key] || disabled.has(key)) continue;
    const wanted = String(entry.name || '')
      .trim()
      .toLowerCase();
    if (!wanted) continue;
    const role = guild.roles.cache.find(
      (candidate) =>
        candidate.id !== guild.id &&
        !candidate.managed &&
        candidate.name.toLowerCase() === wanted,
    );
    if (role) {
      next[key] = role.id;
      changed = true;
    }
  }

  if (changed) {
    setup.levelRoleIds = next;
    saveSetupState();
  } else if (!hadValue) {
    setup.levelRoleIds = next;
  }
}

async function updateLevelRoles(guild, member, level) {
  if (!member) return;
  const { topRoleId, roleIds } = rewardRolesForLevel(guildSetup(guild.id), level);
  if (!topRoleId) return;

  const me = guild.members.me;
  if (!me || !me.permissions?.has(PermissionFlagsBits.ManageRoles)) return;

  const topRole = guild.roles.cache.get(topRoleId);
  if (!topRole) return;

  const topManageable = me.roles.highest.position > topRole.position;
  const memberHasTop = member.roles.cache.has(topRoleId);
  if (!topManageable && !memberHasTop) {
    console.warn(
      `Cannot assign level reward role ${topRole.name}: my highest role must be above it.`,
    );
    return;
  }

  if (topManageable && !memberHasTop) {
    try {
      await member.roles.add(topRole, `Level ${level} reward`);
    } catch (error) {
      console.warn(`Could not assign level reward role ${topRole.name}:`, error.message);
      return;
    }
  }

  for (const roleId of roleIds) {
    if (roleId === topRoleId) continue;
    const role = guild.roles.cache.get(roleId);
    if (!role) continue;
    if (me.roles.highest.position <= role.position) continue;
    if (!member.roles.cache.has(roleId)) continue;
    try {
      await member.roles.remove(role, `Level ${level} reward update`);
    } catch (error) {
      console.warn(`Could not remove lower level reward role ${role.name}:`, error.message);
    }
  }
}

async function handleLevelMessage(message) {
  if (!message.guild || message.author.bot) return;
  if (typeof message.content !== 'string' || !message.content.trim()) return;
  if (parsePrefixCommand(message.content)) return;

  const guildId = message.guild.id;
  const users = guildLevelUsers(guildId);
  const record = users[message.author.id] || { xp: 0, lastXpAt: 0 };
  const now = Date.now();
  if (now - record.lastXpAt < config.leveling.cooldownMs) return;

  const oldLevel = levelInfo(record.xp).level;
  const gain =
    Math.floor(Math.random() * (config.leveling.xpMax - config.leveling.xpMin + 1)) +
    config.leveling.xpMin;
  record.xp += gain;
  record.lastXpAt = now;
  users[message.author.id] = record;
  saveLevels();

  const newLevel = levelInfo(record.xp).level;
  if (newLevel <= oldLevel) return;

  await announceLevelUp(message.guild, message.author.id, newLevel);

  const member =
    message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
  await updateLevelRoles(message.guild, member, newLevel);
}

async function handleXpCommand(interaction) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('user') ?? interaction.user;
  const users = levelState.guilds[guild.id] || {};
  const xp = users[user.id]?.xp || 0;
  const info = levelInfo(xp);

  const ranked = Object.entries(users)
    .filter(([, record]) => record && Number.isFinite(record.xp))
    .sort((a, b) => b[1].xp - a[1].xp);
  const rankIndex = ranked.findIndex(([id]) => id === user.id);
  const rank = rankIndex === -1 ? ranked.length + 1 : rankIndex + 1;
  const ratio = info.xpNeeded ? info.xpIntoLevel / info.xpNeeded : 0;

  const embed = {
    color: COLOR,
    title: `📊 XP — ${user.tag ?? user.username}`,
    fields: [
      { name: 'Level', value: `**${info.level}**`, inline: true },
      { name: 'Rank', value: `#${rank} of ${Math.max(ranked.length, 1)}`, inline: true },
      { name: 'Total XP', value: String(xp), inline: true },
      {
        name: 'Progress',
        value: `${levelProgressBar(ratio)} **${info.xpIntoLevel} / ${info.xpNeeded} XP**`,
      },
    ],
    footer: { text: 'Chat to earn XP • 60s cooldown between gains' },
    timestamp: new Date().toISOString(),
  };

  const avatar = user.displayAvatarURL({ size: 128 });
  if (avatar) embed.thumbnail = { url: avatar };

  return interaction.reply({ embeds: [embed] });
}

async function handleLevelsCommand(interaction) {
  const users = levelState.guilds[interaction.guild.id] || {};
  const ranked = Object.entries(users)
    .filter(([, record]) => record && Number.isFinite(record.xp) && record.xp > 0)
    .sort((a, b) => b[1].xp - a[1].xp)
    .slice(0, 10);

  if (!ranked.length) {
    return interaction.reply({
      embeds: [textEmbed('No XP yet — chat in the server to start earning levels!')],
    });
  }

  const lines = ranked.map(([userId, record], index) => {
    const info = levelInfo(record.xp);
    return `**${index + 1}.** <@${userId}> — **Level ${info.level}** (${record.xp} XP)`;
  });

  return interaction.reply({
    embeds: [
      {
        color: 0xf1c40f,
        title: '🏆 XP Leaderboard',
        description: lines.join('\n'),
        footer: { text: 'Top 10 by total XP' },
        timestamp: new Date().toISOString(),
      },
    ],
  });
}

// ---------------------------------------------------------------------------
// /levelroles and /levelchannel: configure level reward roles and where
// level-up announcements are posted. Settings persist in data/setup.json.
// ---------------------------------------------------------------------------

async function handleLevelRolesCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Level roles only work inside a server.');

  const sub = interaction.options.getSubcommand();
  const isOwner = guild.ownerId === interaction.user.id;
  const canManage =
    isOwner || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles));
  if (!canManage) {
    return respond(interaction, 'You need **Manage Roles** to configure level reward roles.');
  }

  const me = guild.members.me;

  if (sub === 'list') {
    const rows = levelRoleRowList(config.levelRoles, guildSetup(guild.id));
    const lines = rows.map((row) => {
      const role = row.roleId ? guild.roles.cache.get(row.roleId) : null;
      if (role) {
        const custom = row.config ? '' : ' *(custom)*';
        const warning =
          me && me.roles.highest.position <= role.position ? ' ⚠️ *above my role*' : '';
        return `**Level ${row.level}** — <@&${role.id}>${custom}${warning}`;
      }
      if (row.roleId) {
        return `**Level ${row.level}** — ⚠️ mapped role was deleted — run \`/levelroles setup\``;
      }
      return `**Level ${row.level}** — ❌ not mapped — run \`/levelroles setup\``;
    });

    const channelId = levelChannelId(guild.id);
    const channelText = channelId ? `<#${channelId}>` : 'Off';
    if (lines.length) lines.push('', `📣 Level-up announcements: ${channelText}`);
    return interaction.reply({
      embeds: [
        textEmbed(
          lines.length
            ? lines.join('\n')
            : 'No level reward roles configured. Add one with `/levelroles add` or run `/levelroles setup`.',
          {
            title: '🏅 Level Reward Roles',
            footer: {
              text: 'Highest earned reward is kept automatically • Chat to earn XP',
            },
          },
        ),
      ],
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'setup') {
    if (!me?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
      return respond(interaction, 'I need the **Manage Roles** permission to create reward roles.');
    }
    await interaction.deferReply({ ephemeral: true });

    backfillLevelRoles(guild);
    const setup = ensureGuildSetup(guild.id);
    const roleIds = { ...(setup.levelRoleIds || {}) };
    const disabled = new Set(
      Array.isArray(setup.levelRoleDisabled) ? setup.levelRoleDisabled.map(String) : [],
    );
    const created = [];
    const reused = [];
    const warnings = [];
    const errors = [];

    for (const entry of config.levelRoles || []) {
      const level = normalizeLevel(entry.level);
      if (!level) continue;
      const key = String(level);
      disabled.delete(key);
      let role = roleIds[key] ? guild.roles.cache.get(roleIds[key]) : null;

      if (!role) {
        const wanted = String(entry.name || '')
          .trim()
          .toLowerCase();
        role =
          guild.roles.cache.find(
            (candidate) =>
              candidate.id !== guild.id &&
              !candidate.managed &&
              candidate.name.toLowerCase() === wanted,
          ) || null;
        if (role) roleIds[key] = role.id;
      }

      if (role) {
        reused.push({ level, role });
        continue;
      }

      try {
        const newRole = await guild.roles.create({
          name: String(entry.name || `Level ${level}`),
          color: entry.color,
          reason: 'Level reward role setup via /levelroles setup',
        });
        roleIds[key] = newRole.id;
        created.push({ level, role: newRole });
      } catch (error) {
        errors.push(`Level ${level}: ${error.message}`);
      }
    }

    for (const item of [...created, ...reused]) {
      if (me.roles.highest.position <= item.role.position) {
        warnings.push(
          `Level ${item.level}: <@&${item.role.id}> is above or equal to my highest role — move my role above it.`,
        );
      }
    }

    setup.levelRoleIds = roleIds;
    if (disabled.size) setup.levelRoleDisabled = [...disabled];
    else delete setup.levelRoleDisabled;
    saveSetupState();

    const lines = [
      `Mapped **${Object.keys(roleIds).length}** level reward role(s).`,
    ];
    if (created.length) {
      lines.push(
        '',
        '**Created:**',
        ...created.map((item) => `• Level ${item.level}: <@&${item.role.id}>`),
      );
    }
    if (reused.length) {
      lines.push('', `**Already existed / mapped:** ${reused.length}`);
    }
    if (warnings.length) {
      lines.push('', '**Check role order:**', ...warnings.map((line) => `⚠️ ${line}`));
    }
    if (errors.length) {
      lines.push('', '**Could not create:**', ...errors.map((line) => `❌ ${line}`));
    }

    return interaction.editReply({
      embeds: [
        textEmbed(lines.join('\n'), {
          title: '🏅 Level Roles Setup',
          footer: { text: 'Rewards are assigned on level up • Keep my role above them' },
        }),
      ],
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'add') {
    const level = normalizeLevel(interaction.options.getInteger('level', true));
    const role = interaction.options.getRole('role', true);
    if (!level) return respond(interaction, 'Level must be between **1** and **1000**.');
    if (!role || role.id === guild.id || role.name === '@everyone') {
      return respond(interaction, 'That role cannot be used as a reward.');
    }
    if (role.managed) {
      return respond(interaction, 'That role is managed by an integration and cannot be assigned.');
    }
    if (!me?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
      return respond(interaction, 'I need the **Manage Roles** permission to assign reward roles.');
    }
    if (me.roles.highest.position <= role.position) {
      return respond(
        interaction,
        `I can’t assign **${role.name}** — its position must be below my highest role.`,
      );
    }
    const actorMember = interaction.member;
    if (
      !isOwner &&
      actorMember?.roles?.highest &&
      actorMember.roles.highest.position <= role.position
    ) {
      return respond(
        interaction,
        `**${role.name}** is above or equal to your highest role — you can’t assign it.`,
      );
    }

    const setup = ensureGuildSetup(guild.id);
    const roleIds = { ...(setup.levelRoleIds || {}) };
    const key = String(level);
    if (roleIds[key] === role.id) {
      return respond(interaction, `Level **${level}** already uses **${role.name}**.`);
    }
    roleIds[key] = role.id;
    setup.levelRoleIds = roleIds;
    if (Array.isArray(setup.levelRoleDisabled)) {
      const disabled = setup.levelRoleDisabled.map(String).filter((item) => item !== key);
      if (disabled.length) setup.levelRoleDisabled = disabled;
      else delete setup.levelRoleDisabled;
    }
    saveSetupState();

    return interaction.reply({
      embeds: [
        textEmbed(
          `✅ Level **${level}** reward is now <@&${role.id}>.\nMembers keep only their highest earned reward role.`,
        ),
      ],
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'remove') {
    const level = normalizeLevel(interaction.options.getInteger('level', true));
    if (!level) return respond(interaction, 'Level must be between **1** and **1000**.');
    const setup = ensureGuildSetup(guild.id);
    const roleIds = { ...(setup.levelRoleIds || {}) };
    const key = String(level);
    if (!roleIds[key]) {
      return respond(interaction, `No reward role is mapped to Level **${level}**.`);
    }
    delete roleIds[key];
    setup.levelRoleIds = roleIds;
    const disabled = new Set(
      Array.isArray(setup.levelRoleDisabled) ? setup.levelRoleDisabled.map(String) : [],
    );
    disabled.add(key);
    setup.levelRoleDisabled = [...disabled];

    const isDefault = (config.levelRoles || []).some(
      (entry) => normalizeLevel(entry.level) === level,
    );
    saveSetupState();
    return respond(
      interaction,
      `🗑️ Removed the reward mapping for Level **${level}**. The role itself was not deleted.${
        isDefault ? ' Running `/levelroles setup` will add this default tier back.' : ''
      }`,
    );
  }
}

async function handleLevelChannelCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Level-up announcements only work inside a server.');

  const isOwner = guild.ownerId === interaction.user.id;
  const perms = interaction.memberPermissions;
  const canManage =
    isOwner ||
    Boolean(perms?.has(PermissionFlagsBits.ManageChannels)) ||
    Boolean(perms?.has(PermissionFlagsBits.ManageGuild));
  if (!canManage) {
    return respond(
      interaction,
      'You need **Manage Channels** or **Manage Server** to configure level-up announcements.',
    );
  }

  const sub = interaction.options.getSubcommand();
  const setup = ensureGuildSetup(guild.id);

  if (sub === 'set') {
    const channel = interaction.options.getChannel('channel', true);
    if (!channel || channel.type !== ChannelType.GuildText) {
      return respond(interaction, 'Pick a text channel for level-up announcements.');
    }
    setup.levelChannelId = channel.id;
    saveSetupState();
    return interaction.reply({
      embeds: [
        textEmbed(
          `✨ Level-up announcements will be posted in <#${channel.id}>.\nMake sure I can send messages there.`,
        ),
      ],
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'off') {
    setup.levelChannelId = null;
    saveSetupState();
    return respond(interaction, '🔇 Level-up announcements are now off for this server.');
  }
}

// ---------------------------------------------------------------------------
// Polls: /poll (native Discord polls)
// ---------------------------------------------------------------------------

const POLL_MAX_ANSWERS = 10;
const POLL_MAX_ANSWER_LENGTH = 55;

async function handlePollCommand(interaction) {
  const question = interaction.options.getString('question', true).trim();
  const rawOptions = interaction.options.getString('options', true);
  const hours = interaction.options.getInteger('hours') ?? 24;
  const multiple = interaction.options.getBoolean('multiple') ?? false;

  const answers = rawOptions
    .split(/\r?\n|\|/)
    .map((value) => value.trim())
    .filter(Boolean);

  if (!question) {
    return respond(interaction, 'Please provide a poll question.');
  }
  if (answers.length < 2) {
    return respond(
      interaction,
      'Give at least **2 options**, separated by `|` or new lines — e.g. `Pizza | Burger | Sushi`.',
    );
  }
  if (answers.length > POLL_MAX_ANSWERS) {
    return respond(
      interaction,
      `Polls can have at most **${POLL_MAX_ANSWERS}** options.`,
    );
  }
  const tooLong = answers.find((answer) => answer.length > POLL_MAX_ANSWER_LENGTH);
  if (tooLong) {
    return respond(
      interaction,
      `Each option must be **${POLL_MAX_ANSWER_LENGTH} characters or fewer**: \`${tooLong.slice(0, 60)}\``,
    );
  }
  if (new Set(answers.map((answer) => answer.toLowerCase())).size !== answers.length) {
    return respond(interaction, 'Poll options must be unique.');
  }

  try {
    await interaction.reply({
      poll: {
        question: { text: question },
        answers: answers.map((text) => ({ text })),
        duration: hours,
        allowMultiselect: multiple,
        layoutType: PollLayoutType.Default,
      },
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.warn('Could not create the poll:', error.message);
    await respond(interaction, 'Discord rejected that poll — try shorter options or a different question.').catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Birthdays: /b-day set|remove|list|channel + daily announcements
// ---------------------------------------------------------------------------

const BIRTHDAY_STATE_FILE = path.join(config.dataDir, 'birthdays.json');
const birthdayState = { guilds: {} };
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DAY_MS = 24 * 60 * 60 * 1000;
const BIRTHDAY_CHECK_INTERVAL_MS = 60_000;

function loadBirthdays() {
  try {
    const raw = JSON.parse(fs.readFileSync(BIRTHDAY_STATE_FILE, 'utf8'));
    birthdayState.guilds =
      raw.guilds && typeof raw.guilds === 'object' && !Array.isArray(raw.guilds)
        ? raw.guilds
        : {};
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the birthday state:', error.message);
    }
  }
}

function saveBirthdays() {
  try {
    fs.mkdirSync(path.dirname(BIRTHDAY_STATE_FILE), { recursive: true });
    fs.writeFileSync(BIRTHDAY_STATE_FILE, JSON.stringify(birthdayState, null, 2));
  } catch (error) {
    console.warn('Could not save the birthday state:', error.message);
  }
}

function guildBirthdayState(guildId) {
  if (!birthdayState.guilds[guildId]) birthdayState.guilds[guildId] = {};
  const state = birthdayState.guilds[guildId];
  if (!state.users || typeof state.users !== 'object' || Array.isArray(state.users)) {
    state.users = {};
  }
  return state;
}

function birthdayTimezone() {
  const zone = String(config.birthdays.timezone || '').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(new Date());
    return zone;
  } catch {
    console.warn(`Invalid BIRTHDAY_TIMEZONE "${zone}" — using UTC.`);
    return 'UTC';
  }
}

function zonedDateParts(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: birthdayTimezone(),
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date);
    const read = (type) => Number(parts.find((part) => part.type === type)?.value);
    const result = { year: read('year'), month: read('month'), day: read('day') };
    if (result.year && result.month && result.day) return result;
  } catch (error) {
    console.warn('Could not resolve the birthday date:', error.message);
  }
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

function birthdayMaxDay(month) {
  return [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] || 0;
}

function birthdayLabel(month, day) {
  return `${MONTH_NAMES[month - 1] || month} ${day}`;
}

function nextBirthday(month, day, today) {
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  for (let offset = 0; offset <= 8; offset += 1) {
    const year = today.year + offset;
    const candidate = new Date(Date.UTC(year, month - 1, day));
    if (candidate.getUTCMonth() !== month - 1 || candidate.getUTCDate() !== day) continue;
    if (candidate.getTime() >= todayUtc) {
      return { year, daysUntil: Math.round((candidate.getTime() - todayUtc) / DAY_MS) };
    }
  }
  return null;
}

async function handleBirthdayCommand(interaction) {
  const sub = interaction.options.getSubcommand();
  const guild = interaction.guild;
  const state = guildBirthdayState(guild.id);

  if (sub === 'set') {
    const month = interaction.options.getInteger('month', true);
    const day = interaction.options.getInteger('day', true);
    if (day < 1 || day > birthdayMaxDay(month)) {
      return respond(
        interaction,
        `That date isn’t valid — ${MONTH_NAMES[month - 1]} has at most **${birthdayMaxDay(month)}** days.`,
      );
    }

    state.users[interaction.user.id] = { month, day };
    saveBirthdays();

    const channelId = state.channelId || config.birthdays.channelId;
    const channel = channelId ? await getTextChannel(guild, channelId) : null;
    return interaction.reply({
      embeds: [
        textEmbed(
          [
            `🎂 Birthday saved: **${birthdayLabel(month, day)}**.`,
            channel
              ? `I’ll announce it in <#${channel.id}> on the day (${birthdayTimezone()}).`
              : 'Ask an admin to set an announcement channel with /b-day channel #channel.',
          ].join('\n'),
          {
            title: '🎂 Birthday',
            footer: { text: 'Use /b-day remove to delete it' },
          },
        ),
      ],
      ephemeral: true,
    });
  }

  if (sub === 'remove') {
    if (!state.users[interaction.user.id]) {
      return respond(interaction, 'You don’t have a saved birthday.');
    }
    delete state.users[interaction.user.id];
    saveBirthdays();
    return respond(interaction, '🗑️ Removed your saved birthday.');
  }

  if (sub === 'list') {
    const today = zonedDateParts();
    const entries = Object.entries(state.users)
      .filter(
        ([, record]) =>
          record &&
          Number.isInteger(record.month) &&
          Number.isInteger(record.day) &&
          record.month >= 1 &&
          record.month <= 12 &&
          record.day >= 1 &&
          record.day <= birthdayMaxDay(record.month),
      )
      .map(([userId, record]) => ({
        userId,
        month: record.month,
        day: record.day,
        next: nextBirthday(record.month, record.day, today),
      }))
      .filter((entry) => entry.next)
      .sort((a, b) => a.next.daysUntil - b.next.daysUntil || a.month - b.month || a.day - b.day);

    if (!entries.length) {
      return interaction.reply({
        embeds: [
          textEmbed('No birthdays saved yet — add yours with /b-day set month day.', {
            title: '🎂 Upcoming Birthdays',
          }),
        ],
      });
    }

    const shown = entries.slice(0, 30);
    const lines = shown.map((entry) => {
      const when =
        entry.next.daysUntil === 0
          ? '🎉 **Today!**'
          : `in **${entry.next.daysUntil}** day${entry.next.daysUntil === 1 ? '' : 's'}`;
      return `• <@${entry.userId}> — **${birthdayLabel(entry.month, entry.day)}** (${when})`;
    });
    if (entries.length > shown.length) {
      lines.push(`…and **${entries.length - shown.length}** more`);
    }

    return interaction.reply({
      embeds: [
        {
          color: COLOR,
          title: '🎂 Upcoming Birthdays',
          description: lines.join('\n'),
          footer: { text: `Timezone: ${birthdayTimezone()}` },
          timestamp: new Date().toISOString(),
        },
      ],
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'channel') {
    if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) {
      return respond(
        interaction,
        'You need **Manage Channels** to set the birthday announcement channel.',
      );
    }
    const channel = interaction.options.getChannel('channel', true);
    if (!channel || channel.type !== ChannelType.GuildText) {
      return respond(interaction, 'Pick a text channel for birthday announcements.');
    }
    state.channelId = channel.id;
    saveBirthdays();
    return respond(
      interaction,
      `🎂 Birthday announcements will be posted in <#${channel.id}> (${birthdayTimezone()}).`,
    );
  }
}

let birthdayCheckInProgress = false;
let birthdayTimer = null;

async function checkBirthdays(readyClient) {
  if (birthdayCheckInProgress) return;
  birthdayCheckInProgress = true;
  try {
    const today = zonedDateParts();
    for (const guild of readyClient.guilds.cache.values()) {
      const state = birthdayState.guilds[guild.id];
      if (!state || !state.users) continue;

      const channelId = state.channelId || config.birthdays.channelId;
      if (!channelId) continue;

      const due = Object.entries(state.users).filter(
        ([, record]) =>
          record &&
          record.month === today.month &&
          record.day === today.day &&
          Number(record.announcedYear) !== today.year,
      );
      if (!due.length) continue;

      const channel = await getTextChannel(guild, channelId);
      if (!channel) continue;

      const ids = due.map(([userId]) => userId);
      const mentions = ids.map((id) => `<@${id}>`).join(', ');
      const description =
        ids.length === 1
          ? `🎉 It’s ${mentions}’s birthday today! Wish them a happy birthday!`
          : `🎉 ${mentions} are celebrating birthdays today! Wish them a happy birthday!`;

      try {
        await channel.send({
          embeds: [
            {
              color: 0xff6ec7,
              title: '🎂 Happy Birthday!',
              description,
              footer: { text: 'Set your birthday with /b-day set' },
              timestamp: new Date().toISOString(),
            },
          ],
          allowedMentions: { users: ids },
        });
      } catch (error) {
        console.warn(`Could not announce birthdays in ${guild.name}:`, error.message);
        continue;
      }

      for (const [, record] of due) record.announcedYear = today.year;
      saveBirthdays();
    }
  } finally {
    birthdayCheckInProgress = false;
  }
}

function startBirthdayScheduler(readyClient) {
  if (birthdayTimer) clearInterval(birthdayTimer);
  const run = () =>
    checkBirthdays(readyClient).catch((error) =>
      console.warn('Birthday check failed:', error.message),
    );
  run();
  birthdayTimer = setInterval(run, BIRTHDAY_CHECK_INTERVAL_MS);
  if (typeof birthdayTimer.unref === 'function') birthdayTimer.unref();
}

// ---------------------------------------------------------------------------
// One-time v1.1.1 server upgrade: Owner role, emoji channel names, #commands,
// and remembering the welcome channel + Member join role. Does not create or
// change channel permissions or unrelated channels.
// ---------------------------------------------------------------------------

const SERVER_UPGRADE_VERSION = 2;

const OWNER_ROLE_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.EmbedLinks,
  PermissionFlagsBits.AttachFiles,
  PermissionFlagsBits.AddReactions,
  PermissionFlagsBits.ManageChannels,
  PermissionFlagsBits.ManageMessages,
  PermissionFlagsBits.KickMembers,
  PermissionFlagsBits.BanMembers,
  PermissionFlagsBits.ModerateMembers,
  PermissionFlagsBits.ManageNicknames,
  PermissionFlagsBits.Connect,
  PermissionFlagsBits.Speak,
  PermissionFlagsBits.MoveMembers,
];

const EMOJI_TEXT_CHANNELS = [
  { key: 'announcements', name: '📢・announcements' },
  { key: 'rules', name: '📜・rules' },
  { key: 'welcome', name: '👋・welcome' },
  { key: 'commands', name: '🤖・commands' },
  { key: 'chat', name: '💬・chat' },
  { key: 'media', name: '🖼️・media' },
  { key: 'memes', name: '😂・memes' },
  { key: 'introductions', name: '🙋・introductions' },
  { key: 'level-up', name: '✨・level-up' },
  { key: 'staff-chat', name: '🛡️・staff-chat' },
  { key: 'mod-logs', name: '📋・mod-logs' },
  { key: 'create-a-ticket', name: '🎫・create-a-ticket' },
];

const EMOJI_VOICE_CHANNELS = [
  { key: 'General', name: '🔊・General' },
  { key: 'Gaming', name: '🎮・Gaming' },
  { key: 'AFK', name: '🌙・AFK' },
];

function channelKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function hasLeadingEmoji(name) {
  return /^[^\p{L}\p{N}\s]/u.test(String(name || '').trim());
}

function findChannelByKey(guild, key, type) {
  const wanted = channelKey(key);
  return (
    guild.channels.cache.find(
      (channel) => channel.type === type && channelKey(channel.name) === wanted,
    ) || null
  );
}

function findRoleByName(guild, name) {
  return (
    guild.roles.cache.find(
      (role) => !role.managed && role.name.toLowerCase() === String(name).toLowerCase(),
    ) || null
  );
}

async function ensureOwnerRole(guild) {
  const existing = findRoleByName(guild, 'Owner');
  if (existing) return { role: existing, created: false };

  const me = guild.members.me;
  if (!me?.permissions?.has(PermissionFlagsBits.ManageRoles)) {
    return { role: null, created: false };
  }

  const wanted = OWNER_ROLE_PERMISSIONS.reduce((bits, flag) => bits | BigInt(flag), 0n);
  const permissions = wanted & BigInt(me.permissions.bitfield);
  const role = await guild.roles.create({
    name: 'Owner',
    color: 0xf1c40f,
    hoist: true,
    mentionable: false,
    permissions,
    reason: 'Server upgrade: add Owner role',
  });
  return { role, created: true };
}

async function upgradeServer(guild) {
  const setup = guildSetup(guild.id);
  const state = { ...setup, guildId: guild.id };
  if ((Number(state.upgradeVersion) || 1) >= SERVER_UPGRADE_VERSION) return;

  const me = guild.members.me;
  const changes = [];

  // 1) Owner role: reuse an existing "Owner" role or create one, then give it
  // to the server owner when the bot's role is high enough.
  try {
    const { role: ownerRole, created } = await ensureOwnerRole(guild);
    if (ownerRole) {
      if (created) changes.push('created Owner role');
      const ownerMember = await guild.fetchOwner().catch(() => null);
      if (
        ownerMember &&
        me &&
        me.roles.highest.position > ownerRole.position &&
        !ownerMember.roles.cache.has(ownerRole.id)
      ) {
        await ownerMember.roles.add(ownerRole, 'Server upgrade: Owner role');
        changes.push('gave Owner role to server owner');
      }
      if (!state.ownerRoleId) state.ownerRoleId = ownerRole.id;
      if (!Array.isArray(state.staffRoleIds)) state.staffRoleIds = [];
      if (!state.staffRoleIds.includes(ownerRole.id)) state.staffRoleIds.push(ownerRole.id);
    }
  } catch (error) {
    console.warn('Owner role upgrade failed:', error.message);
  }

  // 2) Add emojis to existing plain-named template channels. Custom-named or
  // already-emoji channels are left alone. Create only #commands when missing.
  if (me?.permissions?.has(PermissionFlagsBits.ManageChannels)) {
    for (const def of EMOJI_TEXT_CHANNELS) {
      const existing = findChannelByKey(guild, def.key, ChannelType.GuildText);
      if (existing) {
        if (existing.name !== def.name && !hasLeadingEmoji(existing.name)) {
          const oldName = existing.name;
          try {
            await existing.setName(def.name, 'Server upgrade: add emoji to channel names');
            changes.push(`renamed #${oldName} → #${def.name}`);
          } catch (error) {
            console.warn(`Could not rename #${oldName}:`, error.message);
          }
        }
      } else if (def.key === 'commands') {
        try {
          const info = findChannelByKey(guild, 'info', ChannelType.GuildCategory);
          const created = await guild.channels.create({
            name: def.name,
            type: ChannelType.GuildText,
            parent: info?.id || undefined,
            reason: 'Server upgrade: add commands channel',
          });
          changes.push(`created #${created.name}`);
        } catch (error) {
          console.warn('Could not create the #commands channel:', error.message);
        }
      }
    }

    for (const def of EMOJI_VOICE_CHANNELS) {
      const existing = findChannelByKey(guild, def.key, ChannelType.GuildVoice);
      if (existing && existing.name !== def.name && !hasLeadingEmoji(existing.name)) {
        const oldName = existing.name;
        try {
          await existing.setName(def.name, 'Server upgrade: add emoji to channel names');
          changes.push(`renamed voice ${oldName} → ${def.name}`);
        } catch (error) {
          console.warn(`Could not rename voice channel ${oldName}:`, error.message);
        }
      }
    }
  }

  // 3) Remember the welcome channel and Member role so join messages and the
  // join role work even without any admin setup step.
  const welcome = findChannelByKey(guild, 'welcome', ChannelType.GuildText);
  if (welcome) state.welcomeChannelId = welcome.id;
  const memberRole = findRoleByName(guild, 'Member');
  if (memberRole) state.memberRoleId = memberRole.id;

  state.upgradeVersion = SERVER_UPGRADE_VERSION;
  setupState.guilds[guild.id] = state;
  saveSetupState();
  if (changes.length) console.log(`Server upgrade (${guild.name}): ${changes.join(', ')}`);
}

async function applyServerUpgrades(readyClient) {
  const guilds =
    config.guildId && readyClient.guilds.cache.has(config.guildId)
      ? [readyClient.guilds.cache.get(config.guildId)]
      : [...readyClient.guilds.cache.values()];

  for (const guild of guilds) {
    try {
      await upgradeServer(guild);
    } catch (error) {
      console.warn(`Server upgrade failed for ${guild.name}:`, error.message);
    }
  }
}

async function handleMemberJoin(member) {
  if (member.user.bot) return;
  const setup = guildSetup(member.guild.id);
  let role = setup.memberRoleId ? member.guild.roles.cache.get(setup.memberRoleId) : null;
  if (!role) role = findRoleByName(member.guild, 'Member');
  const me = member.guild.members.me;
  if (
    role &&
    !member.roles.cache.has(role.id) &&
    (!me || me.roles.highest.position > role.position)
  ) {
    await member
      .roles.add(role, 'Join role: Member')
      .catch((error) => console.warn('Could not add the Member role:', error.message));
  }
  await handleWelcome(member);
}

// ---------------------------------------------------------------------------
// /whois: user information card
// ---------------------------------------------------------------------------

async function handleWhoisCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'User info only works inside a server.');

  const user = interaction.options.getUser('user') ?? interaction.user;
  await interaction.deferReply();

  const member = await guild.members.fetch(user.id).catch(() => null);
  const createdTs = Math.floor(user.createdTimestamp / 1000);
  const fields = [
    { name: 'Username', value: user.tag ?? user.username, inline: true },
    { name: 'User ID', value: user.id, inline: true },
    { name: 'Bot', value: user.bot ? 'Yes' : 'No', inline: true },
  ];

  if (!member) {
    fields.push({ name: 'Member', value: 'Not in this server', inline: true });
  } else {
    if (member.nickname) {
      fields.push({ name: 'Nickname', value: member.nickname, inline: true });
    }
    if (guild.ownerId === member.id) {
      fields.push({ name: 'Server owner', value: 'Yes', inline: true });
    }
    fields.push({
      name: 'Account created',
      value: `<t:${createdTs}:F>\n(<t:${createdTs}:R>)`,
    });
    if (member.joinedTimestamp) {
      const joinedTs = Math.floor(member.joinedTimestamp / 1000);
      fields.push({
        name: 'Joined server',
        value: `<t:${joinedTs}:F>\n(<t:${joinedTs}:R>)`,
      });
    }
    if (typeof member.isCommunicationDisabled === 'function' && member.isCommunicationDisabled()) {
      const until = member.communicationDisabledUntilTimestamp;
      fields.push({
        name: 'Timed out',
        value: until ? `Until <t:${Math.floor(until / 1000)}:f>` : 'Yes',
      });
    }
  }

  if (member) {
    const roles = [...member.roles.cache.values()]
      .filter((role) => role.id !== guild.id)
      .sort((a, b) => b.position - a.position);
    const shown = roles.slice(0, 25).map((role) => `<@&${role.id}>`);
    if (roles.length > shown.length) shown.push(`+${roles.length - shown.length} more`);
    fields.push({
      name: `Roles (${roles.length})`,
      value: shown.length ? shown.join(' ') : 'No roles',
    });
    const highest = member.roles.highest;
    if (highest && highest.id !== guild.id) {
      fields.push({ name: 'Highest role', value: `<@&${highest.id}>`, inline: true });
    }
  } else {
    fields.push({
      name: 'Account created',
      value: `<t:${createdTs}:F>\n(<t:${createdTs}:R>)`,
    });
  }

  const embed = {
    color: COLOR,
    title: `👤 ${user.displayName ?? user.username}`,
    fields,
    footer: { text: `Requested by ${interaction.user.tag ?? interaction.user.username}` },
    timestamp: new Date().toISOString(),
  };
  const avatar = user.displayAvatarURL({ size: 256 });
  if (avatar) embed.thumbnail = { url: avatar };

  return interaction.editReply({
    embeds: [embed],
    allowedMentions: { parse: [] },
  });
}

// ---------------------------------------------------------------------------
// Quotes: /makequote and /quote (saved quote cards, quote-bot style)
// ---------------------------------------------------------------------------

const QUOTE_STATE_FILE = path.join(config.dataDir, 'quotes.json');
const quoteState = { quotes: [] };

function loadQuotes() {
  try {
    const raw = JSON.parse(fs.readFileSync(QUOTE_STATE_FILE, 'utf8'));
    quoteState.quotes = Array.isArray(raw.quotes)
      ? raw.quotes.filter(
          (quote) =>
            quote &&
            quote.guildId &&
            Number.isFinite(quote.id) &&
            typeof quote.text === 'string' &&
            quote.text.trim(),
        )
      : [];
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the quote state:', error.message);
    }
  }
}

function saveQuotes() {
  try {
    fs.mkdirSync(path.dirname(QUOTE_STATE_FILE), { recursive: true });
    if (quoteState.quotes.length > 20_000) {
      quoteState.quotes = quoteState.quotes.slice(-20_000);
    }
    fs.writeFileSync(QUOTE_STATE_FILE, JSON.stringify(quoteState, null, 2));
  } catch (error) {
    console.warn('Could not save the quote state:', error.message);
  }
}

function nextQuoteId(guildId) {
  return quoteState.quotes
    .filter((quote) => quote.guildId === guildId)
    .reduce((highest, quote) => Math.max(highest, quote.id), 0) + 1;
}

function quotedText(text) {
  return String(text)
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join('\n');
}

function quoteEmbed(quote, authorUser = null) {
  const embed = {
    color: COLOR,
    author: { name: `💬 Quote #${quote.id}` },
    description: quotedText(quote.text),
    fields: [
      { name: 'Said by', value: `<@${quote.authorId}>`, inline: true },
      { name: 'Saved by', value: `<@${quote.createdBy}>`, inline: true },
    ],
    footer: { text: 'Saved for the server' },
    timestamp: new Date(quote.createdAt).toISOString(),
  };
  const avatar = authorUser?.displayAvatarURL?.({ size: 128 });
  if (avatar) embed.thumbnail = { url: avatar };
  return embed;
}

let quoteImageRenderer;
function getQuoteImageRenderer() {
  if (quoteImageRenderer !== undefined) return quoteImageRenderer;
  try {
    quoteImageRenderer = require('./quote-image').renderQuoteImage;
  } catch (error) {
    console.warn('Quote image renderer unavailable, using embed fallback:', error.message);
    quoteImageRenderer = false;
  }
  return quoteImageRenderer;
}

async function buildQuoteReply(interaction, quote) {
  let authorMember = null;
  let authorUser = null;
  try {
    authorMember = await interaction.guild.members.fetch(quote.authorId);
    authorUser = authorMember.user;
  } catch {
    authorUser = await interaction.client.users.fetch(quote.authorId).catch(() => null);
  }

  const authorName =
    authorMember?.displayName || authorUser?.displayName || authorUser?.username || 'Unknown';
  const authorUsername = authorUser?.username || 'unknown';
  const render = getQuoteImageRenderer();

  if (render) {
    try {
      let avatarBuffer = null;
      if (authorUser) {
        try {
          const avatarUrl = authorUser.displayAvatarURL({ extension: 'png', size: 512 });
          const response = await fetch(avatarUrl);
          if (response.ok) avatarBuffer = Buffer.from(await response.arrayBuffer());
        } catch (error) {
          console.warn('Could not download the quote avatar:', error.message);
        }
      }

      const buffer = await render({
        text: quote.text,
        authorName,
        authorUsername,
        quoteId: quote.id,
        watermark: `Potatoes INC. • Quote #${quote.id}`,
        avatar: avatarBuffer,
      });
      const fileName = `quote-${quote.id}.png`;
      return {
        files: [new AttachmentBuilder(buffer, { name: fileName })],
        embeds: [
          {
            color: COLOR,
            image: { url: `attachment://${fileName}` },
            footer: { text: `Quote #${quote.id} • /quote ${quote.id}` },
          },
        ],
        allowedMentions: { parse: [] },
      };
    } catch (error) {
      console.warn('Could not render the quote image:', error.message);
    }
  }

  return {
    embeds: [quoteEmbed(quote, authorUser)],
    allowedMentions: { parse: [] },
  };
}

async function handleMakeQuoteCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Quotes only work inside a server.');

  const text = String(interaction.options.getString('text', true) || '').trim();
  if (!text) return respond(interaction, 'Write something to quote first.');
  const author = interaction.options.getUser('user') ?? interaction.user;

  const quote = {
    id: nextQuoteId(guild.id),
    guildId: guild.id,
    text: text.slice(0, 1000),
    authorId: author.id,
    createdBy: interaction.user.id,
    createdAt: Date.now(),
    channelId: interaction.channelId,
  };
  quoteState.quotes.push(quote);
  saveQuotes();

  await interaction.deferReply();
  const payload = await buildQuoteReply(interaction, quote);
  return interaction.editReply(payload);
}

async function handleQuoteCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Quotes only work inside a server.');

  const guildQuotes = quoteState.quotes.filter((quote) => quote.guildId === guild.id);
  if (!guildQuotes.length) {
    return respond(interaction, 'No quotes saved yet — add one with `/makequote`.');
  }

  const id = interaction.options.getInteger('id');
  const user = interaction.options.getUser('user');
  let quote;

  if (id !== null && id !== undefined) {
    quote = guildQuotes.find((entry) => entry.id === id);
    if (!quote) return respond(interaction, `Quote **#${id}** was not found in this server.`);
  } else if (user) {
    const matching = guildQuotes.filter((entry) => entry.authorId === user.id);
    if (!matching.length) {
      return respond(interaction, `No quotes from <@${user.id}> yet.`);
    }
    quote = matching[Math.floor(Math.random() * matching.length)];
  } else {
    quote = guildQuotes[Math.floor(Math.random() * guildQuotes.length)];
  }

  await interaction.deferReply();
  const payload = await buildQuoteReply(interaction, quote);
  return interaction.editReply(payload);
}

// ---------------------------------------------------------------------------
// Temporary role drops: /drop and /drops
// Creates a role, posts a Claim button, gives the role to the first winners,
// and deletes the role when the selected time runs out.
// ---------------------------------------------------------------------------

const DROP_STATE_FILE = path.join(config.dataDir, 'drops.json');
const dropState = { counter: 0, drops: [] };
const DROP_MIN_DURATION_MS = 10_000;
const DROP_MAX_DURATION_MS = 30 * 86_400_000;
const DROP_MAX_WINNERS = 25;
const DROP_ROLE_MAX_LENGTH = 80;
const DROP_CHECK_INTERVAL_MS = 15_000;
let dropTimer = null;
const dropLocks = new Map();

function loadDrops() {
  try {
    const raw = JSON.parse(fs.readFileSync(DROP_STATE_FILE, 'utf8'));
    dropState.counter =
      Number.isInteger(raw.counter) && raw.counter >= 0 ? raw.counter : 0;
    const saved = Array.isArray(raw.drops) ? raw.drops : [];
    dropState.drops = [];
    for (const drop of saved) {
      if (
        !drop ||
        !Number.isInteger(drop.id) ||
        drop.id < 1 ||
        typeof drop.guildId !== 'string' ||
        !drop.guildId ||
        typeof drop.roleId !== 'string' ||
        !drop.roleId ||
        !Number.isFinite(drop.expiresAt)
      ) {
        continue;
      }
      drop.roleName = String(drop.roleName || 'Drop role').slice(0, 100);
      drop.channelId = typeof drop.channelId === 'string' ? drop.channelId : null;
      drop.messageId = typeof drop.messageId === 'string' ? drop.messageId : null;
      drop.winners = Math.min(
        DROP_MAX_WINNERS,
        Math.max(1, Number.parseInt(drop.winners, 10) || 1),
      );
      drop.winnerIds = Array.isArray(drop.winnerIds)
        ? [
            ...new Set(
              drop.winnerIds.filter((id) => typeof id === 'string' && id.length > 0),
            ),
          ]
        : [];
      drop.color = Number.isInteger(drop.color) ? drop.color : null;
      drop.hoist = Boolean(drop.hoist);
      drop.hostId = typeof drop.hostId === 'string' ? drop.hostId : null;
      drop.createdAt = Number.isFinite(drop.createdAt) ? drop.createdAt : Date.now();
      drop.durationMs = Number.isFinite(drop.durationMs)
        ? drop.durationMs
        : Math.max(0, drop.expiresAt - drop.createdAt);
      dropState.drops.push(drop);
      dropState.counter = Math.max(dropState.counter, drop.id);
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('Could not read the drop state:', error.message);
    }
  }
}

function saveDropState() {
  try {
    fs.mkdirSync(path.dirname(DROP_STATE_FILE), { recursive: true });
    fs.writeFileSync(DROP_STATE_FILE, JSON.stringify(dropState, null, 2));
  } catch (error) {
    console.warn('Could not save the drop state:', error.message);
  }
}

function withDropLock(key, task) {
  const lockKey = String(key);
  const previous = dropLocks.get(lockKey) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => gate);
  dropLocks.set(lockKey, tail);

  return previous.then(async () => {
    try {
      return await task();
    } finally {
      release();
      if (dropLocks.get(lockKey) === tail) dropLocks.delete(lockKey);
    }
  });
}

function findDropById(id) {
  return dropState.drops.find((drop) => drop.id === id) || null;
}

function normaliseDropRoleName(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDropColor(value) {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { ok: true, color: null };
  }
  const text = String(value).trim();
  const long = /^#?([0-9a-f]{6})$/i.exec(text);
  if (long) return { ok: true, color: Number.parseInt(long[1], 16) };
  const short = /^#?([0-9a-f]{3})$/i.exec(text);
  if (short) {
    const expanded = short[1]
      .split('')
      .map((char) => `${char}${char}`)
      .join('');
    return { ok: true, color: Number.parseInt(expanded, 16) };
  }
  return { ok: false, color: null };
}

function randomDropColor() {
  const hue = Math.random() * 360;
  const saturation = 65 + Math.random() * 20;
  const lightness = 50 + Math.random() * 10;
  const c = (1 - Math.abs(2 * (lightness / 100) - 1)) * (saturation / 100);
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness / 100 - c / 2;

  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];

  const toByte = (value) => Math.max(0, Math.min(255, Math.round((value + m) * 255)));
  return (toByte(r) << 16) | (toByte(g) << 8) | toByte(b);
}

function formatHexColor(color) {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function dropDurationLabel(drop) {
  return formatDuration(Math.max(0, drop.expiresAt - drop.createdAt));
}

function dropWinnersText(drop) {
  if (!drop.winnerIds.length) return 'No one yet — be first!';
  return drop.winnerIds.map((id) => `<@${id}>`).join('\n');
}

function buildDropEmbed(drop) {
  const full = drop.winnerIds.length >= drop.winners;
  const remaining = Math.max(0, drop.winners - drop.winnerIds.length);
  const expiresTs = Math.floor(drop.expiresAt / 1000);
  return {
    color: drop.color ?? COLOR,
    title: `🎁 Drop #${drop.id} — ${drop.roleName}`,
    description:
      `First **${drop.winners}** to click **Claim** get <@&${drop.roleId}>!\n` +
      `The role is deleted <t:${expiresTs}:R> (<t:${expiresTs}:f>).` +
      (full ? '\n**All spots are claimed!** The role stays until the timer ends.' : ''),
    fields: [
      {
        name: `Winners (${drop.winnerIds.length}/${drop.winners})`,
        value: dropWinnersText(drop),
        inline: false,
      },
      { name: 'Ends', value: `<t:${expiresTs}:R>`, inline: true },
      {
        name: 'Host',
        value: drop.hostId ? `<@${drop.hostId}>` : 'Unknown',
        inline: true,
      },
    ],
    footer: {
      text: `Drop #${drop.id} • ${
        full ? 'All spots claimed' : `${remaining} spot${remaining === 1 ? '' : 's'} left`
      } • Role auto-deletes`,
    },
    timestamp: new Date(drop.createdAt).toISOString(),
  };
}

function dropComponents(drop) {
  const full = drop.winnerIds.length >= drop.winners;
  return [
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Success,
          custom_id: `drop_claim:${drop.id}`,
          label: full ? 'All claimed' : 'Claim',
          emoji: { name: '🎁' },
          disabled: full,
        },
      ],
    },
  ];
}

function buildEndedDropEmbed(drop, { reason, actorId, roleDeleted, roleMissing }) {
  const cancelled = reason === 'cancelled';
  let title = `🏁 Drop #${drop.id} ended`;
  let color = 0x95a5a6;
  let description;

  if (cancelled) {
    title = `🚫 Drop #${drop.id} cancelled`;
    color = 0xed4245;
    const who = actorId ? `<@${actorId}>` : 'A moderator';
    if (roleMissing) {
      description = `${who} cancelled this drop — **${drop.roleName}** was already deleted.`;
    } else if (roleDeleted) {
      description = `${who} cancelled this drop — **${drop.roleName}** was deleted.`;
    } else {
      description = `${who} cancelled this drop, but I couldn’t delete **${drop.roleName}**. Check my **Manage Roles** permission and role position.`;
    }
  } else if (roleMissing || reason === 'role-missing') {
    description = `**${drop.roleName}** was deleted before the timer ended.`;
  } else if (!roleDeleted) {
    description = `**${drop.roleName}** couldn’t be deleted — check my **Manage Roles** permission and role position.`;
  } else {
    description = `**${drop.roleName}** was deleted after ${dropDurationLabel(drop)}.`;
  }

  return {
    color,
    title,
    description,
    fields: [
      {
        name: `Winners (${drop.winnerIds.length}/${drop.winners})`,
        value: dropWinnersText(drop),
      },
    ],
    footer: { text: `Drop #${drop.id} • Ended` },
    timestamp: new Date().toISOString(),
  };
}

function findDropGuild(guildId) {
  return client?.guilds?.cache.get(guildId) || null;
}

async function fetchDropRole(guild, roleId) {
  let role = guild.roles.cache.get(roleId) || null;
  if (!role) role = await guild.roles.fetch(roleId).catch(() => null);
  return role;
}

async function resolveDropChannel(guild, drop) {
  if (!guild || !drop.channelId) return null;
  let channel = guild.channels.cache.get(drop.channelId) || null;
  if (!channel) channel = await guild.channels.fetch(drop.channelId).catch(() => null);
  return channel && channel.isTextBased() ? channel : null;
}

async function updateDropMessage(guild, drop, { embed, components }) {
  const channel = await resolveDropChannel(guild, drop);
  if (!channel || !drop.messageId) return;
  const message = await channel.messages.fetch(drop.messageId).catch(() => null);
  if (!message) return;
  await message
    .edit({
      embeds: [embed],
      components,
      allowedMentions: { parse: [] },
    })
    .catch((error) => console.warn(`Could not update drop #${drop.id}:`, error.message));
}

async function endDropUnlocked(drop, { reason = 'expired', actorId = null } = {}) {
  const current = findDropById(drop.id) || drop;
  const guild = findDropGuild(current.guildId);
  let roleDeleted = false;
  let roleMissing = reason === 'role-missing';

  if (guild && reason !== 'role-missing') {
    const role = await fetchDropRole(guild, current.roleId);
    if (!role) {
      roleMissing = true;
    } else {
      try {
        await role.delete(
          `Drop #${current.id} ${reason === 'cancelled' ? 'cancelled' : 'ended'}`,
        );
        roleDeleted = true;
      } catch (error) {
        console.warn(`Could not delete drop role ${current.roleId}:`, error.message);
      }
    }
  }

  dropState.drops = dropState.drops.filter((entry) => entry.id !== current.id);
  saveDropState();

  const endedEmbed = buildEndedDropEmbed(current, {
    reason,
    actorId,
    roleDeleted,
    roleMissing,
  });

  if (guild) {
    await updateDropMessage(guild, current, { embed: endedEmbed, components: [] });
    if (reason !== 'role-missing') {
      const channel = await resolveDropChannel(guild, current);
      if (channel) {
        await channel
          .send({
            embeds: [endedEmbed],
            allowedMentions: { parse: [] },
          })
          .catch((error) =>
            console.warn(`Could not announce the end of drop #${current.id}:`, error.message),
          );
      }
    }
  }

  return { ok: true, roleDeleted, roleMissing };
}

let dropCheckInProgress = false;

async function checkDrops(readyClient) {
  if (dropCheckInProgress) return;
  dropCheckInProgress = true;
  try {
    for (const snapshot of [...dropState.drops]) {
      await withDropLock(snapshot.id, async () => {
        const drop = findDropById(snapshot.id);
        if (!drop) return;

        const guild =
          readyClient.guilds.cache.get(drop.guildId) ||
          (await readyClient.guilds.fetch(drop.guildId).catch(() => null));
        if (!guild) return;

        const role = await fetchDropRole(guild, drop.roleId);
        if (!role) {
          await endDropUnlocked(drop, { reason: 'role-missing' });
          return;
        }
        if (Date.now() >= drop.expiresAt) {
          await endDropUnlocked(drop, { reason: 'expired' });
        }
      });
    }
  } finally {
    dropCheckInProgress = false;
  }
}

function startDropScheduler(readyClient) {
  if (dropTimer) clearInterval(dropTimer);
  const run = () =>
    checkDrops(readyClient).catch((error) =>
      console.warn('Drop check failed:', error.message),
    );
  run();
  dropTimer = setInterval(run, DROP_CHECK_INTERVAL_MS);
  if (typeof dropTimer.unref === 'function') dropTimer.unref();
}

async function handleDropCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Drops only work inside a server.');

  const denied = checkActorPermission(
    guild,
    interaction.member,
    PermissionFlagsBits.ManageRoles,
    'Manage Roles',
  );
  if (denied) return respond(interaction, denied);

  const channel = interaction.channel;
  if (!channel || !channel.isTextBased()) {
    return respond(interaction, 'Run this in a text channel where the drop should be posted.');
  }

  const me = guild.members.me;
  if (!me || !me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    return respond(
      interaction,
      'I need the **Manage Roles** permission to create and delete temporary roles.',
    );
  }
  const channelPerms = channel.permissionsFor?.(me);
  if (
    channelPerms &&
    !channelPerms.has([
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.EmbedLinks,
    ])
  ) {
    return respond(
      interaction,
      `I need **View Channel**, **Send Messages**, and **Embed Links** in <#${channel.id}> to post the drop.`,
    );
  }

  const roleName = normaliseDropRoleName(interaction.options.getString('role', true));
  if (!roleName) return respond(interaction, 'Give the temporary role a name.');
  if (roleName.length > DROP_ROLE_MAX_LENGTH) {
    return respond(
      interaction,
      `Role names can be at most **${DROP_ROLE_MAX_LENGTH}** characters.`,
    );
  }
  if (/^@?everyone$/i.test(roleName)) {
    return respond(interaction, '`@everyone` can’t be used as a drop role name.');
  }

  const durationMs = parseDurationMs(interaction.options.getString('duration', true));
  if (
    !durationMs ||
    durationMs < DROP_MIN_DURATION_MS ||
    durationMs > DROP_MAX_DURATION_MS
  ) {
    return respond(
      interaction,
      'Choose a duration between **10s** and **30d** — e.g. `10m`, `1h`, `2d`.',
    );
  }

  const winners = interaction.options.getInteger('winners') ?? 1;
  if (!Number.isInteger(winners) || winners < 1 || winners > DROP_MAX_WINNERS) {
    return respond(
      interaction,
      `Winners must be between **1** and **${DROP_MAX_WINNERS}**.`,
    );
  }

  const colorResult = parseDropColor(interaction.options.getString('color'));
  if (!colorResult.ok) {
    return respond(
      interaction,
      'Use a hex color like `#ffcc00` (or leave it empty for a random color).',
    );
  }
  const color = colorResult.color ?? randomDropColor();
  const hoist = interaction.options.getBoolean('hoist') ?? false;

  await interaction.deferReply({ ephemeral: true });

  return withDropLock('create', async () => {
    const reply = (description) =>
      interaction
        .editReply({ embeds: [textEmbed(description)], allowedMentions: { parse: [] } })
        .catch(() => {});

    const lowerName = roleName.toLowerCase();
    const activeDuplicate = dropState.drops.find(
      (drop) =>
        drop.guildId === guild.id && String(drop.roleName).toLowerCase() === lowerName,
    );
    if (activeDuplicate) {
      return reply(
        `Drop **#${activeDuplicate.id}** already uses the role name **${activeDuplicate.roleName}**. Finish or cancel it first with \`/drops\`.`,
      );
    }
    const existingRole = guild.roles.cache.find(
      (role) => role.name.toLowerCase() === lowerName,
    );
    if (existingRole) {
      return reply(
        `A role named **${existingRole.name}** already exists. Pick another name for the temporary drop.`,
      );
    }

    // Place the drop role directly above the Owner role (and above the server
    // owner's highest role), while keeping it below the bot's highest role so
    // the bot can assign and delete it.
    const ownerMember = await guild.fetchOwner().catch(() => null);
    const ownerRole =
      (guildSetup(guild.id).ownerRoleId
        ? guild.roles.cache.get(guildSetup(guild.id).ownerRoleId)
        : null) || findRoleByName(guild, 'Owner');
    const ownerRoleId = ownerRole?.id || null;
    const ownerHighestRoleId = ownerMember?.roles?.highest?.id || null;
    const ownerPosition = Math.max(
      ownerRole?.position ?? 0,
      ownerMember?.roles?.highest?.position ?? 0,
    );
    const botPosition = me.roles.highest.position;
    if (botPosition <= ownerPosition) {
      return reply(
        'I can’t place a drop role above **Owner** because my highest role sits at or below Owner. Move my bot role above **Owner** and try again.',
      );
    }

    const dropId = dropState.counter + 1;
    let role;
    try {
      role = await guild.roles.create({
        name: roleName,
        color,
        hoist,
        mentionable: false,
        reason: `Temporary drop #${dropId} by ${interaction.user.tag}`,
      });
    } catch (error) {
      console.error('Failed to create drop role:', error);
      return reply(
        'I couldn’t create the temporary role. Check my **Manage Roles** permission and role position.',
      );
    }

    // New roles are inserted just below the bot's highest role — which is
    // already above Owner even when the bot role sits directly on top of
    // Owner. Creating the role shifts Owner down one slot, so refresh all
    // roles and check the real positions instead of the old ones.
    let freshRoles = await guild.roles.fetch().catch(() => guild.roles.cache);
    const currentRole = () =>
      freshRoles.get(role.id) || guild.roles.cache.get(role.id) || role;
    const ownerPositionNow = () => {
      const namedOwner = ownerRoleId ? freshRoles.get(ownerRoleId) : null;
      const highestOwner = ownerHighestRoleId
        ? freshRoles.get(ownerHighestRoleId)
        : null;
      return Math.max(namedOwner?.position ?? 0, highestOwner?.position ?? 0);
    };
    const botPositionNow = () =>
      guild.members.me?.roles.highest.position ?? botPosition;

    let placedRole = currentRole();
    let ownerPositionAfter = ownerPositionNow();
    if (placedRole.position <= ownerPositionAfter) {
      // Moving a role to Owner's current position inserts it directly above
      // Owner and shifts Owner down one slot (positions are like list indexes).
      const target = ownerPositionAfter;
      if (target < botPositionNow()) {
        try {
          await placedRole.setPosition(target, `Place drop #${dropId} above Owner`);
        } catch (error) {
          console.warn(`Could not position drop role ${role.id} above Owner:`, error.message);
        }
        freshRoles = await guild.roles.fetch().catch(() => guild.roles.cache);
        placedRole = currentRole();
        ownerPositionAfter = ownerPositionNow();
      }
    }

    if (
      placedRole.position <= ownerPositionAfter ||
      placedRole.position >= botPositionNow()
    ) {
      await placedRole
        .delete('Drop role could not be placed above Owner below the bot role')
        .catch(() => {});
      return reply(
        'I couldn’t place the temporary role above **Owner** and below my highest role. Check that my bot role has **Manage Roles** and sits above **Owner** with room for the drop role.',
      );
    }
    role = placedRole;

    const now = Date.now();
    const drop = {
      id: dropId,
      guildId: guild.id,
      channelId: channel.id,
      messageId: null,
      roleId: role.id,
      roleName,
      color,
      hoist,
      winners,
      winnerIds: [],
      hostId: interaction.user.id,
      createdAt: now,
      durationMs,
      expiresAt: now + durationMs,
    };

    let notice;
    try {
      notice = await channel.send({
        embeds: [buildDropEmbed(drop)],
        components: dropComponents(drop),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error('Failed to post drop message:', error);
      await role.delete(`Drop #${dropId} could not be posted`).catch(() => {});
      return reply(
        'I created the role but couldn’t post the drop message. Check my **Send Messages** and **Embed Links** permissions.',
      );
    }

    drop.messageId = notice.id;
    dropState.counter = dropId;
    dropState.drops.push(drop);
    saveDropState();

    const expiresTs = Math.floor(drop.expiresAt / 1000);
    return reply(
      `🎁 Drop **#${drop.id}** started in <#${channel.id}>!\n**Role:** **${role.name}** (${formatHexColor(color)})\n**Duration:** ${formatDuration(durationMs)} • **Winners:** ${winners}\nEnds <t:${expiresTs}:R>. Manage it with \`/drops list|cancel|extend\`.`,
    );
  });
}

async function handleDropClaimButton(interaction) {
  const rawId = interaction.customId.slice('drop_claim:'.length);
  const dropId = Number.parseInt(rawId, 10);

  await interaction.deferReply({ ephemeral: true });
  if (!Number.isInteger(dropId) || dropId < 1) {
    return interaction
      .editReply({ embeds: [textEmbed('This drop button is no longer active.')] })
      .catch(() => {});
  }

  return withDropLock(dropId, async () => {
    const reply = (description) =>
      interaction
        .editReply({ embeds: [textEmbed(description)], allowedMentions: { parse: [] } })
        .catch(() => {});

    const drop = findDropById(dropId);
    const guild = interaction.guild;
    if (!drop || !guild || drop.guildId !== guild.id) {
      return reply('This drop has ended.');
    }
    if (Date.now() >= drop.expiresAt) {
      await endDropUnlocked(drop, { reason: 'expired' }).catch((error) =>
        console.warn('Could not end expired drop:', error.message),
      );
      return reply('This drop has ended.');
    }
    if (drop.winnerIds.includes(interaction.user.id)) {
      return reply(
        `You already claimed **${drop.roleName}** — it disappears <t:${Math.floor(drop.expiresAt / 1000)}:R>.`,
      );
    }
    if (drop.winnerIds.length >= drop.winners) {
      await updateDropMessage(guild, drop, {
        embed: buildDropEmbed(drop),
        components: dropComponents(drop),
      }).catch(() => {});
      return reply(`All spots for **${drop.roleName}** are already claimed.`);
    }

    const member = await guild.members.fetch(interaction.user.id).catch(() => null);
    if (!member) return reply('I couldn’t find you in this server.');

    const role = await fetchDropRole(guild, drop.roleId);
    if (!role) {
      await endDropUnlocked(drop, { reason: 'role-missing' }).catch(() => {});
      return reply('This drop’s role no longer exists, so the drop has ended.');
    }

    const me = guild.members.me;
    if (
      !me?.permissions.has(PermissionFlagsBits.ManageRoles) ||
      me.roles.highest.position <= role.position
    ) {
      return reply(
        `I can’t assign **${drop.roleName}** right now — I need **Manage Roles** and my role must sit above the drop role.`,
      );
    }

    // Reserve the spot before awaiting Discord so two quick clickers can't
    // both take the last slot.
    drop.winnerIds.push(interaction.user.id);
    saveDropState();
    try {
      await member.roles.add(role, `Claimed temporary drop #${drop.id}`);
    } catch (error) {
      console.warn(`Could not assign drop role ${role.id} to ${member.id}:`, error.message);
      drop.winnerIds = drop.winnerIds.filter((id) => id !== interaction.user.id);
      saveDropState();
      return reply(
        `I couldn’t give you **${drop.roleName}**. Check my **Manage Roles** permission and role position.`,
      );
    }

    await updateDropMessage(guild, drop, {
      embed: buildDropEmbed(drop),
      components: dropComponents(drop),
    }).catch(() => {});

    const expiresTs = Math.floor(drop.expiresAt / 1000);
    const full = drop.winnerIds.length >= drop.winners;
    await interaction.user
      .send({
        embeds: [
          textEmbed(
            `🎁 You claimed **${drop.roleName}** in **${guild.name}**! The role will be deleted <t:${expiresTs}:R>.`,
          ),
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => {});

    return reply(
      `🎉 You claimed **${drop.roleName}**! It disappears <t:${expiresTs}:R>.${
        full ? '\nAll spots are now claimed.' : ''
      }`,
    );
  });
}

async function handleDropsCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'Drops only work inside a server.');

  const denied = checkActorPermission(
    guild,
    interaction.member,
    PermissionFlagsBits.ManageRoles,
    'Manage Roles',
  );
  if (denied) return respond(interaction, denied);

  const sub = interaction.options.getSubcommand();

  if (sub === 'list') {
    const active = dropState.drops
      .filter((drop) => drop.guildId === guild.id)
      .sort((a, b) => a.expiresAt - b.expiresAt);
    if (!active.length) {
      return interaction.reply({
        embeds: [
          textEmbed('No active drops right now. Start one with `/drop role duration`.'),
        ],
      });
    }

    const lines = active.map((drop) => {
      const full = drop.winnerIds.length >= drop.winners;
      return (
        `**#${drop.id}** — **${drop.roleName}**\n` +
        `${drop.winnerIds.length}/${drop.winners} claimed${full ? ' (full)' : ''} • ` +
        `ends <t:${Math.floor(drop.expiresAt / 1000)}:R> • <#${drop.channelId}>`
      );
    });

    return interaction.reply({
      embeds: [
        {
          color: COLOR,
          title: '🎁 Active Drops',
          description: lines.join('\n\n'),
          footer: { text: 'Manage with /drops cancel id or /drops extend id duration' },
          timestamp: new Date().toISOString(),
        },
      ],
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'cancel') {
    const id = interaction.options.getInteger('id', true);
    const existing = dropState.drops.find(
      (drop) => drop.guildId === guild.id && drop.id === id,
    );
    if (!existing) {
      return respond(
        interaction,
        `No active drop **#${id}** in this server. Use \`/drops list\`.`,
      );
    }

    await interaction.deferReply({ ephemeral: true });
    return withDropLock(id, async () => {
      const reply = (description) =>
        interaction.editReply({ embeds: [textEmbed(description)] }).catch(() => {});
      const drop = dropState.drops.find(
        (entry) => entry.guildId === guild.id && entry.id === id,
      );
      if (!drop) return reply(`Drop **#${id}** already ended.`);

      const result = await endDropUnlocked(drop, {
        reason: 'cancelled',
        actorId: interaction.user.id,
      });
      if (result.roleDeleted) {
        return reply(`🚫 Cancelled drop **#${id}** — **${drop.roleName}** was deleted.`);
      }
      if (result.roleMissing) {
        return reply(
          `🚫 Cancelled drop **#${id}** — **${drop.roleName}** was already deleted.`,
        );
      }
      return reply(
        `🚫 Cancelled drop **#${id}**, but I couldn’t delete **${drop.roleName}**. Check my **Manage Roles** permission and role position.`,
      );
    });
  }

  if (sub === 'extend') {
    const id = interaction.options.getInteger('id', true);
    const extendMs = parseDurationMs(interaction.options.getString('duration', true));
    if (
      !extendMs ||
      extendMs < DROP_MIN_DURATION_MS ||
      extendMs > DROP_MAX_DURATION_MS
    ) {
      return respond(
        interaction,
        'Choose an extension between **10s** and **30d** — e.g. `30m`, `2h`, `1d`.',
      );
    }

    const existing = dropState.drops.find(
      (drop) => drop.guildId === guild.id && drop.id === id,
    );
    if (!existing) {
      return respond(
        interaction,
        `No active drop **#${id}** in this server. Use \`/drops list\`.`,
      );
    }

    await interaction.deferReply({ ephemeral: true });
    return withDropLock(id, async () => {
      const reply = (description) =>
        interaction
          .editReply({ embeds: [textEmbed(description)], allowedMentions: { parse: [] } })
          .catch(() => {});
      const drop = dropState.drops.find(
        (entry) => entry.guildId === guild.id && entry.id === id,
      );
      if (!drop) return reply(`Drop **#${id}** already ended.`);

      const now = Date.now();
      if (now >= drop.expiresAt) {
        await endDropUnlocked(drop, { reason: 'expired' }).catch((error) =>
          console.warn('Could not end expired drop:', error.message),
        );
        return reply(`Drop **#${id}** has already ended.`);
      }
      if (drop.expiresAt + extendMs - now > DROP_MAX_DURATION_MS) {
        return reply('A drop can stay active for at most **30 days** from now.');
      }

      drop.expiresAt += extendMs;
      saveDropState();
      await updateDropMessage(guild, drop, {
        embed: buildDropEmbed(drop),
        components: dropComponents(drop),
      }).catch(() => {});

      return reply(
        `⏳ Extended drop **#${id}** by **${formatDuration(extendMs)}** — it now ends <t:${Math.floor(drop.expiresAt / 1000)}:R>.`,
      );
    });
  }

  return respond(interaction, 'Unknown drop action.');
}

// ---------------------------------------------------------------------------
// AI chat: /ai
// Keeps a short in-memory conversation per user + channel + mode. Gemini uses
// server-side interaction IDs; OpenAI-compatible providers get the last turns.
// ---------------------------------------------------------------------------

const aiConversations = new Map();
const aiCooldowns = new Map();
const AI_MAX_CONVERSATIONS = 500;
const AI_EMBED_CHUNK_CHARS = 1800;
const AI_EMBED_MAX_CHARS = 5400;

function aiConversationKey(interaction, isPrivate) {
  return [
    interaction.guildId || 'dm',
    interaction.channelId || 'dm',
    interaction.user.id,
    isPrivate ? 'private' : 'public',
  ].join(':');
}

function aiSystemPromptFor(guild) {
  const template =
    String(config.ai.systemPrompt || '').trim() ||
    'You are a helpful, friendly AI assistant. Keep replies concise and suitable for a community chat.';
  return template.replaceAll('{server}', guild?.name || 'Discord');
}

function splitAiReply(
  text,
  chunkSize = AI_EMBED_CHUNK_CHARS,
  maxChars = AI_EMBED_MAX_CHARS,
) {
  let remaining = String(text || '').trim();
  if (!remaining) return [];
  if (remaining.length > maxChars) {
    remaining = `${remaining.slice(0, maxChars - 1).trimEnd()}…`;
  }

  const chunks = [];
  while (remaining) {
    if (remaining.length <= chunkSize) {
      chunks.push(remaining);
      break;
    }
    let cut = remaining.lastIndexOf('\n', chunkSize);
    if (cut < Math.floor(chunkSize * 0.5)) {
      cut = remaining.lastIndexOf(' ', chunkSize);
    }
    if (cut < Math.floor(chunkSize * 0.5)) cut = chunkSize;
    const chunk = remaining.slice(0, cut).trimEnd();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(cut).trimStart();
  }
  return chunks;
}

function buildAiEmbeds(text, footer) {
  const chunks = splitAiReply(text);
  return chunks.map((chunk, index) => {
    const embed = { color: COLOR, description: chunk };
    if (index === 0) embed.title = '🤖 AI';
    if (index === chunks.length - 1 && footer) {
      embed.footer = { text: String(footer).slice(0, 2048) };
    }
    return embed;
  });
}

function pruneAiState() {
  const now = Date.now();
  for (const [userId, until] of aiCooldowns) {
    if (until <= now) aiCooldowns.delete(userId);
  }
  if (aiConversations.size <= AI_MAX_CONVERSATIONS) return;
  const oldest = [...aiConversations.entries()].sort(
    (a, b) => (a[1].updatedAt || 0) - (b[1].updatedAt || 0),
  );
  const removeCount = aiConversations.size - AI_MAX_CONVERSATIONS;
  for (let index = 0; index < removeCount; index++) {
    aiConversations.delete(oldest[index][0]);
  }
}

async function handleAiCommand(interaction) {
  const prompt = String(interaction.options.getString('prompt') ?? '').trim();
  const isPrivate = Boolean(interaction.options.getBoolean('private'));
  const shouldReset = Boolean(interaction.options.getBoolean('reset'));
  const publicKey = aiConversationKey(interaction, false);
  const privateKey = aiConversationKey(interaction, true);

  if (shouldReset) {
    aiConversations.delete(publicKey);
    aiConversations.delete(privateKey);
    if (!prompt) {
      return respond(
        interaction,
        '🧹 Cleared your AI conversation in this channel. Ask me something new with `/ai prompt:...`.',
      );
    }
  }

  if (!prompt) {
    return respond(
      interaction,
      'Ask me something with `/ai prompt:...` — or clear our chat with `/ai reset:true`.',
    );
  }

  if (!config.ai.apiKey) {
    return respond(
      interaction,
      'AI chat isn’t configured yet. Add a free `AI_API_KEY` in the server variables (Google Gemini, Groq, or OpenRouter) and restart the bot.',
    );
  }

  const providerInfo = resolveProvider(config.ai);
  if (providerInfo.error) return respond(interaction, providerInfo.error);

  const now = Date.now();
  const cooldownMs = Math.max(0, Number(config.ai.cooldownMs) || 0);
  const cooldownUntil = aiCooldowns.get(interaction.user.id) || 0;
  if (cooldownMs > 0 && cooldownUntil > now) {
    const seconds = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
    return respond(interaction, `⏳ Slow down — you can ask the AI again in **${seconds}s**.`);
  }
  if (cooldownMs > 0) {
    aiCooldowns.set(interaction.user.id, now + cooldownMs);
    if (aiCooldowns.size > 2000) pruneAiState();
  }

  await interaction.deferReply({ ephemeral: isPrivate });

  const key = isPrivate ? privateKey : publicKey;
  const historyTurnsRaw = Number(config.ai.historyTurns);
  const historyTurns = Number.isFinite(historyTurnsRaw)
    ? Math.min(20, Math.max(0, Math.floor(historyTurnsRaw)))
    : 6;
  const conversation = aiConversations.get(key) || {
    messages: [],
    previousInteractionId: null,
    updatedAt: now,
  };

  try {
    const result = await askAi({
      settings: {
        ...config.ai,
        provider: providerInfo.provider,
        systemPrompt: aiSystemPromptFor(interaction.guild),
      },
      prompt,
      history: conversation.messages,
      previousInteractionId: historyTurns > 0 ? conversation.previousInteractionId : null,
    });

    if (result.provider === 'gemini') {
      conversation.previousInteractionId = historyTurns > 0 ? result.interactionId : null;
      conversation.messages = [];
    } else if (historyTurns > 0) {
      conversation.messages.push(
        { role: 'user', content: prompt },
        { role: 'assistant', content: result.text },
      );
      const maxMessages = historyTurns * 2;
      if (conversation.messages.length > maxMessages) {
        conversation.messages.splice(0, conversation.messages.length - maxMessages);
      }
      conversation.previousInteractionId = null;
    } else {
      conversation.messages = [];
      conversation.previousInteractionId = null;
    }

    conversation.updatedAt = Date.now();
    aiConversations.set(key, conversation);
    pruneAiState();

    const footer = `${providerLabel(result.provider)} · ${result.model}`;
    await interaction.editReply({
      embeds: buildAiEmbeds(result.text, footer),
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    console.warn('AI chat request failed:', error?.detail || error?.message || error);
    const message =
      error instanceof AiError
        ? error.message
        : 'Something went wrong talking to the AI. Try again in a moment.';
    await interaction
      .editReply({
        embeds: [textEmbed(message)],
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// /bot: per-server avatar and nickname overrides (staff-only)
// ---------------------------------------------------------------------------

function escapeProfileText(value) {
  return String(value).replace(/([\\*_~`|>])/g, '\\$1');
}

function discordTimestamp(iso) {
  const ms = Date.parse(iso || '');
  return Number.isFinite(ms) ? `<t:${Math.floor(ms / 1000)}:R>` : null;
}

async function handleBotCommand(interaction) {
  const guild = interaction.guild;
  if (!guild) return respond(interaction, 'This command only works inside a server.');

  const isOwner = guild.ownerId === interaction.user.id;
  const canManage =
    isOwner || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild));
  if (!canManage) {
    return respond(
      interaction,
      'You need **Manage Server** to change the bot’s avatar or nickname in this server.',
    );
  }

  const me = guild.members.me;
  if (!me) {
    return respond(interaction, 'I couldn’t find my member in this server. Try again in a moment.');
  }

  const sub = interaction.options.getSubcommand();

  if (sub === 'view') {
    const profile = botProfileState.guilds[guild.id] || {};
    const lines = [
      `**Server avatar:** ${me.avatar ? 'Custom' : 'Global default'}`,
      `**Server nickname:** ${me.nickname ? `**${escapeProfileText(me.nickname)}**` : 'None (uses global name)'}`,
    ];
    const savedAvatar = discordTimestamp(profile.avatarUpdatedAt);
    const savedName = discordTimestamp(profile.nicknameUpdatedAt);
    if (me.avatar && savedAvatar) lines.push(`-# Saved ${savedAvatar}`);
    if (me.nickname && savedName) lines.push(`-# Nickname saved ${savedName}`);

    return interaction.reply({
      embeds: [
        {
          color: COLOR,
          title: '🤖 Bot Server Profile',
          description: lines.join('\n'),
          thumbnail: { url: me.displayAvatarURL({ extension: 'png', size: 256 }) },
          footer: { text: 'Only affects this server • /bot set or /bot reset' },
        },
      ],
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'set') {
    const attachment = interaction.options.getAttachment('avatar');
    const rawName = interaction.options.getString('name');
    if (!attachment && rawName === null) {
      return respond(
        interaction,
        'Provide an **avatar**, a **name**, or both. Example: `/bot set name:Community Bot`.',
      );
    }

    let nickname = null;
    if (rawName !== null) {
      const normalized = normalizeNickname(rawName);
      if (!normalized.ok) return respond(interaction, normalized.error);
      nickname = normalized.nickname;
    }

    if (attachment && Number(attachment.size) > MAX_BOT_AVATAR_BYTES) {
      return respond(
        interaction,
        'That image is too large — avatars must be **10 MB** or smaller.',
      );
    }

    await interaction.deferReply({ ephemeral: true });

    let avatarBuffer = null;
    let avatarExt = null;
    if (attachment) {
      try {
        const response = await fetch(attachment.url);
        if (!response.ok) throw new Error(`download failed (${response.status})`);
        const arrayBuffer = await response.arrayBuffer();
        avatarBuffer = Buffer.from(arrayBuffer);
      } catch (error) {
        return interaction.editReply({
          embeds: [textEmbed(`❌ Couldn’t download that image: ${error.message}`)],
          allowedMentions: { parse: [] },
        });
      }
      if (avatarBuffer.length === 0 || avatarBuffer.length > MAX_BOT_AVATAR_BYTES) {
        return interaction.editReply({
          embeds: [
            textEmbed('❌ That image is too large or empty — avatars must be **10 MB** or smaller.'),
          ],
          allowedMentions: { parse: [] },
        });
      }
      avatarExt = detectAvatarExtension(avatarBuffer);
      if (!avatarExt) {
        return interaction.editReply({
          embeds: [
            textEmbed('❌ Unsupported image format — upload a **PNG, JPG, or WEBP** image.'),
          ],
          allowedMentions: { parse: [] },
        });
      }
    }

    const profile = botProfileFor(guild.id);
    const lines = [];
    const reason = `Server profile updated by ${interaction.user.tag}`;

    if (avatarBuffer) {
      let applied = false;
      try {
        await guild.members.editMe({ avatar: avatarBuffer, reason });
        applied = true;
      } catch (error) {
        console.warn('Could not set server avatar:', error.message);
        lines.push(`❌ Could not set the server avatar: ${error.message}`);
      }
      if (applied) {
        try {
          fs.mkdirSync(SERVER_AVATAR_DIR, { recursive: true });
          const filename = `${String(guild.id).replace(/[^0-9]/g, '') || 'guild'}.${avatarExt}`;
          const previous = profile.avatarFile ? path.basename(String(profile.avatarFile)) : null;
          if (previous && previous !== filename) {
            fs.rmSync(path.join(SERVER_AVATAR_DIR, previous), { force: true });
          }
          fs.writeFileSync(path.join(SERVER_AVATAR_DIR, filename), avatarBuffer);
          profile.avatarFile = filename;
          profile.avatarUpdatedAt = new Date().toISOString();
          profile.avatarUpdatedBy = interaction.user.id;
          lines.push('✅ Server avatar updated.');
        } catch (error) {
          console.warn('Could not save server avatar for restart:', error.message);
          lines.push('⚠️ Avatar changed in Discord, but saving it for restarts failed.');
        }
      }
    }

    if (nickname !== null) {
      try {
        await guild.members.editMe({ nick: nickname, reason });
        profile.nickname = nickname;
        profile.nicknameUpdatedAt = new Date().toISOString();
        profile.nicknameUpdatedBy = interaction.user.id;
        lines.push(`✅ Server nickname set to **${escapeProfileText(nickname)}**.`);
      } catch (error) {
        console.warn('Could not set server nickname:', error.message);
        lines.push(`❌ Could not set the server nickname: ${error.message}`);
      }
    }

    saveBotProfiles();

    return interaction.editReply({
      embeds: [
        textEmbed(lines.join('\n') || 'Nothing changed.', {
          title: '🤖 Bot Server Profile',
          footer: { text: 'Only affects this server' },
        }),
      ],
      allowedMentions: { parse: [] },
    });
  }

  if (sub === 'reset') {
    const what = interaction.options.getString('what', true);
    await interaction.deferReply({ ephemeral: true });

    const profile = botProfileState.guilds[guild.id]
      ? { ...botProfileState.guilds[guild.id] }
      : {};
    const lines = [];
    const reason = `Server profile reset by ${interaction.user.tag}`;

    if (what === 'avatar' || what === 'all') {
      let cleared = !me.avatar;
      if (me.avatar) {
        try {
          await guild.members.editMe({ avatar: null, reason });
          cleared = true;
          lines.push('✅ Server avatar reset to the global avatar.');
        } catch (error) {
          console.warn('Could not reset server avatar:', error.message);
          lines.push(`❌ Could not reset the server avatar: ${error.message}`);
        }
      } else {
        lines.push('ℹ️ Already using the global avatar.');
      }
      if (cleared) {
        const oldFile = profile.avatarFile;
        delete profile.avatarFile;
        delete profile.avatarUpdatedAt;
        delete profile.avatarUpdatedBy;
        const filePath = savedAvatarPath(oldFile);
        if (filePath) {
          try {
            fs.rmSync(filePath, { force: true });
          } catch (error) {
            console.warn('Could not delete saved server avatar:', error.message);
          }
        }
      }
    }

    if (what === 'name' || what === 'all') {
      let cleared = !me.nickname;
      if (me.nickname) {
        try {
          await guild.members.editMe({ nick: null, reason });
          cleared = true;
          lines.push('✅ Server nickname cleared.');
        } catch (error) {
          console.warn('Could not clear server nickname:', error.message);
          lines.push(`❌ Could not clear the server nickname: ${error.message}`);
        }
      } else {
        lines.push('ℹ️ No server nickname is set.');
      }
      if (cleared) {
        delete profile.nickname;
        delete profile.nicknameUpdatedAt;
        delete profile.nicknameUpdatedBy;
      }
    }

    if (Object.keys(profile).length) botProfileState.guilds[guild.id] = profile;
    else delete botProfileState.guilds[guild.id];
    saveBotProfiles();

    return interaction.editReply({
      embeds: [
        textEmbed(lines.join('\n') || 'Nothing to reset.', {
          title: '🤖 Bot Server Profile',
          footer: { text: 'Only affects this server' },
        }),
      ],
      allowedMentions: { parse: [] },
    });
  }
}

async function applyBotProfiles(readyClient) {
  for (const guild of readyClient.guilds.cache.values()) {
    const profile = botProfileState.guilds[guild.id];
    if (!profile) continue;
    const me = guild.members.me;
    if (!me) continue;

    if (profile.avatarFile && !me.avatar) {
      const filePath = savedAvatarPath(profile.avatarFile);
      try {
        const buffer = fs.readFileSync(filePath);
        if (detectAvatarExtension(buffer)) {
          await guild.members.editMe({
            avatar: buffer,
            reason: 'Restore saved server avatar',
          });
        } else {
          console.warn(`Saved server avatar for ${guild.name} is not PNG, JPG or WEBP — skipping.`);
        }
      } catch (error) {
        console.warn(`Could not restore server avatar for ${guild.name}:`, error.message);
      }
    }

    if (profile.nickname && me.nickname !== profile.nickname) {
      try {
        await guild.members.editMe({
          nick: profile.nickname,
          reason: 'Restore saved server nickname',
        });
      } catch (error) {
        console.warn(`Could not restore server nickname for ${guild.name}:`, error.message);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Client setup and handlers
// ---------------------------------------------------------------------------

const WEB_INVITE_PERMISSIONS = '1409403920';

function buildPublicStatus() {
  const current = client;
  const online = Boolean(current?.isReady?.());
  const user = current?.user || null;
  const guilds = current?.guilds?.cache;
  const guildCount = guilds ? guilds.size : 0;
  const memberCount = guilds
    ? guilds.reduce((total, guild) => total + (Number(guild.memberCount) || 0), 0)
    : 0;

  const appId = (user && user.id) || config.clientId || '1583443029245825064';
  const botInviteUrl = appId
    ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(appId)}&permissions=${WEB_INVITE_PERMISSIONS}&integration_type=0&scope=${encodeURIComponent('bot applications.commands')}`
    : '';

  let name = 'Potatoes INC.';
  let username = '';
  let tag = '';
  let avatar = '';
  if (user) {
    name = user.displayName || user.username || name;
    username = user.username || '';
    tag = user.tag || username;
    avatar =
      typeof user.displayAvatarURL === 'function'
        ? user.displayAvatarURL({ extension: 'png', size: 256 })
        : '';
  }

  const ping = Number(current?.ws?.ping);
  const pingMs = online && Number.isFinite(ping) && ping >= 0 ? ping : 0;

  return {
    online,
    version: BOT_VERSION,
    uptimeSeconds: online ? Math.floor((Number(current.uptime) || 0) / 1000) : 0,
    pingMs,
    guildCount,
    memberCount,
    commandCount: commands.length,
    bot: { id: appId, name, username, tag: tag || username, avatar },
    nodeVersion: process.version,
    discordJsVersion,
    inviteUrl: config.web.inviteUrl || '',
    botInviteUrl,
    updatedAt: new Date().toISOString(),
  };
}

function createClient({ members = false, content = false } = {}) {
  const intents = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages];
  if (members) intents.push(GatewayIntentBits.GuildMembers);
  if (content) intents.push(GatewayIntentBits.MessageContent);
  return new Client({ intents });
}

function warnMembersIntent() {
  console.warn(
    'Server Members intent is not enabled in the Developer Portal — welcome messages are off.',
  );
}

const PRESENCE_STATUSES = new Set(['online', 'idle', 'dnd', 'invisible']);
const PRESENCE_ACTIVITY_TYPES = {
  playing: ActivityType.Playing,
  watching: ActivityType.Watching,
  listening: ActivityType.Listening,
  competing: ActivityType.Competing,
  custom: ActivityType.Custom,
};

function buildPresence() {
  const rawStatus = String(config.presence.status || '').trim().toLowerCase();
  const status = PRESENCE_STATUSES.has(rawStatus) ? rawStatus : 'online';

  const rawType = String(config.presence.activityType || '').trim().toLowerCase();
  const type = PRESENCE_ACTIVITY_TYPES[rawType] ?? ActivityType.Watching;

  const text = String(config.presence.activityText || '').trim().slice(0, 128) || 'over the server';
  const activity = { type, name: text };
  if (type === ActivityType.Custom) activity.state = text;

  return { status, activities: [activity] };
}

function warnContentIntent() {
  console.warn(
    'Message Content intent is not enabled in the Developer Portal — auto-replies are off.',
  );
}

function registerClientHandlers(candidate) {
  candidate.once(Events.ClientReady, async (readyClient) => {
    console.log(`Logged in as ${readyClient.user.tag} (${readyClient.user.id})`);

    Promise.resolve(readyClient.user.setPresence(buildPresence())).catch((error) =>
      console.warn('Could not set presence:', error.message),
    );

    await applyServerUpgrades(readyClient);
    await applyBotProfiles(readyClient);

    for (const guild of readyClient.guilds.cache.values()) {
      try {
        backfillLevelRoles(guild);
      } catch (error) {
        console.warn(`Level role backfill failed for ${guild.name}:`, error.message);
      }
    }

    await rivalsNight
      .ensureGuildChannels(readyClient)
      .catch((error) => console.warn('Rivals Night channel setup failed:', error.message));

    try {
      await registerCommands(readyClient);
    } catch (error) {
      console.error('Failed to register slash commands:', error);
    }

    startBirthdayScheduler(readyClient);
    startDropScheduler(readyClient);
    rivalsNight.startScheduler(readyClient);

    await ensureEmojiPacks(readyClient, config).catch((error) =>
      console.warn('Emoji pack import failed:', error.message),
    );

    await pruneTickets(readyClient).catch((error) =>
      console.warn('Could not prune stale tickets:', error.message),
    );
  });

  candidate.on(Events.Error, (error) => console.error('Client error:', error));
  candidate.on(Events.Warn, (warning) => console.warn('Client warning:', warning));

  candidate.on(Events.GuildMemberAdd, (member) => {
    handleMemberJoin(member).catch((error) => console.error('Welcome handler failed:', error));
  });

  candidate.on(Events.MessageCreate, (message) => {
    handleAfk(message).catch((error) => console.error('AFK handler failed:', error));
    handleAutoReply(message).catch((error) => console.error('Auto-reply failed:', error));
    handlePrefixCommand(message).catch((error) => console.error('Prefix command failed:', error));
    handleLevelMessage(message).catch((error) => console.error('Level handler failed:', error));
  });

  candidate.on(Events.ChannelDelete, (channel) => {
    if (channel.id && ticketState.open[channel.id]) {
      delete ticketState.open[channel.id];
      saveTicketState();
    }
    rivalsNight.handleChannelDelete(channel);
  });

  candidate.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isButton()) {
        if (interaction.customId.startsWith('rivals_rsvp:')) {
          await rivalsNight.handleButton(interaction);
          return;
        }
        if (interaction.customId.startsWith('drop_claim:')) {
          await handleDropClaimButton(interaction);
          return;
        }
        switch (interaction.customId) {
          case 'ticket_create':
            await handleTicketCreate(interaction);
            break;
          case 'ticket_claim':
            await handleTicketClaim(interaction);
            break;
          case 'ticket_close':
            await handleTicketClose(interaction);
            break;
          case 'ticket_close_confirm':
            await handleTicketCloseConfirm(interaction);
            break;
          case 'ticket_close_cancel':
            await handleTicketCloseCancel(interaction);
            break;
          default:
            break;
        }
        return;
      }

      if (!interaction.isChatInputCommand()) return;

      switch (interaction.commandName) {
        case 'ping': {
          const sent = await interaction.reply({
            embeds: [textEmbed('Pinging...')],
            fetchReply: true,
          });
          const roundtrip = sent.createdTimestamp - interaction.createdTimestamp;
          await interaction.editReply({
            embeds: [
              textEmbed(
                `🏓 **Pong!**\n**Roundtrip:** ${roundtrip}ms\n**WebSocket:** ${Math.round(
                  candidate.ws.ping,
                )}ms`,
              ),
            ],
          });
          break;
        }

        case 'help': {
          await interaction.reply({
            embeds: [
              {
                color: COLOR,
                title: '📖 Commands',
                fields: [
                  {
                    name: 'General',
                    value: [
                      '`/ping` — check the bot latency',
                      '`/serverinfo` — server details',
                      '`/whois [user]` — user info card',
                      '`/bot view|set|reset` — change the bot’s avatar or nickname in this server *(Manage Server)*',
                      '`/version` — bot version and uptime',
                    ].join('\n'),
                  },
                  {
                    name: 'Roles',
                    value: [
                      '`/addrole user role` — give a role *(Manage Roles)*',
                      '`/removerole user role` — remove a role *(Manage Roles)*',
                      '`/promote user [reason]` — move a staff member up one rank *(Owner/Admin)*',
                      '`/demote user [reason]` — move a staff member down one rank *(Owner/Admin)*',
                    ].join('\n'),
                  },
                  {
                    name: 'Tickets',
                    value: [
                      '`/ticketpanel` — post the Create Ticket panel *(Manage Channels)*',
                      'Inside a ticket: **Claim ticket** / **Close ticket** buttons',
                    ].join('\n'),
                  },
                  {
                    name: 'Moderation',
                    value: [
                      '`/moderate` — warn, warnings, clearwarns, timeout, untimeout, kick, ban, unban, purge, slowmode, lock, unlock',
                      'Prefix: `p!`, `P!`, `p`, `P` — e.g. `p!warn @user reason`',
                    ].join('\n'),
                  },
                  {
                    name: 'Levels',
                    value: [
                      '`/xp [user]` — level, XP, and rank',
                      '`/levels` — top 10 XP leaderboard',
                      '`/levelroles setup|list|add|remove` — configure reward roles *(Manage Roles)*',
                      '`/levelchannel set|off` — set where level-ups are announced *(Manage Channels)*',
                      'Chat to earn XP; the highest earned level reward is kept automatically',
                    ].join('\n'),
                  },
                  {
                    name: 'Polls & Birthdays',
                    value: [
                      '`/poll question options` — native poll (separate options with `|`)',
                      '`/b-day set month day` — save your birthday',
                      '`/b-day list` — upcoming birthdays',
                      '`/b-day channel #channel` — announcement channel *(Manage Channels)*',
                    ].join('\n'),
                  },
                  {
                    name: 'Quotes',
                    value: [
                      '`/makequote text [user]` — turn a line into a quote card image',
                      '`/quote [id] [user]` — show a saved quote image',
                    ].join('\n'),
                  },
                  {
                    name: 'AI Chat',
                    value: [
                      '`/ai prompt:...` — chat with the AI assistant',
                      '`/ai prompt:... private:true` — answer only you can see',
                      '`/ai reset:true` — clear your conversation in this channel',
                    ].join('\n'),
                  },
                  {
                    name: 'Drops',
                    value: [
                      '`/drop role duration [winners] [color] [hoist]` — temporary role with a Claim button; auto-deletes when time is up *(Manage Roles)*',
                      '`/drops list` — active drops and time left',
                      '`/drops cancel id` — end a drop now and delete its role',
                      '`/drops extend id duration` — add time to an active drop',
                    ].join('\n'),
                  },
                  {
                    name: 'Rivals Night',
                    value: [
                      '`/rivals night time:8pm [mode] [note] [remind]` — Roblox Rivals event with ✅/❓/❌ RSVP buttons, reminder, and LIVE announcement *(Manage Events)*',
                      '`/rivals list` — upcoming and live Rivals Nights',
                      '`/rivals cancel [id]` — cancel an upcoming night *(Manage Events)*',
                      '`/rivals end [id]` — end a live night now *(Manage Events)*',
                      'Times: `8pm`, `8:30pm`, `20:00`, `tomorrow 8pm`, `in 2m` (quick test)',
                    ].join('\n'),
                  },
                ],
                footer: { text: `Starter Bot v${BOT_VERSION}` },
              },
            ],
          });
          break;
        }

        case 'serverinfo': {
          await interaction.deferReply();
          const guild = interaction.guild;
          const owner = await guild.fetchOwner().catch(() => null);
          const embed = {
            color: COLOR,
            title: `📊 ${guild.name}`,
            fields: [
              { name: 'Members', value: String(guild.memberCount), inline: true },
              { name: 'Owner', value: owner ? `<@${owner.id}>` : 'Unknown', inline: true },
              { name: 'Roles', value: String(guild.roles.cache.size), inline: true },
              {
                name: 'Created',
                value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:F>`,
                inline: false,
              },
              {
                name: 'Boosts',
                value: String(guild.premiumSubscriptionCount ?? 0),
                inline: true,
              },
            ],
            footer: { text: `Server ID: ${guild.id}` },
          };
          const icon = guild.iconURL({ size: 128 });
          if (icon) embed.thumbnail = { url: icon };
          await interaction.editReply({ embeds: [embed] });
          break;
        }

        case 'whois':
          await handleWhoisCommand(interaction);
          break;

        case 'addrole':
          await handleRoleCommand(interaction, 'add');
          break;

        case 'removerole':
          await handleRoleCommand(interaction, 'remove');
          break;

        case 'promote':
          await handleStaffRankCommand(interaction, 'promote');
          break;

        case 'demote':
          await handleStaffRankCommand(interaction, 'demote');
          break;

        case 'ticketpanel':
          await handleTicketPanel(interaction);
          break;

        case 'moderate':
          await handleModerateCommand(interaction);
          break;

        case 'xp':
          await handleXpCommand(interaction);
          break;

        case 'poll':
          await handlePollCommand(interaction);
          break;

        case 'b-day':
          await handleBirthdayCommand(interaction);
          break;

        case 'levels':
          await handleLevelsCommand(interaction);
          break;

        case 'levelroles':
          await handleLevelRolesCommand(interaction);
          break;

        case 'levelchannel':
          await handleLevelChannelCommand(interaction);
          break;

        case 'bot':
          await handleBotCommand(interaction);
          break;

        case 'makequote':
          await handleMakeQuoteCommand(interaction);
          break;

        case 'quote':
          await handleQuoteCommand(interaction);
          break;

        case 'drop':
          await handleDropCommand(interaction);
          break;

        case 'drops':
          await handleDropsCommand(interaction);
          break;

        case 'rivals':
          await rivalsNight.handleCommand(interaction);
          break;

        case 'ai':
          await handleAiCommand(interaction);
          break;

        case 'version': {
          const uptime = candidate.uptime ?? 0;
          await interaction.reply({
            embeds: [
              {
                color: COLOR,
                title: '🤖 Starter Bot Version',
                fields: [
                  { name: 'Version', value: `v${BOT_VERSION}`, inline: true },
                  { name: 'discord.js', value: discordJsVersion, inline: true },
                  { name: 'Node', value: process.version, inline: true },
                  { name: 'Uptime', value: formatDuration(uptime), inline: true },
                  {
                    name: 'Servers',
                    value: String(candidate.guilds.cache.size),
                    inline: true,
                  },
                ],
                timestamp: new Date().toISOString(),
              },
            ],
          });
          break;
        }

        default:
          await respond(interaction, 'Unknown command.');
      }
    } catch (error) {
      console.error('Interaction handler failed:', error);
      const fallback = {
        embeds: [textEmbed('Something went wrong running that command.')],
        ephemeral: true,
      };
      if (interaction.isRepliable()) {
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp(fallback).catch(() => {});
        } else {
          await interaction.reply(fallback).catch(() => {});
        }
      }
    }
  });
}

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  if (webServer) {
    const server = webServer;
    webServer = null;
    await new Promise((resolve) => {
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    });
  }
  if (client) await Promise.resolve(client.destroy()).catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

async function start() {
  if (!config.token) {
    throw new Error('DISCORD_TOKEN is missing. Add it to .env or Wispbyte Startup variables.');
  }

  loadTicketState();
  loadSetupState();
  loadBotProfiles();
  loadModerationState();
  loadLevels();
  loadQuotes();
  loadBirthdays();
  loadDrops();
  rivalsNight.load();

  if (config.web.enabled) {
    webServer = await startWebServer({
      getStatus: buildPublicStatus,
      port: config.web.port,
      host: config.web.host,
    });
  }

  const plans = [
    { members: true, content: true },
    { members: false, content: true },
    { members: false, content: false },
  ];

  for (let index = 0; index < plans.length; index++) {
    const plan = plans[index];
    const candidate = createClient(plan);
    client = candidate;
    registerClientHandlers(candidate);

    try {
      await candidate.login(config.token);

      if (!plan.members) warnMembersIntent();
      if (!plan.content) warnContentIntent();
      return;
    } catch (error) {
      if (!/disallowed intents/i.test(String(error?.message || ''))) throw error;

      console.warn(
        `Discord rejected privileged intents (attempt ${index + 1}/${plans.length}) — retrying with fewer.`,
      );
      await Promise.resolve(candidate.destroy()).catch(() => {});
    }
  }

  throw new Error(
    'Discord rejected every intent combination. Check the Developer Portal → Bot → Privileged Gateway Intents.',
  );
}

start().catch((error) => {
  console.error('Failed to start the bot:', error);
  process.exit(1);
});
