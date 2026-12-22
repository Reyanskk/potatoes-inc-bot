'use strict';

// Rivals Night: Roblox Rivals events with RSVP buttons, reminders and a live
// announcement. Posts in a dedicated text channel (created once if missing and
// remembered by ID so it can be moved anywhere). Never creates or deletes voice
// channels — an existing voice channel can only be mentioned if its ID is set
// via RIVALS_NIGHT_VOICE_ID.

const fs = require('fs');
const path = require('path');
const {
  ChannelType,
  PermissionFlagsBits,
  ComponentType,
  ButtonStyle,
} = require('discord.js');

const RIVALS_GAME_URL = 'https://www.roblox.com/games/17625359962/RIVALS';
const RIVALS_NIGHT_CHANNEL_NAME = '🎮・rivals-night';
const RIVALS_NIGHT_CHANNEL_TOPIC = 'Rivals Night — RSVP to upcoming Roblox Rivals nights!';
const RSVP_PREFIX = 'rivals_rsvp:';
const RSVP_CHOICES = ['yes', 'maybe', 'no'];
const RSVP_LABELS = { yes: 'Going', maybe: 'Maybe', no: 'Can’t make it' };
const MAX_UPCOMING = 5;
const MIN_LEAD_MS = 10_000;
const MAX_AHEAD_MS = 30 * 86_400_000;
const REMINDER_DEFAULT_MINUTES = 30;
const REMINDER_MAX_MINUTES = 1440;
const CHECK_INTERVAL_MS = 15_000;
const START_GRACE_MS = 30 * 60_000;
const LIVE_MAX_MS = 4 * 60 * 60_000;
const PRUNE_AFTER_MS = 14 * 86_400_000;
const MAX_RSVP_FIELD = 15;

const DAY_MS = 86_400_000;
const TIME_UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };

function resolveTimezone(timeZone) {
  const candidate = String(timeZone || '').trim() || 'Asia/Kolkata';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return 'Asia/Kolkata';
  }
}

function zonedDateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function timeZoneOffsetMs(date, timeZone) {
  const parts = zonedDateParts(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const base = Math.floor(date.getTime() / 1000) * 1000;
  return asUtc - base;
}

function zonedTimeToUtc({ year, month, day, hour, minute = 0, second = 0 }, timeZone) {
  const naive = Date.UTC(year, month - 1, day, hour, minute, second);
  let guess = naive;
  for (let i = 0; i < 4; i += 1) {
    const offset = timeZoneOffsetMs(new Date(guess), timeZone);
    const next = naive - offset;
    if (next === guess) break;
    guess = next;
  }
  return guess;
}

function addCalendarDays({ year, month, day }, days) {
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function parseRelativeMs(input) {
  const compact = input.trim().toLowerCase().replace(/\s+/g, '');
  const match = /^(?:in)?((?:\d+[smhd])+)$/.exec(compact);
  if (!match) return null;
  let total = 0;
  for (const token of match[1].matchAll(/(\d+)([smhd])/g)) {
    total += Number.parseInt(token[1], 10) * TIME_UNIT_MS[token[2]];
  }
  return total;
}

// Accepts clock times ("8pm", "8:30 pm", "20:00", "today 8pm", "tomorrow 8pm")
// and relative durations ("in 2m", "in 90s", "1h30m") in the configured zone.
// Returns { ok: true, startsAt } (epoch ms) or { ok: false, error }.
function parseRivalsTime(input, { now = Date.now(), timeZone = 'Asia/Kolkata' } = {}) {
  const tz = resolveTimezone(timeZone);
  const raw = String(input || '').trim();
  const usage =
    'Try `8pm`, `8:30pm`, `20:00`, `tomorrow 8pm`, or `in 2m` (quick test).';
  if (!raw) {
    return { ok: false, error: `Tell me when Rivals Night should start. ${usage}` };
  }

  const relativeMs = parseRelativeMs(raw);
  if (relativeMs !== null) {
    if (relativeMs < MIN_LEAD_MS) {
      return {
        ok: false,
        error: 'Choose a time at least 10 seconds from now (e.g. `in 30s` or `in 2m`).',
      };
    }
    if (relativeMs > MAX_AHEAD_MS) {
      return { ok: false, error: 'Rivals Night can be scheduled at most **30 days** ahead.' };
    }
    return { ok: true, startsAt: now + relativeMs, timeZone: tz, relativeMs };
  }

  const normalized = raw.toLowerCase().replace(/\s+/g, ' ');
  const match = /^(?:(today|tonight|tomorrow|tmr) )?(\d{1,2})(?::(\d{2}))? ?(am|pm)?$/.exec(
    normalized,
  );
  if (!match) return { ok: false, error: `I couldn’t understand that time. ${usage}` };

  const prefix = match[1] || '';
  const minute = match[3] !== undefined ? Number.parseInt(match[3], 10) : 0;
  const meridiem = match[4] || '';
  let hour = Number.parseInt(match[2], 10);

  if (minute > 59) {
    return { ok: false, error: `Minutes must be between 00 and 59. ${usage}` };
  }
  if (meridiem) {
    if (hour < 1 || hour > 12) {
      return { ok: false, error: `When using am/pm, the hour must be 1–12 (e.g. \`8pm\`).` };
    }
    if (meridiem === 'am') hour = hour === 12 ? 0 : hour;
    else hour = hour === 12 ? 12 : hour + 12;
  } else {
    if (match[3] === undefined) {
      return {
        ok: false,
        error: `Add am/pm or write a 24-hour time like \`20:00\`. ${usage}`,
      };
    }
    if (hour > 23) {
      return { ok: false, error: `Hours must be between 0 and 23 for 24-hour time. ${usage}` };
    }
  }

  const nowParts = zonedDateParts(new Date(now), tz);
  let day = { year: nowParts.year, month: nowParts.month, day: nowParts.day };
  const isTomorrow = prefix === 'tomorrow' || prefix === 'tmr';
  const isToday = prefix === 'today' || prefix === 'tonight';
  if (isTomorrow) day = addCalendarDays(day, 1);

  let startsAt = zonedTimeToUtc({ ...day, hour, minute, second: 0 }, tz);
  if (startsAt <= now) {
    if (isToday) {
      return {
        ok: false,
        error: `That time has already passed today. Try \`tomorrow ${raw.replace(/^(today|tonight) /i, '')}\` or a later time.`,
      };
    }
    if (isTomorrow) {
      return { ok: false, error: 'That time is in the past — pick a later time.' };
    }
    day = addCalendarDays(day, 1);
    startsAt = zonedTimeToUtc({ ...day, hour, minute, second: 0 }, tz);
  }

  if (startsAt <= now) {
    return { ok: false, error: `That time is in the past. ${usage}` };
  }
  if (startsAt - now > MAX_AHEAD_MS) {
    return { ok: false, error: 'Rivals Night can be scheduled at most **30 days** ahead.' };
  }
  return { ok: true, startsAt, timeZone: tz };
}

function channelKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function normaliseRsvps(raw) {
  const rsvps = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [userId, choice] of Object.entries(raw)) {
      if (typeof userId === 'string' && userId && RSVP_CHOICES.includes(choice)) {
        rsvps[userId] = choice;
      }
    }
  }
  return rsvps;
}

