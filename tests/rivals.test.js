'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ChannelType,
  PermissionFlagsBits,
  ButtonStyle,
  ComponentType,
} = require('discord.js');
const {
  RivalsNight,
  RIVALS_GAME_URL,
  RIVALS_NIGHT_CHANNEL_NAME,
  parseRivalsTime,
  zonedTimeToUtc,
  zonedDateParts,
  buildEventEmbed,
  buildRsvpComponents,
  buildLiveAnnouncementEmbed,
  buildLiveComponents,
  rsvpLists,
} = require('../rivals');

// --- Time parsing -----------------------------------------------------------

test('parseRivalsTime: clock times in Asia/Kolkata', () => {
  // 2026-12-22 15:30 IST
  const now = Date.UTC(2026, 11, 22, 10, 0, 0);
  const tz = 'Asia/Kolkata';

  const eightPm = parseRivalsTime('8pm', { now, timeZone: tz });
  assert.equal(eightPm.ok, true);
  assert.equal(eightPm.startsAt, Date.UTC(2026, 11, 22, 14, 30, 0));

  const twenty = parseRivalsTime('20:00', { now, timeZone: tz });
  assert.equal(twenty.ok, true);
  assert.equal(twenty.startsAt, Date.UTC(2026, 11, 22, 14, 30, 0));

  const half = parseRivalsTime('8:30 pm', { now, timeZone: tz });
  assert.equal(half.ok, true);
  assert.equal(half.startsAt, Date.UTC(2026, 11, 22, 15, 0, 0));

  const tonight = parseRivalsTime('today 9pm', { now, timeZone: tz });
  assert.equal(tonight.ok, true);
  assert.equal(tonight.startsAt, Date.UTC(2026, 11, 22, 15, 30, 0));

  // 8am already passed today -> next day 8am IST
  const nextMorning = parseRivalsTime('8am', { now, timeZone: tz });
  assert.equal(nextMorning.ok, true);
  assert.equal(nextMorning.startsAt, Date.UTC(2026, 11, 23, 2, 30, 0));

  const tomorrow = parseRivalsTime('tomorrow 8pm', { now, timeZone: tz });
  assert.equal(tomorrow.ok, true);
  assert.equal(tomorrow.startsAt, Date.UTC(2026, 11, 23, 14, 30, 0));

  const tomorrowTmr = parseRivalsTime('tmr 12am', { now, timeZone: tz });
  assert.equal(tomorrowTmr.ok, true);
  assert.equal(tomorrowTmr.startsAt, Date.UTC(2026, 11, 22, 18, 30, 0));
});

test('parseRivalsTime: relative times for quick tests', () => {
  const now = Date.UTC(2026, 11, 22, 10, 0, 0);
  const inTwoMinutes = parseRivalsTime('in 2m', { now, timeZone: 'Asia/Kolkata' });
  assert.equal(inTwoMinutes.ok, true);
  assert.equal(inTwoMinutes.startsAt, now + 120_000);

  const seconds = parseRivalsTime('in 45s', { now });
  assert.equal(seconds.ok, true);
  assert.equal(seconds.startsAt, now + 45_000);

  const combined = parseRivalsTime('1h30m', { now });
  assert.equal(combined.ok, true);
  assert.equal(combined.startsAt, now + 90 * 60_000);

  const tooSoon = parseRivalsTime('in 5s', { now });
  assert.equal(tooSoon.ok, false);
  assert.match(tooSoon.error, /10 seconds/);

  const tooFar = parseRivalsTime('in 40d', { now });
  assert.equal(tooFar.ok, false);
  assert.match(tooFar.error, /30 days/);
});

