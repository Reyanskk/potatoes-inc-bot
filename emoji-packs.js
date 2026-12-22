'use strict';

// Bundled custom emoji packs (from emoji.gg) that are added to the Discord
// server once the bot has the Manage Expressions permission. The images live
// in assets/emojis/ so startup does not depend on emoji.gg being reachable.
// Existing emojis with the same name are never duplicated or overwritten.

const fs = require('fs');
const path = require('path');
const { PermissionFlagsBits } = require('discord.js');

const EMOJI_DIR = path.join(__dirname, 'assets', 'emojis');
const MAX_EMOJI_BYTES = 256 * 1024;
const EMOJI_NAME_RE = /^[a-z0-9_]{2,32}$/;

const EMOJI_PACKS = [
  {
    id: 'goofy-dc-emojis',
    title: 'Goofy DC Emojis',
    source: 'https://emoji.gg/pack/5978-goofy-dc-emojis',
    emojis: [
      { name: 'pepehaha', file: 'pepehaha.png' },
      { name: 'sad_sponge', file: 'sad_sponge.png' },
      { name: 'pepe_angry', file: 'pepe_angry.png' },
      { name: 'wtf', file: 'wtf.png' },
      { name: 'goofysleep', file: 'goofysleep.png' },
      { name: 'manface', file: 'manface.png' },
      { name: 'skibidi_roblox', file: 'skibidi_roblox.png' },
    ],
  },
  {
    id: 'roblox-rivals-ranks',
    title: 'Roblox Rivals Ranks',
    source: 'https://emoji.gg/pack/73416-roblox-rivals-ranks',
    emojis: [
      { name: 'rivals_onyx', file: 'rivals_onyx.png' },
      { name: 'rivals_silver', file: 'rivals_silver.png' },
      { name: 'rivals_nemesis', file: 'rivals_nemesis.png' },
      { name: 'rivals_bronze', file: 'rivals_bronze.png' },
      { name: 'rivals_gold', file: 'rivals_gold.png' },
      { name: 'rivals_diamond', file: 'rivals_diamond.png' },
      { name: 'rivals_platinum', file: 'rivals_platinum.png' },
    ],
  },
  {
    id: 'extra-emojis',
    title: 'Extra Emojis',
    source: 'https://emoji.gg/emoji/2647-check-no',
    emojis: [
      { name: 'check_no', file: 'check_no.png' },
      { name: 'check_yes', file: 'check_yes.png' },
    ],
  },
  {
    id: 'cat-memes',
    title: 'Cat Memes',
    source: 'https://emoji.gg/pack/364889-cat-memes',
    emojis: [
      { name: 'kittenpray', file: 'kittenpray.png' },
      { name: 'thumbsupcat', file: 'thumbsupcat.png' },
      { name: 'mlemcat', file: 'mlemcat.png' },
      { name: 'drollingcat', file: 'drollingcat.png' },
      { name: 'sadcat_thumbsup', file: 'sadcat_thumbsup.png' },
      { name: 'aliencat', file: 'aliencat.png' },
      { name: 'sad_cat', file: 'sad_cat.png' },
      { name: 'confused_cat', file: 'confused_cat.png' },
      { name: 'sillycatface', file: 'sillycatface.png' },
      { name: 'kitty', file: 'kitty.png' },
      { name: 'angycat', file: 'angycat.png' },
      { name: 'cat_cry', file: 'cat_cry.png' },
    ],
  },
  {
    id: 'premium-pepe-collection-vol-2',
    title: 'Premium Pepe Collection Vol 2',
    source: 'https://emoji.gg/pack/566320-premium-pepe-collection-vol-2',
    emojis: [
      { name: 'justalittle', file: 'justalittle.png' },
      { name: 'pepeme', file: 'pepeme.png' },
      { name: 'pepeeww', file: 'pepeeww.png' },
      { name: 'pepewtf', file: 'pepewtf.png' },
      { name: 'boomer', file: 'boomer.png' },
      { name: 'cool', file: 'cool.png' },
      { name: 'pepeno', file: 'pepeno.png' },
      { name: 'pepeyes', file: 'pepeyes.png' },
      { name: 'pepecool', file: 'pepecool.png' },
      { name: 'pepesalute', file: 'pepesalute.png' },
      { name: 'pepefu', file: 'pepefu.png' },
      { name: 'pepefu2', file: 'pepefu2.png' },
      { name: 'pepewdym', file: 'pepewdym.png' },
      { name: 'pepe_knife', file: 'pepe_knife.png' },
      { name: 'pepe_dislike', file: 'pepe_dislike.png' },
      { name: 'pepe_star', file: 'pepe_star.png' },
      { name: 'pepe_joke', file: 'pepe_joke.png' },
      { name: 'pepe_cry', file: 'pepe_cry.png' },
      { name: 'pepeheart', file: 'pepeheart.png' },
      { name: 'pepe_drink', file: 'pepe_drink.png' },
      { name: 'pepegenius', file: 'pepegenius.png' },
      { name: 'pepehmmcoffee', file: 'pepehmmcoffee.png' },
      { name: 'hart', file: 'hart.png' },
      { name: 'pepemiami', file: 'pepemiami.png' },
      { name: 'pepebless', file: 'pepebless.png' },
    ],
  },
];

