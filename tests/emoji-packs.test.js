'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PermissionFlagsBits } = require('discord.js');
const {
  EMOJI_PACKS,
  PACK_EMOJIS,
  MAX_EMOJI_BYTES,
  validateManifest,
  ensureGuildPackEmojis,
  ensureEmojiPacks,
} = require('../emoji-packs');

function silentLogger() {
  const lines = { log: [], warn: [] };
  return {
    lines,
    log: (...args) => lines.log.push(args.join(' ')),
    warn: (...args) => lines.warn.push(args.join(' ')),
  };
}

function makeEmojiGuild({ existing = [], canManage = true, failNames = {} } = {}) {
  const emojis = new Map(existing.map((name, i) => [`e${i + 1}`, { id: `e${i + 1}`, name }]));
  const created = [];
  const guild = {
    id: 'g1',
    name: 'Test Server',
    created,
    emojis: {
      cache: emojis,
      async fetch() {
        return emojis;
      },
      async create(options) {
        if (failNames[options.name]) throw new Error(failNames[options.name]);
        const emoji = { id: `new${created.length + 1}`, name: options.name };
        created.push(options);
        emojis.set(emoji.id, emoji);
        return emoji;
      },
    },
    members: {
      me: {
        permissions: {
          has: (flag) => canManage && flag === PermissionFlagsBits.ManageGuildExpressions,
        },
      },
    },
  };
  return guild;
}

test('bundled emoji manifest is valid: names, files, PNG, <= 256 KB', () => {
  assert.deepEqual(validateManifest(), []);
  assert.equal(PACK_EMOJIS.length, 53);
  assert.equal(EMOJI_PACKS.length, 5);

  const names = PACK_EMOJIS.map((emoji) => emoji.name);
  assert.equal(new Set(names).size, names.length);
  for (const expected of [
    'pepehaha',
    'sad_sponge',
    'pepe_angry',
    'wtf',
    'goofysleep',
    'manface',
    'skibidi_roblox',
    'rivals_onyx',
    'rivals_silver',
    'rivals_nemesis',
    'rivals_bronze',
    'rivals_gold',
    'rivals_diamond',
    'rivals_platinum',
    'check_no',
    'check_yes',
    'kittenpray',
    'thumbsupcat',
    'mlemcat',
    'drollingcat',
    'sadcat_thumbsup',
    'aliencat',
    'sad_cat',
    'confused_cat',
    'sillycatface',
    'kitty',
    'angycat',
    'cat_cry',
    'justalittle',
    'pepeme',
    'pepeeww',
    'pepewtf',
    'boomer',
    'cool',
    'pepeno',
    'pepeyes',
    'pepecool',
    'pepesalute',
    'pepefu',
    'pepefu2',
    'pepewdym',
    'pepe_knife',
    'pepe_dislike',
    'pepe_star',
    'pepe_joke',
    'pepe_cry',
    'pepeheart',
    'pepe_drink',
    'pepegenius',
    'pepehmmcoffee',
    'hart',
    'pepemiami',
    'pepebless',
  ]) {
    assert.ok(names.includes(expected), `${expected} should be bundled`);
  }

  for (const emoji of PACK_EMOJIS) {
    const data = fs.readFileSync(emoji.path);
    assert.ok(data.length > 0 && data.length <= MAX_EMOJI_BYTES, `${emoji.name} size`);
    assert.deepEqual(
      [...data.subarray(0, 4)],
      [0x89, 0x50, 0x4e, 0x47],
      `${emoji.name} should be a PNG`,
    );
  }
});