function rsvpLists(event) {
  const lists = { yes: [], maybe: [], no: [] };
  for (const [userId, choice] of Object.entries(event.rsvps || {})) {
    if (lists[choice]) lists[choice].push(userId);
  }
  return lists;
}

function formatRsvpList(ids) {
  if (!ids.length) return '—';
  const shown = ids.slice(0, MAX_RSVP_FIELD).map((id) => `<@${id}>`);
  if (ids.length > MAX_RSVP_FIELD) shown.push(`+${ids.length - MAX_RSVP_FIELD} more`);
  return shown.join('\n');
}

function eventStatusColor(baseColor, status) {
  if (status === 'live') return 0xe74c3c;
  if (status === 'cancelled') return 0xed4245;
  if (status === 'ended' || status === 'missed') return 0x95a5a6;
  return baseColor;
}

function buildEventEmbed(event, baseColor = 0x5865f2) {
  const lists = rsvpLists(event);
  const unix = Math.floor(event.startsAt / 1000);
  const live = event.status === 'live';
  const ended = event.status === 'ended';
  const cancelled = event.status === 'cancelled';
  const missed = event.status === 'missed';

  let title = `🎮 Rivals Night #${event.id}`;
  if (live) title = `🔴 Rivals Night #${event.id} — LIVE NOW!`;
  else if (cancelled) title = `🚫 Rivals Night #${event.id} — cancelled`;
  else if (missed) title = `⌛ Rivals Night #${event.id} — missed`;
  else if (ended) title = `🏁 Rivals Night #${event.id} — ended`;

  const lines = [];
  if (live) lines.push('**Rivals Night is live — hop into Rivals!**');
  else if (cancelled) {
    lines.push(
      event.endedBy
        ? `Cancelled by <@${event.endedBy}>.`
        : 'This Rivals Night was cancelled.',
    );
  } else if (missed) {
    lines.push('The bot was offline when this night was supposed to start.');
  } else if (ended) {
    lines.push('This Rivals Night has ended. Thanks for playing!');
  }
  lines.push(`**When:** <t:${unix}:F> (<t:${unix}:R>)`);
  lines.push(`**Mode:** ${event.mode || 'Ranked'}`);
  if (event.note) lines.push(`**Note:** ${event.note}`);
  lines.push(`**Host:** ${event.hostId ? `<@${event.hostId}>` : 'Unknown'}`);

  const footerText = live
    ? 'Live now'
    : ended
      ? 'Ended'
      : cancelled
        ? 'Cancelled'
        : missed
          ? 'Missed'
          : 'RSVP with the buttons below';

  return {
    color: eventStatusColor(baseColor, event.status),
    title,
    description: lines.join('\n'),
    fields: [
      {
        name: `✅ Going (${lists.yes.length})`,
        value: formatRsvpList(lists.yes),
        inline: true,
      },
      {
        name: `❓ Maybe (${lists.maybe.length})`,
        value: formatRsvpList(lists.maybe),
        inline: true,
      },
      {
        name: `❌ Can’t make it (${lists.no.length})`,
        value: formatRsvpList(lists.no),
        inline: true,
      },
    ],
    footer: { text: `Rivals Night #${event.id} • ${footerText}` },
    timestamp: new Date(event.createdAt).toISOString(),
  };
}