const PACK_EMOJIS = EMOJI_PACKS.flatMap((pack) =>
  pack.emojis.map((emoji) => ({
    ...emoji,
    pack: pack.id,
    packTitle: pack.title,
    path: path.join(EMOJI_DIR, emoji.file),
  })),
);

function existingEmojiNames(guild) {
  const names = new Set();
  const cache = guild?.emojis?.cache;
  if (cache && typeof cache.values === 'function') {
    for (const emoji of cache.values()) {
      if (emoji?.name) names.add(emoji.name);
    }
  }
  return names;
}

async function fetchExistingEmojiNames(guild) {
  const names = existingEmojiNames(guild);
  if (names.size > 0) return names;
  if (typeof guild?.emojis?.fetch === 'function') {
    const fetched = await guild.emojis.fetch().catch(() => null);
    if (fetched && typeof fetched.values === 'function') {
      for (const emoji of fetched.values()) {
        if (emoji?.name) names.add(emoji.name);
      }
    }
  }
  return names;
}

function hasManageExpressions(guild) {
  const perms = guild?.members?.me?.permissions;
  if (!perms || typeof perms.has !== 'function') return true;
  return perms.has(PermissionFlagsBits.ManageGuildExpressions);
}

function validateManifest() {
  const problems = [];
  const seen = new Set();
  for (const emoji of PACK_EMOJIS) {
    if (!EMOJI_NAME_RE.test(emoji.name)) {
      problems.push(`${emoji.name}: invalid Discord emoji name`);
    }
    if (seen.has(emoji.name)) problems.push(`${emoji.name}: duplicate name`);
    seen.add(emoji.name);
    let stat;
    try {
      stat = fs.statSync(emoji.path);
    } catch {
      problems.push(`${emoji.name}: missing file ${emoji.file}`);
      continue;
    }
    if (!stat.isFile() || stat.size === 0) {
      problems.push(`${emoji.name}: empty file ${emoji.file}`);
    }
    if (stat.size > MAX_EMOJI_BYTES) {
      problems.push(`${emoji.name}: ${stat.size} bytes exceeds 256 KB`);
    }
  }
  return problems;
}