test('ensureGuildPackEmojis uploads only missing emojis and is idempotent', async () => {
  const logger = silentLogger();
  const guild = makeEmojiGuild({ existing: ['pepehaha', 'rivals_gold'] });

  const first = await ensureGuildPackEmojis(guild, { logger });
  assert.equal(first.total, 53);
  assert.equal(first.added.length, 51);
  assert.deepEqual(first.skipped.sort(), ['pepehaha', 'rivals_gold']);
  assert.deepEqual(first.failed, []);
  assert.equal(first.missingPermission, false);
  assert.equal(guild.created.length, 51);

  const createdNames = guild.created.map((entry) => entry.name);
  assert.ok(!createdNames.includes('pepehaha'));
  assert.ok(!createdNames.includes('rivals_gold'));
  assert.ok(createdNames.includes('check_no'));
  assert.ok(createdNames.includes('check_yes'));
  assert.ok(createdNames.includes('kitty'));
  assert.ok(createdNames.includes('pepebless'));
  assert.ok(createdNames.includes('rivals_onyx'));
  for (const entry of guild.created) {
    assert.ok(Buffer.isBuffer(entry.attachment), 'attachment should be a Buffer');
    assert.match(entry.reason, /^Bundled emoji pack: /);
  }

  const second = await ensureGuildPackEmojis(guild, { logger });
  assert.equal(second.added.length, 0);
  assert.equal(second.skipped.length, 53);
  assert.equal(guild.created.length, 51);
});

test('ensureGuildPackEmojis reports missing Manage Expressions permission', async () => {
  const logger = silentLogger();
  const guild = makeEmojiGuild({ canManage: false });
  const summary = await ensureGuildPackEmojis(guild, { logger });
  assert.equal(summary.missingPermission, true);
  assert.equal(summary.added.length, 0);
  assert.equal(guild.created.length, 0);
});

test('ensureGuildPackEmojis continues after per-emoji failures and stops at slot limit', async () => {
  const logger = silentLogger();
  const flaky = makeEmojiGuild({ failNames: { wtf: 'Unknown emoji image' } });
  const flakySummary = await ensureGuildPackEmojis(flaky, { logger });
  assert.equal(flakySummary.added.length, 52);
  assert.deepEqual(flakySummary.failed, [{ name: 'wtf', error: 'Unknown emoji image' }]);
  assert.ok(logger.lines.warn.some((line) => line.includes(':wtf:')));

  const full = makeEmojiGuild({
    failNames: { pepehaha: 'Maximum number of emojis reached (50)' },
  });
  full.id = 'g1';
  const fullSummary = await ensureEmojiPacks(
    { guilds: { cache: new Map([['g1', full]]) } },
    { emojiPacks: { enabled: true, guildId: 'g1' } },
    { logger },
  );
  assert.equal(fullSummary.guilds[0].limitReached, true);
  assert.equal(fullSummary.guilds[0].added.length, 0);
  assert.equal(fullSummary.guilds[0].failed.length, 53);
  assert.equal(full.created.length, 0);
  assert.ok(
    logger.lines.warn.some(
      (line) =>
        line.includes('still pending:') &&
        line.includes(':pepehaha:') &&
        line.includes('Level 1 = 100 slots'),
    ),
  );
});

test('ensureEmojiPacks respects the enabled flag and guild filter', async () => {
  const logger = silentLogger();
  const guildA = makeEmojiGuild();
  guildA.id = 'g1';
  const guildB = makeEmojiGuild();
  guildB.id = 'g2';
  const readyClient = { guilds: { cache: new Map([['g1', guildA], ['g2', guildB]]) } };

  const disabled = await ensureEmojiPacks(
    readyClient,
    { emojiPacks: { enabled: false, guildId: 'g1' } },
    { logger },
  );
  assert.equal(disabled.enabled, false);
  assert.equal(guildA.created.length, 0);
  assert.equal(guildB.created.length, 0);

  const scoped = await ensureEmojiPacks(
    readyClient,
    { emojiPacks: { enabled: true, guildId: 'g1' } },
    { logger },
  );
  assert.equal(scoped.guilds.length, 1);
  assert.equal(scoped.guilds[0].guildId, 'g1');
  assert.equal(scoped.guilds[0].added.length, 53);
  assert.equal(guildA.created.length, 53);
  assert.equal(guildB.created.length, 0);
  assert.ok(logger.lines.log.some((line) => line.includes('added 53 emoji(s) to Test Server')));

  const again = await ensureEmojiPacks(
    readyClient,
    { emojiPacks: { enabled: true, guildId: 'g1' } },
    { logger },
  );
  assert.equal(again.guilds[0].added.length, 0);
  assert.ok(logger.lines.log.some((line) => line.includes('all 53 emojis already present')));
});