function buildRsvpComponents(event) {
  const disabled = !['scheduled', 'live'].includes(event.status);
  const button = (choice, style, label, emojiName) => ({
    type: ComponentType.Button,
    style,
    custom_id: `${RSVP_PREFIX}${event.id}:${choice}`,
    label,
    emoji: { name: emojiName },
    disabled,
  });
  return [
    {
      type: ComponentType.ActionRow,
      components: [
        button('yes', ButtonStyle.Success, "I'm in", '✅'),
        button('maybe', ButtonStyle.Secondary, 'Maybe', '❓'),
        button('no', ButtonStyle.Danger, "Can't make it", '❌'),
      ],
    },
  ];
}

function buildReminderEmbed(event) {
  const lists = rsvpLists(event);
  const unix = Math.floor(event.startsAt / 1000);
  const lines = [`Starts <t:${unix}:R> — <t:${unix}:F>.`];
  lines.push(`**Mode:** ${event.mode || 'Ranked'}`);
  if (event.note) lines.push(`**Note:** ${event.note}`);
  lines.push(`**${lists.yes.length}** going • **${lists.maybe.length}** maybe`);
  return {
    color: 0xf1c40f,
    title: `⏰ Rivals Night #${event.id} starts soon!`,
    description: lines.join('\n'),
    footer: { text: "Click ✅ I'm in on the event message to join the ping list" },
    timestamp: new Date().toISOString(),
  };
}

function buildLiveAnnouncementEmbed(event, { voiceChannelId = null } = {}) {
  const lists = rsvpLists(event);
  const lines = [`**Rivals Night #${event.id}** is starting now!`];
  if (voiceChannelId) lines.push(`🔊 **Voice:** <#${voiceChannelId}>`);
  lines.push(`**Mode:** ${event.mode || 'Ranked'}`);
  if (event.note) lines.push(`**Note:** ${event.note}`);
  lines.push(`**${lists.yes.length}** going • **${lists.maybe.length}** maybe`);
  return {
    color: 0xe74c3c,
    title: '🔴 RIVALS NIGHT IS LIVE!',
    description: lines.join('\n'),
    footer: { text: `Rivals Night #${event.id} • Play Rivals on Roblox` },
    timestamp: new Date().toISOString(),
  };
}

function buildLiveComponents() {
  return [
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Link,
          label: 'Play Rivals on Roblox',
          url: RIVALS_GAME_URL,
        },
      ],
    },
  ];
}

function isGuildTextChannel(channel) {
  return (
    Boolean(channel) &&
    (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement)
  );
}

function cachedChannels(guild) {
  const cache = guild?.channels?.cache;
  if (!cache) return [];
  if (typeof cache.values === 'function') return [...cache.values()];
  return [];
}

