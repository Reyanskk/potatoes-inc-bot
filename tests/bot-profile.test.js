'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_AVATAR_BYTES,
  detectAvatarExtension,
  normalizeNickname,
} = require('../bot-profile');

test('detectAvatarExtension recognizes PNG, JPG and WEBP signatures', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(detectAvatarExtension(png), 'png');

  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(detectAvatarExtension(jpg), 'jpg');

  const webp = Buffer.concat([
    Buffer.from('RIFF', 'ascii'),
    Buffer.from([0x24, 0x00, 0x00, 0x00]),
    Buffer.from('WEBP', 'ascii'),
    Buffer.from([0x00, 0x00, 0x00, 0x00]),
  ]);
  assert.equal(detectAvatarExtension(webp), 'webp');

  const gif = Buffer.from('GIF89a000000', 'ascii');
  assert.equal(detectAvatarExtension(gif), null);
  assert.equal(detectAvatarExtension(Buffer.alloc(0)), null);
  assert.equal(detectAvatarExtension(null), null);
});

test('normalizeNickname trims and validates 1–32 characters', () => {
  assert.deepEqual(normalizeNickname('  Community Bot  '), {
    ok: true,
    nickname: 'Community Bot',
  });
  assert.deepEqual(normalizeNickname('A'), { ok: true, nickname: 'A' });
  assert.equal(normalizeNickname('   ').ok, false);
  assert.equal(normalizeNickname('').ok, false);
  assert.equal(normalizeNickname('x'.repeat(32)).ok, true);
  assert.equal(normalizeNickname('x'.repeat(33)).ok, false);
});

test('avatar size limit is 10 MB', () => {
  assert.equal(MAX_AVATAR_BYTES, 10 * 1024 * 1024);
});
