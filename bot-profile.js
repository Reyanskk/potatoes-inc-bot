'use strict';

// Helpers for /bot server profile overrides (per-server avatar and nickname).

const MAX_AVATAR_BYTES = 10 * 1024 * 1024;

function detectAvatarExtension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'png';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function normalizeNickname(value) {
  const nickname = String(value ?? '').trim();
  if (!nickname) return { ok: false, error: 'Nickname cannot be empty.' };
  if (nickname.length > 32) {
    return { ok: false, error: 'Nickname must be 32 characters or fewer.' };
  }
  return { ok: true, nickname };
}

module.exports = {
  MAX_AVATAR_BYTES,
  detectAvatarExtension,
  normalizeNickname,
};