class RivalsNight {
  constructor(config) {
    const settings = config.rivals || {};
    this.color = config.embedColor ?? 0x5865f2;
    this.timeZone = resolveTimezone(settings.timezone);
    this.channelIdEnv = String(settings.channelId || '').trim();
    this.voiceChannelIdEnv = String(settings.voiceChannelId || '').trim();
    this.pingRoleId = String(settings.pingRoleId || '').trim();
    const reminder = Number(settings.reminderMinutes);
    this.defaultReminderMinutes = Number.isFinite(reminder)
      ? Math.min(REMINDER_MAX_MINUTES, Math.max(0, Math.round(reminder)))
      : REMINDER_DEFAULT_MINUTES;
    this.guildIdFilter = String(config.guildId || '').trim();
    this.stateFile = path.join(config.dataDir || path.join(__dirname, 'data'), 'rivals-night.json');
    this.state = { counter: 0, guilds: {}, events: [] };
    this.client = null;
    this.timer = null;
    this.tickInProgress = false;
    this.locks = new Map();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      if (!raw || typeof raw !== 'object') return;
      this.state = { counter: 0, guilds: {}, events: [] };
      this.state.counter =
        Number.isInteger(raw.counter) && raw.counter >= 0 ? raw.counter : 0;
      if (raw.guilds && typeof raw.guilds === 'object' && !Array.isArray(raw.guilds)) {
        for (const [guildId, settings] of Object.entries(raw.guilds)) {
          if (!guildId || !settings || typeof settings !== 'object') continue;
          this.state.guilds[guildId] = {
            channelId:
              typeof settings.channelId === 'string' && settings.channelId
                ? settings.channelId
                : '',
          };
        }
      }
      for (const saved of Array.isArray(raw.events) ? raw.events : []) {
        if (!saved || !Number.isInteger(saved.id) || saved.id < 1) continue;
        if (typeof saved.guildId !== 'string' || !saved.guildId) continue;
        if (!Number.isFinite(saved.startsAt)) continue;
        const status = ['scheduled', 'live', 'ended', 'cancelled', 'missed'].includes(
          saved.status,
        )
          ? saved.status
          : 'scheduled';
        const reminderRaw = Number(saved.reminderMinutes);
        this.state.events.push({
          id: saved.id,
          guildId: saved.guildId,
          channelId: typeof saved.channelId === 'string' ? saved.channelId : null,
          messageId: typeof saved.messageId === 'string' ? saved.messageId : null,
          hostId: typeof saved.hostId === 'string' ? saved.hostId : null,
          mode: String(saved.mode || 'Ranked').slice(0, 60),
          note: String(saved.note || '').slice(0, 200),
          startsAt: saved.startsAt,
          createdAt: Number.isFinite(saved.createdAt) ? saved.createdAt : Date.now(),
          status,
          rsvps: normaliseRsvps(saved.rsvps),
          reminderMinutes: Number.isFinite(reminderRaw)
            ? Math.min(REMINDER_MAX_MINUTES, Math.max(0, Math.round(reminderRaw)))
            : REMINDER_DEFAULT_MINUTES,
          reminderSent: Boolean(saved.reminderSent),
          startedAt: Number.isFinite(saved.startedAt) ? saved.startedAt : null,
          endedAt: Number.isFinite(saved.endedAt) ? saved.endedAt : null,
          endedBy: typeof saved.endedBy === 'string' ? saved.endedBy : null,
        });
        this.state.counter = Math.max(this.state.counter, saved.id);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.warn('Could not read the Rivals Night state:', error.message);
      }
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify(this.state, null, 2));
    } catch (error) {
      console.warn('Could not save the Rivals Night state:', error.message);
    }
  }

  withLock(key, task) {
    const lockKey = String(key);
    const previous = this.locks.get(lockKey) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.locks.set(lockKey, tail);
    return previous.then(async () => {
      try {
        return await task();
      } finally {
        release();
        if (this.locks.get(lockKey) === tail) this.locks.delete(lockKey);
      }
    });
  }

  guildSettings(guildId) {
    if (!this.state.guilds[guildId]) this.state.guilds[guildId] = { channelId: '' };
    return this.state.guilds[guildId];
  }

  findEvent(id, guildId) {
    return (
      this.state.events.find((event) => event.id === id && event.guildId === guildId) || null
    );
  }

  textEmbed(description) {
    return { color: this.color, description };
  }

  async respondEdit(interaction, description) {
    const payload = {
      embeds: [this.textEmbed(description)],
      allowedMentions: { parse: [] },
    };
    if (interaction.deferred || interaction.replied) {
      return interaction.editReply(payload).catch(() => {});
    }
    return interaction.reply({ ...payload, ephemeral: true }).catch(() => {});
  }

  async resolveTextChannel(guild, channelId) {
    if (!guild || !channelId) return null;
    let channel = guild.channels?.cache?.get?.(channelId) || null;
    if (!channel && typeof guild.channels?.fetch === 'function') {
      channel = await guild.channels.fetch(channelId).catch(() => null);
    }
    return isGuildTextChannel(channel) ? channel : null;
  }

  async resolveVoiceChannelId(guild) {
    if (!this.voiceChannelIdEnv) return null;
    let channel = guild.channels?.cache?.get?.(this.voiceChannelIdEnv) || null;
    if (!channel && typeof guild.channels?.fetch === 'function') {
      channel = await guild.channels.fetch(this.voiceChannelIdEnv).catch(() => null);
    }
    return channel ? channel.id : null;
  }

  // Finds the configured Rivals Night text channel, reuses one already named
  // rivals-night, or creates 🎮・rivals-night once. Existing channels are never
  // renamed, moved or reorganized — the created channel can be dragged anywhere.
  async resolveGuildEventChannel(guild, { create = true } = {}) {
    const settings = this.guildSettings(guild.id);
    for (const channelId of [this.channelIdEnv, settings.channelId].filter(Boolean)) {
      const channel = await this.resolveTextChannel(guild, channelId);
      if (channel) {
        if (settings.channelId !== channel.id) {
          settings.channelId = channel.id;
          this.save();
        }
        return { channel, created: false };
      }
    }

    const existing = cachedChannels(guild).find(
      (channel) => isGuildTextChannel(channel) && channelKey(channel.name) === 'rivalsnight',
    );
    if (existing) {
      settings.channelId = existing.id;
      this.save();
      return { channel: existing, created: false };
    }

    if (!create) return { channel: null, created: false };
    const me = guild.members?.me;
    if (!me?.permissions?.has?.(PermissionFlagsBits.ManageChannels)) {
      return { channel: null, created: false, reason: 'missing-manage-channels' };
    }
    try {
      const created = await guild.channels.create({
        name: RIVALS_NIGHT_CHANNEL_NAME,
        type: ChannelType.GuildText,
        topic: RIVALS_NIGHT_CHANNEL_TOPIC,
        reason: 'Rivals Night: create event channel',
      });
      settings.channelId = created.id;
      this.save();
      console.log(
        `Rivals Night channel created: #${created.name} (${created.id}) — move it anywhere you like.`,
      );
      return { channel: created, created: true };
    } catch (error) {
      console.warn('Could not create the Rivals Night channel:', error.message);
      return { channel: null, created: false, reason: error.message };
    }
  }

  async ensureGuildChannels(readyClient) {
    const cache = readyClient.guilds?.cache;
    const guilds =
      this.guildIdFilter && cache?.has?.(this.guildIdFilter)
        ? [cache.get(this.guildIdFilter)]
        : cache
          ? [...cache.values()]
          : [];
    for (const guild of guilds) {
      try {
        const result = await this.resolveGuildEventChannel(guild, { create: true });
        if (result.channel) {
          console.log(
            `Rivals Night channel: #${result.channel.name} (${result.channel.id})${
              result.created ? ' [created]' : ''
            }`,
          );
        } else {
          console.warn(
            `Rivals Night: no event channel for ${guild.name} yet (needs Manage Channels or RIVALS_NIGHT_CHANNEL_ID).`,
          );
        }
      } catch (error) {
        console.warn(`Rivals Night channel setup failed for ${guild.name}:`, error.message);
      }
    }
  }

  handleChannelDelete(channel) {
    const guildId = channel?.guild?.id || channel?.guildId;
    if (!guildId || !channel?.id) return;
    const settings = this.state.guilds[guildId];
    if (settings && settings.channelId === channel.id) {
      settings.channelId = '';
      this.save();
    }
  }

  buildEventEmbed(event) {
    return buildEventEmbed(event, this.color);
  }

  async updateEventMessage(guild, event) {
    const channel = await this.resolveTextChannel(guild, event.channelId);
    if (!channel || !event.messageId) return false;
    let message = null;
    if (typeof channel.messages?.fetch === 'function') {
      message = await channel.messages.fetch(event.messageId).catch(() => null);
    }
    if (!message && channel.messages?.cache?.get) {
      message = channel.messages.cache.get(event.messageId) || null;
    }
    if (!message) return false;
    await message
      .edit({
        embeds: [this.buildEventEmbed(event)],
        components: buildRsvpComponents(event),
        allowedMentions: { parse: [] },
      })
      .catch((error) =>
        console.warn(`Could not update Rivals Night #${event.id}:`, error.message),
      );
    return true;
  }

  canManage(interaction) {
    const guild = interaction.guild;
    if (!guild) return false;
    if (guild.ownerId && guild.ownerId === interaction.user?.id) return true;
    const perms = interaction.memberPermissions || interaction.member?.permissions;
    const has = (flag) => (typeof perms?.has === 'function' ? perms.has(flag) : false);
    return (
      has(PermissionFlagsBits.ManageEvents) || has(PermissionFlagsBits.ManageGuild)
    );
  }

  pruneEvents() {
    const cutoff = Date.now() - PRUNE_AFTER_MS;
    const before = this.state.events.length;
    this.state.events = this.state.events.filter(
      (event) =>
        ['scheduled', 'live'].includes(event.status) ||
        (event.endedAt || event.createdAt || 0) >= cutoff,
    );
    return this.state.events.length !== before;
  }

  async handleCommand(interaction) {
    if (!interaction.guild) {
      return this.respondEdit(interaction, 'Rivals Night only works inside a server.');
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') return this.handleList(interaction);
    if (!this.canManage(interaction)) {
      return this.respondEdit(
        interaction,
        'You need **Manage Events** or **Manage Server** to schedule, cancel, or end Rivals Night.',
      );
    }
    if (sub === 'night') return this.schedule(interaction);
    if (sub === 'cancel') return this.cancel(interaction);
    if (sub === 'end') return this.end(interaction);
    return this.respondEdit(interaction, 'Unknown Rivals Night action.');
  }

  async schedule(interaction) {
    const guild = interaction.guild;
    await interaction.deferReply({ ephemeral: true });

    const rawTime = interaction.options.getString('time', true);
    const now = Date.now();
    const parsed = parseRivalsTime(rawTime, { now, timeZone: this.timeZone });
    if (!parsed.ok) return this.respondEdit(interaction, parsed.error);

    const upcoming = this.state.events.filter(
      (event) => event.guildId === guild.id && event.status === 'scheduled',
    ).length;
    if (upcoming >= MAX_UPCOMING) {
      return this.respondEdit(
        interaction,
        `There are already **${MAX_UPCOMING}** upcoming Rivals Nights. Cancel one with \`/rivals cancel\` first.`,
      );
    }

    const mode = (interaction.options.getString('mode') || 'Ranked').trim().slice(0, 60) || 'Ranked';
    const note = (interaction.options.getString('note') || '').trim().slice(0, 200);
    const remindRaw = interaction.options.getInteger('remind');
    const reminderMinutes =
      remindRaw === null || remindRaw === undefined
        ? this.defaultReminderMinutes
        : Math.min(REMINDER_MAX_MINUTES, Math.max(0, remindRaw));

    const target = await this.resolveGuildEventChannel(guild, { create: true });
    let channel = target.channel;
    let createdChannel = Boolean(target.created);
    let usedFallback = false;
    if (!channel) {
      if (isGuildTextChannel(interaction.channel)) {
        channel = interaction.channel;
        usedFallback = true;
        createdChannel = false;
      } else {
        return this.respondEdit(
          interaction,
          'I couldn’t find or create a text channel for Rivals Night. Give me **Manage Channels** or set `RIVALS_NIGHT_CHANNEL_ID`.',
        );
      }
    }

    const event = {
      id: this.state.counter + 1,
      guildId: guild.id,
      channelId: channel.id,
      messageId: null,
      hostId: interaction.user.id,
      mode,
      note,
      startsAt: parsed.startsAt,
      createdAt: now,
      status: 'scheduled',
      rsvps: {},
      reminderMinutes,
      reminderSent: reminderMinutes <= 0 || parsed.startsAt - now <= reminderMinutes * 60_000,
      startedAt: null,
      endedAt: null,
      endedBy: null,
    };

    let message;
    try {
      message = await channel.send({
        embeds: [this.buildEventEmbed(event)],
        components: buildRsvpComponents(event),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.error('Failed to post Rivals Night event:', error);
      return this.respondEdit(
        interaction,
        `I couldn’t post the event in <#${channel.id}>. Check my **View Channel**, **Send Messages**, and **Embed Links** permissions there.`,
      );
    }

    event.messageId = message.id;
    this.state.counter = event.id;
    this.state.events.push(event);
    this.pruneEvents();
    this.save();

    const unix = Math.floor(event.startsAt / 1000);
    const lines = [
      `🎮 Scheduled **Rivals Night #${event.id}** for <t:${unix}:F> (<t:${unix}:R>) in <#${channel.id}>.`,
    ];
    if (createdChannel) {
      lines.push(
        `I created <#${channel.id}> for Rivals Night — drag it wherever you like, I’ll keep posting there.`,
      );
    }
    if (usedFallback) {
      lines.push(
        'I couldn’t create the Rivals Night channel (needs **Manage Channels**), so I posted in this channel.',
      );
    }
    if (reminderMinutes > 0) {
      const remindAt = event.startsAt - reminderMinutes * 60_000;
      lines.push(
        remindAt > now
          ? `⏰ Reminder ${reminderMinutes} min before start (pings only ✅ attendees).`
          : 'Reminder skipped — it starts sooner than the reminder window.',
      );
    }
    lines.push('RSVP with the buttons on the event. Test tip: use `time:in 1m` for a quick run.');
    return this.respondEdit(interaction, lines.join('\n'));
  }

  async handleList(interaction) {
    const guild = interaction.guild;
    const events = this.state.events
      .filter(
        (event) =>
          event.guildId === guild.id && ['scheduled', 'live'].includes(event.status),
      )
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'live' ? -1 : 1;
        return a.startsAt - b.startsAt;
      });

    if (!events.length) {
      const payload = {
        embeds: [
          this.textEmbed(
            'No Rivals Nights scheduled yet. Staff can start one with `/rivals night time:8pm`.',
          ),
        ],
        allowedMentions: { parse: [] },
      };
      return interaction.reply(payload).catch(() => {});
    }

    const lines = events.map((event) => {
      const lists = rsvpLists(event);
      const unix = Math.floor(event.startsAt / 1000);
      const when =
        event.status === 'live'
          ? '🔴 **LIVE NOW**'
          : `<t:${unix}:F> (<t:${unix}:R>)`;
      return (
        `**Rivals Night #${event.id}** — ${when}\n` +
        `${event.mode} • ✅ ${lists.yes.length} • ❓ ${lists.maybe.length} • ❌ ${lists.no.length}` +
        (event.channelId ? ` • <#${event.channelId}>` : '')
      );
    });

    return interaction
      .reply({
        embeds: [
          {
            color: this.color,
            title: '🎮 Rivals Nights',
            description: lines.join('\n\n'),
            footer: { text: 'Manage with /rivals cancel id or /rivals end id' },
            timestamp: new Date().toISOString(),
          },
        ],
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
  }

  async notifyRsvps(guild, event, description, color) {
    const channel = await this.resolveTextChannel(guild, event.channelId);
    if (!channel) return;
    const yes = rsvpLists(event).yes;
    const content = yes.map((id) => `<@${id}>`).join(' ');
    await channel
      .send({
        content: content || undefined,
        embeds: [{ color, description }],
        allowedMentions: { parse: [], users: yes },
      })
      .catch((error) =>
        console.warn(`Could not notify Rivals Night #${event.id} RSVPs:`, error.message),
      );
  }

  async finishEvent(guild, event, { status = 'ended', actorId = null } = {}) {
    event.status = status;
    event.endedAt = Date.now();
    event.endedBy = actorId;
    this.save();
    await this.updateEventMessage(guild, event);
  }

  async cancel(interaction) {
    const guild = interaction.guild;
    await interaction.deferReply({ ephemeral: true });
    const id = interaction.options.getInteger('id');
    const target =
      id !== null && id !== undefined
        ? this.state.events.find((event) => event.guildId === guild.id && event.id === id)
        : this.state.events
            .filter((event) => event.guildId === guild.id && event.status === 'scheduled')
            .sort((a, b) => a.startsAt - b.startsAt)[0];

    if (!target) {
      return this.respondEdit(
        interaction,
        id !== null && id !== undefined
          ? `No Rivals Night #${id} found in this server.`
          : 'No upcoming Rivals Night to cancel.',
      );
    }

    const result = await this.withLock(`event:${target.id}`, async () => {
      const event = this.findEvent(target.id, guild.id);
      if (!event) return `Rivals Night #${target.id} no longer exists.`;
      if (event.status === 'live') {
        return `Rivals Night #${event.id} is already live — use \`/rivals end id:${event.id}\` to end it.`;
      }
      if (event.status !== 'scheduled') {
        return `Rivals Night #${event.id} is already ${event.status}.`;
      }
      await this.finishEvent(guild, event, {
        status: 'cancelled',
        actorId: interaction.user.id,
      });
      await this.notifyRsvps(
        guild,
        event,
        `🚫 **Rivals Night #${event.id}** was cancelled by <@${interaction.user.id}>.`,
        0xed4245,
      );
      return `🚫 Cancelled **Rivals Night #${event.id}** (was <t:${Math.floor(event.startsAt / 1000)}:F>).`;
    });
    return this.respondEdit(interaction, result);
  }

  async end(interaction) {
    const guild = interaction.guild;
    await interaction.deferReply({ ephemeral: true });
    const id = interaction.options.getInteger('id');
    const target =
      id !== null && id !== undefined
        ? this.state.events.find((event) => event.guildId === guild.id && event.id === id)
        : this.state.events
            .filter((event) => event.guildId === guild.id && event.status === 'live')
            .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))[0];

    if (!target) {
      return this.respondEdit(
        interaction,
        id !== null && id !== undefined
          ? `No Rivals Night #${id} found in this server.`
          : 'No Rivals Night is live right now.',
      );
    }
    if (target.status !== 'live') {
      return this.respondEdit(
        interaction,
        `Rivals Night #${target.id} isn’t live right now (status: ${target.status}).`,
      );
    }

    const result = await this.withLock(`event:${target.id}`, async () => {
      const event = this.findEvent(target.id, guild.id);
      if (!event) return `Rivals Night #${target.id} no longer exists.`;
      if (event.status !== 'live') return `Rivals Night #${event.id} is no longer live.`;
      await this.finishEvent(guild, event, {
        status: 'ended',
        actorId: interaction.user.id,
      });
      return `🏁 Ended **Rivals Night #${event.id}**. RSVP buttons are now closed.`;
    });
    return this.respondEdit(interaction, result);
  }

  async handleButton(interaction) {
    if (!interaction.customId?.startsWith(RSVP_PREFIX)) return false;
    const rest = interaction.customId.slice(RSVP_PREFIX.length);
    const [idText, choice] = rest.split(':');
    const eventId = Number.parseInt(idText, 10);
    const guild = interaction.guild;

    if (
      !Number.isInteger(eventId) ||
      eventId < 1 ||
      !RSVP_CHOICES.includes(choice) ||
      !guild
    ) {
      await interaction
        .reply({
          embeds: [this.textEmbed('This Rivals Night button is no longer active.')],
          ephemeral: true,
        })
        .catch(() => {});
      return true;
    }

    await interaction.deferReply({ ephemeral: true });
    const result = await this.withLock(`event:${eventId}`, async () => {
      const event = this.findEvent(eventId, guild.id);
      if (!event) return 'This Rivals Night no longer exists.';
      if (!['scheduled', 'live'].includes(event.status)) {
        return `This Rivals Night has already ${
          event.status === 'cancelled' ? 'been cancelled' : 'ended'
        }.`;
      }

      const previous = event.rsvps[interaction.user.id];
      if (previous === choice) {
        delete event.rsvps[interaction.user.id];
      } else {
        event.rsvps[interaction.user.id] = choice;
      }
      this.save();
      await this.updateEventMessage(guild, event);

      if (previous === choice) {
        return `Removed your RSVP from **Rivals Night #${event.id}**.`;
      }
      const labels = { yes: '✅ Going', maybe: '❓ Maybe', no: '❌ Can’t make it' };
      const going = rsvpLists(event).yes.length;
      return `You’re marked **${labels[choice]}** for **Rivals Night #${event.id}** — ✅ ${going} going.`;
    });
    return interaction
      .editReply({
        embeds: [this.textEmbed(result)],
        allowedMentions: { parse: [] },
      })
      .catch(() => {});
  }

  buildMentionPayload(event, { includeRole = true } = {}) {
    const lists = rsvpLists(event);
    const userIds = lists.yes;
    const roleIds = includeRole && this.pingRoleId ? [this.pingRoleId] : [];
    const content = [
      ...roleIds.map((id) => `<@&${id}>`),
      ...userIds.map((id) => `<@${id}>`),
    ].join(' ');
    return {
      content: content || undefined,
      allowedMentions: { parse: [], users: userIds, roles: roleIds },
    };
  }

  async sendReminder(guild, event) {
    const channel = await this.resolveTextChannel(guild, event.channelId);
    if (!channel) return;
    const payload = this.buildMentionPayload(event);
    await channel
      .send({
        ...payload,
        embeds: [buildReminderEmbed(event)],
      })
      .catch((error) =>
        console.warn(`Could not send Rivals Night #${event.id} reminder:`, error.message),
      );
  }

  async announceLive(guild, event, voiceChannelId) {
    const channel = await this.resolveTextChannel(guild, event.channelId);
    if (!channel) return;
    const payload = this.buildMentionPayload(event);
    await channel
      .send({
        ...payload,
        embeds: [buildLiveAnnouncementEmbed(event, { voiceChannelId })],
        components: buildLiveComponents(),
      })
      .catch((error) =>
        console.warn(`Could not announce Rivals Night #${event.id}:`, error.message),
      );
  }

  async startEventLocked(guild, event, now) {
    event.status = 'live';
    event.startedAt = now;
    this.save();
    await this.updateEventMessage(guild, event);
    const voiceChannelId = await this.resolveVoiceChannelId(guild);
    await this.announceLive(guild, event, voiceChannelId);
  }

  async tick(readyClient) {
    if (this.tickInProgress) return;
    this.tickInProgress = true;
    try {
      const now = Date.now();
      for (const snapshot of [...this.state.events]) {
        if (!['scheduled', 'live'].includes(snapshot.status)) continue;
        const guild =
          readyClient.guilds?.cache?.get?.(snapshot.guildId) ||
          (await readyClient.guilds?.fetch?.(snapshot.guildId).catch(() => null));
        if (!guild) continue;

        await this.withLock(`event:${snapshot.id}`, async () => {
          const event = this.findEvent(snapshot.id, snapshot.guildId);
          if (!event) return;

          if (event.status === 'scheduled') {
            if (now >= event.startsAt) {
              if (now - event.startsAt > START_GRACE_MS) {
                await this.finishEvent(guild, event, { status: 'missed' });
              } else {
                await this.startEventLocked(guild, event, now);
              }
              return;
            }
            if (event.reminderMinutes > 0 && !event.reminderSent) {
              const remindAt = event.startsAt - event.reminderMinutes * 60_000;
              if (now >= remindAt) {
                event.reminderSent = true;
                this.save();
                await this.sendReminder(guild, event);
              }
            }
          } else if (event.status === 'live') {
            if (now - (event.startedAt || event.startsAt) >= LIVE_MAX_MS) {
              await this.finishEvent(guild, event, { status: 'ended' });
            }
          }
        });
      }
      if (this.pruneEvents()) this.save();
    } finally {
      this.tickInProgress = false;
    }
  }

  startScheduler(readyClient) {
    this.client = readyClient;
    if (this.timer) clearInterval(this.timer);
    const run = () =>
      this.tick(readyClient).catch((error) =>
        console.warn('Rivals Night check failed:', error.message),
      );
    run();
    this.timer = setInterval(run, CHECK_INTERVAL_MS);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }
}

module.exports = {
  RivalsNight,
  RIVALS_GAME_URL,
  RIVALS_NIGHT_CHANNEL_NAME,
  RSVP_PREFIX,
  parseRivalsTime,
  parseRelativeMs,
  resolveTimezone,
  zonedDateParts,
  zonedTimeToUtc,
  buildEventEmbed,
  buildRsvpComponents,
  buildReminderEmbed,
  buildLiveAnnouncementEmbed,
  buildLiveComponents,
  rsvpLists,
  formatRsvpList,
  channelKey,
  isGuildTextChannel,
  MAX_UPCOMING,
  DAY_MS,
};