test('parseRivalsTime: clear errors and other timezones', () => {
  const now = Date.UTC(2026, 11, 22, 10, 0, 0);
  for (const bad of ['', 'lol', '25:00', '13pm', '8', '8:99pm', 'today 8am']) {
    const result = parseRivalsTime(bad, { now, timeZone: 'Asia/Kolkata' });
    assert.equal(result.ok, false, `${bad} should be rejected`);
    assert.ok(result.error.length > 10);
  }

  // 2026-12-22 07:00 EST in New York
  const nyNow = Date.UTC(2026, 11, 22, 12, 0, 0);
  const nyEightPm = parseRivalsTime('8pm', { now: nyNow, timeZone: 'America/New_York' });
  assert.equal(nyEightPm.ok, true);
  // 8pm EST = 01:00 UTC next day
  assert.equal(nyEightPm.startsAt, Date.UTC(2026, 11, 23, 1, 0, 0));

  const parts = zonedDateParts(new Date(Date.UTC(2026, 11, 22, 20, 15, 0)), 'Asia/Kolkata');
  assert.deepEqual(parts, {
    year: 2026,
    month: 12,
    day: 23,
    hour: 1,
    minute: 45,
    second: 0,
  });

  const utc = zonedTimeToUtc(
    { year: 2026, month: 12, day: 22, hour: 20, minute: 0 },
    'Asia/Kolkata',
  );
  assert.equal(utc, Date.UTC(2026, 11, 22, 14, 30, 0));
});

// --- Embeds & components ----------------------------------------------------

function sampleEvent(overrides = {}) {
  return {
    id: 3,
    guildId: 'g1',
    channelId: 'c1',
    messageId: 'm1',
    hostId: 'host1',
    mode: 'Ranked',
    note: 'Custom lobbies after',
    startsAt: Date.UTC(2026, 11, 22, 14, 30, 0),
    createdAt: Date.UTC(2026, 11, 22, 10, 0, 0),
    status: 'scheduled',
    rsvps: { u1: 'yes', u2: 'yes', u3: 'maybe', u4: 'no' },
    reminderMinutes: 30,
    reminderSent: false,
    startedAt: null,
    endedAt: null,
    endedBy: null,
    ...overrides,
  };
}

test('buildEventEmbed shows RSVP counts, lists, and status titles', () => {
  const event = sampleEvent();
  const embed = buildEventEmbed(event, 0x5865f2);
  assert.equal(embed.title, '🎮 Rivals Night #3');
  assert.match(embed.description, /<t:1797949800:F>/);
  assert.match(embed.description, /Custom lobbies after/);
  assert.equal(embed.fields[0].name, '✅ Going (2)');
  assert.match(embed.fields[0].value, /<@u1>/);
  assert.equal(embed.fields[1].name, '❓ Maybe (1)');
  assert.equal(embed.fields[2].name, '❌ Can’t make it (1)');
  assert.equal(embed.footer.text, 'Rivals Night #3 • RSVP with the buttons below');

  assert.match(buildEventEmbed(sampleEvent({ status: 'live' })).title, /LIVE NOW/);
  assert.match(buildEventEmbed(sampleEvent({ status: 'ended' })).title, /ended/);
  assert.match(
    buildEventEmbed(sampleEvent({ status: 'cancelled', endedBy: 'admin1' })).description,
    /<@admin1>/,
  );
  assert.match(buildEventEmbed(sampleEvent({ status: 'missed' })).title, /missed/);
});

test('formatRsvpList truncates long lists', () => {
  const many = {};
  for (let i = 0; i < 20; i += 1) many[`u${i}`] = 'yes';
  const lists = rsvpLists({ rsvps: many });
  const embed = buildEventEmbed(sampleEvent({ rsvps: many }));
  assert.equal(lists.yes.length, 20);
  assert.match(embed.fields[0].value, /\+5 more/);
});

test('buildRsvpComponents disables buttons once ended', () => {
  const active = buildRsvpComponents(sampleEvent());
  const buttons = active[0].components;
  assert.equal(active[0].type, ComponentType.ActionRow);
  assert.deepEqual(
    buttons.map((b) => b.custom_id),
    ['rivals_rsvp:3:yes', 'rivals_rsvp:3:maybe', 'rivals_rsvp:3:no'],
  );
  assert.equal(buttons[0].style, ButtonStyle.Success);
  assert.ok(buttons.every((b) => b.disabled === false));

  const ended = buildRsvpComponents(sampleEvent({ status: 'ended' }));
  assert.ok(ended[0].components.every((b) => b.disabled === true));
});