// Adds any missing bundled emojis to one guild. Returns a summary so startup
// logs (and tests) can report exactly what happened.
async function ensureGuildPackEmojis(guild, { logger = console, delayMs = 0 } = {}) {
  const summary = {
    guildId: guild?.id || '',
    guildName: guild?.name || '',
    total: PACK_EMOJIS.length,
    added: [],
    skipped: [],
    failed: [],
    missingPermission: false,
    limitReached: false,
  };
  if (!guild) return summary;

  if (!hasManageExpressions(guild)) {
    summary.missingPermission = true;
    return summary;
  }

  const existing = await fetchExistingEmojiNames(guild);
  for (const emoji of PACK_EMOJIS) {
    if (existing.has(emoji.name)) {
      summary.skipped.push(emoji.name);
      continue;
    }
    if (summary.limitReached) {
      summary.failed.push({ name: emoji.name, error: 'server emoji limit reached' });
      continue;
    }
    try {
      const attachment = fs.readFileSync(emoji.path);
      if (typeof guild.emojis?.create !== 'function') {
        throw new Error('emoji manager unavailable');
      }
      await guild.emojis.create({
        attachment,
        name: emoji.name,
        reason: `Bundled emoji pack: ${emoji.packTitle}`,
      });
      existing.add(emoji.name);
      summary.added.push(emoji.name);
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    } catch (error) {
      const message = String(error?.message || error);
      summary.failed.push({ name: emoji.name, error: message });
      if (/maximum number of.*emoji|emoji limit|too many emojis/i.test(message)) {
        summary.limitReached = true;
      } else if (logger && typeof logger.warn === 'function') {
        logger.warn(`Emoji pack: could not add :${emoji.name}: — ${message}`);
      }
    }
  }
  return summary;
}

function selectTargetGuilds(client, guildIdFilter) {
  const cache = client?.guilds?.cache;
  if (!cache) return [];
  if (guildIdFilter) {
    const guild = cache.get(guildIdFilter);
    return guild ? [guild] : [];
  }
  return typeof cache.values === 'function' ? [...cache.values()] : [];
}

async function ensureEmojiPacks(readyClient, config = {}, { logger = console } = {}) {
  const settings = config.emojiPacks || {};
  if (settings.enabled === false) {
    return { enabled: false, guilds: [] };
  }
  const guilds = selectTargetGuilds(readyClient, String(settings.guildId || '').trim());
  const results = [];
  for (const guild of guilds) {
    try {
      const summary = await ensureGuildPackEmojis(guild, { logger });
      results.push(summary);
      const name = summary.guildName || summary.guildId;
      if (summary.missingPermission) {
        logger.warn(
          `Emoji packs: missing **Manage Expressions** permission in ${name} — re-invite the bot with the updated invite link to add the ${summary.total} bundled emojis.`,
        );
      } else if (summary.added.length) {
        logger.log(
          `Emoji packs: added ${summary.added.length} emoji(s) to ${name} (${summary.added
            .map((emoji) => `:${emoji}:`)
            .join(' ')}).`,
        );
      } else if (!summary.failed.length) {
        logger.log(
          `Emoji packs: all ${summary.total} emojis already present in ${name}.`,
        );
      }
      if (summary.failed.length && !summary.limitReached) {
        logger.warn(
          `Emoji packs: ${summary.failed.length} emoji(s) could not be added in ${name}.`,
        );
      }
      if (summary.limitReached) {
        const pending = summary.failed
          .filter(
            (entry) =>
              entry.error === 'server emoji limit reached' ||
              /maximum number of.*emoji|emoji limit|too many emojis/i.test(entry.error),
          )
          .map((entry) => `:${entry.name}:`);
        logger.warn(
          `Emoji packs: ${name} reached its emoji slot limit — added ${summary.added.length}; still pending: ${
            pending.join(' ') || 'none'
          }. Delete some emojis or boost the server (Level 1 = 100 slots), then restart to add the rest.`,
        );
      }
    } catch (error) {
      logger.warn(`Emoji packs failed for ${guild?.name || guild?.id}:`, error.message);
    }
  }
  return { enabled: true, guilds: results };
}

module.exports = {
  EMOJI_PACKS,
  PACK_EMOJIS,
  MAX_EMOJI_BYTES,
  EMOJI_NAME_RE,
  existingEmojiNames,
  hasManageExpressions,
  validateManifest,
  ensureGuildPackEmojis,
  ensureEmojiPacks,
};