test('live announcement includes link button and optional voice mention', () => {
  const embed = buildLiveAnnouncementEmbed(sampleEvent({ status: 'live' }), {
    voiceChannelId: 'v1',
  });
  assert.equal(embed.title, '🔴 RIVALS NIGHT IS LIVE!');
  assert.match(embed.description, /<#v1>/);
  const components = buildLiveComponents();
  assert.equal(components[0].components[0].style, ButtonStyle.Link);
  assert.equal(components[0].components[0].url, RIVALS_GAME_URL);
});

// --- Fake Discord objects for handler + scheduler tests ---------------------

let messageSeq = 0;

function makeMessage(channel, payload) {
  messageSeq += 1;
  return {
    id: `m${messageSeq}`,
    channelId: channel.id,
    payload,
    edits: [],
    async edit(next) {
      this.payload = next;
      this.edits.push(next);
      return this;
    },
  };
}

function makeTextChannel(id, name, type = ChannelType.GuildText) {
  const channel = {
    id,
    name,
    type,
    topic: '',
    parentId: null,
    messages: {
      cache: new Map(),
      async fetch(messageId) {
        return this.cache.get(messageId) || null;
      },
    },
    sentMessages: [],
    async send(payload = {}) {
      const message = makeMessage(this, payload);
      this.sentMessages.push({ message, payload });
      this.messages.cache.set(message.id, message);
      return message;
    },
  };
  return channel;
}

function makeGuild({ canManageChannels = true } = {}) {
  const cache = new Map();
  let channelSeq = 0;
  const createdChannels = [];
  const guild = {
    id: 'g1',
    name: 'Test Server',
    ownerId: 'owner1',
    createdChannels,
    channels: {
      cache,
      async fetch(id) {
        return cache.get(id) || null;
      },
      async create(options) {
        channelSeq += 1;
        const channel = makeTextChannel(`c${channelSeq}`, options.name, options.type);
        channel.topic = options.topic || '';
        cache.set(channel.id, channel);
        createdChannels.push({ options, channel });
        return channel;
      },
    },
    members: {
      me: {
        permissions: {
          has: (flag) =>
            canManageChannels && flag === PermissionFlagsBits.ManageChannels,
        },
      },
    },
  };
  return guild;
}

function makeReadyClient(guild) {
  return {
    guilds: {
      cache: new Map([[guild.id, guild]]),
      async fetch(id) {
        return id === guild.id ? guild : null;
      },
    },
  };
}

function makeCommandInteraction({
  guild,
  user = 'host1',
  sub = 'night',
  time = null,
  mode = null,
  note = null,
  remind = null,
  id = null,
  canManage = true,
  channel = null,
}) {
  const replies = [];
  return {
    guild,
    channel,
    user: { id: user },
    memberPermissions: { has: () => canManage },
    deferred: false,
    replied: false,
    replies,
    options: {
      getSubcommand: () => sub,
      getString: (name) => ({ time, mode, note }[name] ?? null),
      getInteger: (name) => ({ remind, id }[name] ?? null),
    },
    async deferReply(options) {
      this.deferred = true;
      this.deferOptions = options;
    },
    async editReply(payload) {
      replies.push({ kind: 'editReply', payload });
      return payload;
    },
    async reply(payload) {
      this.replied = true;
      replies.push({ kind: 'reply', payload });
      return payload;
    },
  };
}

function makeButtonInteraction(guild, customId, userId) {
  const replies = [];
  return {
    guild,
    customId,
    user: { id: userId },
    deferred: false,
    replies,
    async deferReply() {
      this.deferred = true;
    },
    async editReply(payload) {
      replies.push({ kind: 'editReply', payload });
      return payload;
    },
    async reply(payload) {
      replies.push({ kind: 'reply', payload });
      return payload;
    },
  };
}

function makeConfig(dataDir, rivals = {}) {
  return {
    embedColor: 0x5865f2,
    guildId: 'g1',
    dataDir,
    rivals: {
      timezone: 'Asia/Kolkata',
      channelId: '',
      voiceChannelId: '',
      pingRoleId: '',
      reminderMinutes: 30,
      ...rivals,
    },
  };
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'rivals-night-test-'));
}

// --- Full flow: channel creation, schedule, RSVP, reminder, live, end --------

test('Rivals Night full flow with dedicated channel and RSVP buttons', async () => {
  const dataDir = tempDir();
  try {
    const guild = makeGuild();
    const readyClient = makeReadyClient(guild);
    const service = new RivalsNight(makeConfig(dataDir));
    service.load();

    // Startup creates the dedicated text channel once and remembers its ID.
    await service.ensureGuildChannels(readyClient);
    assert.equal(guild.createdChannels.length, 1);
    assert.equal(guild.createdChannels[0].options.name, RIVALS_NIGHT_CHANNEL_NAME);
    assert.equal(guild.createdChannels[0].options.type, ChannelType.GuildText);
    const eventChannel = guild.createdChannels[0].channel;
    const savedChannelId = service.state.guilds.g1.channelId;
    assert.equal(savedChannelId, eventChannel.id);

    // A reload keeps the same channel and does not create another one.
    const reloaded = new RivalsNight(makeConfig(dataDir));
    reloaded.load();
    assert.equal(reloaded.state.guilds.g1.channelId, eventChannel.id);
    await reloaded.ensureGuildChannels(readyClient);
    assert.equal(guild.createdChannels.length, 1);

    // Schedule a quick test night.
    const schedule = makeCommandInteraction({
      guild,
      time: 'in 2m',
      mode: 'Ranked',
      note: 'Test night',
      channel: eventChannel,
    });
    await service.handleCommand(schedule);
    assert.equal(schedule.deferred, true);
    assert.equal(schedule.deferOptions.ephemeral, true);
    const scheduleReply = schedule.replies[0].payload.embeds[0].description;
    assert.match(scheduleReply, /Scheduled \*\*Rivals Night #1\*\*/);
    assert.match(scheduleReply, /<#c1>/);
    assert.equal(service.state.events.length, 1);
    const event = service.state.events[0];
    assert.equal(event.id, 1);
    assert.equal(event.channelId, eventChannel.id);
    assert.equal(event.mode, 'Ranked');
    assert.equal(event.note, 'Test night');
    assert.equal(event.reminderSent, true); // starts sooner than 30-min reminder

    // Event message was posted with RSVP buttons.
    assert.equal(eventChannel.sentMessages.length, 1);
    const posted = eventChannel.sentMessages[0].message;
    assert.equal(event.messageId, posted.id);
    assert.equal(posted.payload.embeds[0].title, '🎮 Rivals Night #1');
    assert.equal(posted.payload.components[0].components.length, 3);
    assert.deepEqual(posted.payload.allowedMentions, { parse: [] });

    // RSVP: yes -> toggle off -> yes again; second user maybe.
    const yesClick = makeButtonInteraction(guild, 'rivals_rsvp:1:yes', 'u1');
    await service.handleButton(yesClick);
    assert.equal(event.rsvps.u1, 'yes');
    assert.match(yesClick.replies[0].payload.embeds[0].description, /marked \*\*✅ Going\*\*/);
    assert.match(posted.edits.at(-1).embeds[0].fields[0].name, /Going \(1\)/);

    const toggleOff = makeButtonInteraction(guild, 'rivals_rsvp:1:yes', 'u1');
    await service.handleButton(toggleOff);
    assert.equal(event.rsvps.u1, undefined);
    assert.match(toggleOff.replies[0].payload.embeds[0].description, /Removed your RSVP/);

    await service.handleButton(makeButtonInteraction(guild, 'rivals_rsvp:1:yes', 'u1'));
    await service.handleButton(makeButtonInteraction(guild, 'rivals_rsvp:1:yes', 'u2'));
    await service.handleButton(makeButtonInteraction(guild, 'rivals_rsvp:1:maybe', 'u3'));
    await service.handleButton(makeButtonInteraction(guild, 'rivals_rsvp:1:no', 'u4'));
    assert.deepEqual(rsvpLists(event), {
      yes: ['u1', 'u2'],
      maybe: ['u3'],
      no: ['u4'],
    });

    // A non-staff member cannot schedule.
    const denied = makeCommandInteraction({
      guild,
      user: 'u1',
      time: 'in 2m',
      canManage: false,
      channel: eventChannel,
    });
    await service.handleCommand(denied);
    assert.match(denied.replies[0].payload.embeds[0].description, /Manage Events/);
    assert.equal(service.state.events.length, 1);

    // Reminder: set startsAt 20 minutes ahead and reset reminderSent.
    event.startsAt = Date.now() + 20 * 60_000;
    event.reminderSent = false;
    service.save();
    await service.tick(readyClient);
    assert.equal(event.reminderSent, true);
    assert.equal(event.status, 'scheduled');
    const reminderEntry = eventChannel.sentMessages.at(-1);
    const reminderPayload = reminderEntry.payload;
    assert.match(reminderPayload.embeds[0].title, /starts soon/);
    assert.equal(reminderPayload.content, '<@u1> <@u2>');
    assert.deepEqual(reminderPayload.allowedMentions, {
      parse: [],
      users: ['u1', 'u2'],
      roles: [],
    });
    const sentBefore = eventChannel.sentMessages.length;
    await service.tick(readyClient);
    assert.equal(eventChannel.sentMessages.length, sentBefore); // reminder only once

    // Start: move startsAt into the past (within grace) -> LIVE.
    event.startsAt = Date.now() - 1000;
    service.save();
    await service.tick(readyClient);
    assert.equal(event.status, 'live');
    assert.ok(event.startedAt);
    const liveEntry = eventChannel.sentMessages.at(-1);
    const livePayload = liveEntry.payload;
    assert.equal(livePayload.embeds[0].title, '🔴 RIVALS NIGHT IS LIVE!');
    assert.equal(livePayload.content, '<@u1> <@u2>');
    assert.equal(livePayload.components[0].components[0].url, RIVALS_GAME_URL);
    assert.equal(livePayload.components[0].components[0].label, 'Play Rivals on Roblox');
    // No temporary voice channel is ever created or deleted.
    assert.equal(guild.createdChannels.length, 1);
    assert.match(posted.edits.at(-1).embeds[0].title, /LIVE NOW/);

    // RSVP buttons stay active while live; ending closes them.
    assert.equal(posted.edits.at(-1).components[0].components[0].disabled, false);

    // /rivals list shows the live night.
    const list = makeCommandInteraction({ guild, sub: 'list' });
    await service.handleCommand(list);
    const listEmbed = list.replies[0].payload.embeds[0];
    assert.equal(listEmbed.title, '🎮 Rivals Nights');
    assert.match(listEmbed.description, /Rivals Night #1/);
    assert.match(listEmbed.description, /LIVE NOW/);

    // /rivals end ends it.
    const end = makeCommandInteraction({ guild, sub: 'end' });
    await service.handleCommand(end);
    assert.match(end.replies[0].payload.embeds[0].description, /Ended \*\*Rivals Night #1\*\*/);
    assert.equal(event.status, 'ended');
    assert.equal(posted.edits.at(-1).embeds[0].title, '🏁 Rivals Night #1 — ended');
    assert.ok(posted.edits.at(-1).components[0].components.every((b) => b.disabled));

    // Button click after end is rejected.
    const lateClick = makeButtonInteraction(guild, 'rivals_rsvp:1:yes', 'u5');
    await service.handleButton(lateClick);
    assert.match(lateClick.replies[0].payload.embeds[0].description, /already ended/);

    // State persisted across reload.
    const again = new RivalsNight(makeConfig(dataDir));
    again.load();
    assert.equal(again.state.events.length, 1);
    assert.equal(again.state.events[0].status, 'ended');
    assert.deepEqual(again.state.events[0].rsvps, {
      u1: 'yes',
      u2: 'yes',
      u3: 'maybe',
      u4: 'no',
    });
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('cancel pings yes RSVPs and missed events are marked quietly', async () => {
  const dataDir = tempDir();
  const fallbackDataDir = tempDir();
  try {
    const guild = makeGuild();
    const readyClient = makeReadyClient(guild);
    const service = new RivalsNight(makeConfig(dataDir));
    service.load();
    await service.ensureGuildChannels(readyClient);
    const channel = guild.createdChannels[0].channel;

    // Event #1 cancelled after one ✅ RSVP.
    await service.handleCommand(
      makeCommandInteraction({ guild, time: 'in 5m', channel }),
    );
    await service.handleButton(makeButtonInteraction(guild, 'rivals_rsvp:1:yes', 'u1'));
    const cancel = makeCommandInteraction({ guild, sub: 'cancel' });
    await service.handleCommand(cancel);
    assert.match(cancel.replies[0].payload.embeds[0].description, /Cancelled \*\*Rivals Night #1\*\*/);
    const event1 = service.state.events.find((e) => e.id === 1);
    assert.equal(event1.status, 'cancelled');
    const cancelNotice = channel.sentMessages.at(-1).payload;
    assert.equal(cancelNotice.content, '<@u1>');
    assert.deepEqual(cancelNotice.allowedMentions, { parse: [], users: ['u1'] });
    assert.match(cancelNotice.embeds[0].description, /was cancelled by <@host1>/);
    assert.match(channel.messages.cache.get(event1.messageId).edits.at(-1).embeds[0].title, /cancelled/);

    // Event #2: the bot was offline for over 30 minutes -> missed, no LIVE.
    await service.handleCommand(
      makeCommandInteraction({ guild, time: 'in 5m', channel }),
    );
    const event2 = service.state.events.find((e) => e.id === 2);
    event2.startsAt = Date.now() - 2 * 60 * 60_000;
    service.save();
    const beforeMissed = channel.sentMessages.length;
    await service.tick(readyClient);
    assert.equal(event2.status, 'missed');
    assert.equal(channel.sentMessages.length, beforeMissed);
    assert.match(
      channel.messages.cache.get(event2.messageId).edits.at(-1).embeds[0].title,
      /missed/,
    );

    // Missing channel permission falls back to the command channel.
    const fallbackGuild = makeGuild({ canManageChannels: false });
    const general = makeTextChannel('general1', 'general');
    fallbackGuild.channels.cache.set(general.id, general);
    const fallbackService = new RivalsNight(makeConfig(fallbackDataDir));
    fallbackService.load();
    await fallbackService.ensureGuildChannels(makeReadyClient(fallbackGuild));
    assert.equal(fallbackGuild.createdChannels.length, 0);
    const fallbackCommand = makeCommandInteraction({
      guild: fallbackGuild,
      time: 'in 2m',
      channel: general,
    });
    await fallbackService.handleCommand(fallbackCommand);
    const fallbackReply = fallbackCommand.replies[0].payload.embeds[0].description;
    assert.match(fallbackReply, /Scheduled \*\*Rivals Night #1\*\*/);
    assert.match(fallbackReply, /couldn’t create the Rivals Night channel/);
    assert.equal(general.sentMessages.length, 1);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(fallbackDataDir, { recursive: true, force: true });
  }
});

test('deleting the event channel clears the remembered ID', async () => {
  const dataDir = tempDir();
  try {
    const guild = makeGuild();
    const service = new RivalsNight(makeConfig(dataDir));
    service.load();
    await service.ensureGuildChannels(makeReadyClient(guild));
    const channel = guild.createdChannels[0].channel;
    assert.equal(service.state.guilds.g1.channelId, channel.id);
    service.handleChannelDelete({ id: channel.id, guild: { id: 'g1' } });
    assert.equal(service.state.guilds.g1.channelId, '');
    // A renamed/moved channel with a custom name is still reused by ID if found.
    const custom = makeTextChannel('custom1', 'my-rivals-place');
    guild.channels.cache.set(custom.id, custom);
    service.state.guilds.g1.channelId = custom.id;
    const target = await service.resolveGuildEventChannel(guild, { create: true });
    assert.equal(target.channel.id, custom.id);
    assert.equal(guild.createdChannels.length, 1);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
