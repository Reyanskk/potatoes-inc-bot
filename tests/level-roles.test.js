'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config');
const {
  normalizeLevel,
  mappedLevels,
  levelRoleRowList,
  rewardRolesForLevel,
} = require('../level-roles');

test('config levelRoles defines unique expanded reward tiers', () => {
  const levels = config.levelRoles.map((entry) => entry.level);
  assert.ok(levels.length >= 10, 'should include more than the original 5 tiers');
  assert.equal(new Set(levels).size, levels.length, 'levels should be unique');
  assert.ok(levels.includes(5));
  assert.ok(levels.includes(10));
  assert.ok(levels.includes(50));
  assert.ok(levels.includes(100));
  for (const entry of config.levelRoles) {
    assert.ok(normalizeLevel(entry.level), `invalid level ${entry.level}`);
    assert.ok(entry.name && typeof entry.name === 'string');
    assert.equal(typeof entry.color, 'number');
  }
});

test('normalizeLevel accepts only integers 1–1000', () => {
  assert.equal(normalizeLevel(5), 5);
  assert.equal(normalizeLevel('25'), 25);
  assert.equal(normalizeLevel(0), null);
  assert.equal(normalizeLevel(-3), null);
  assert.equal(normalizeLevel(1001), null);
  assert.equal(normalizeLevel(5.5), null);
  assert.equal(normalizeLevel('abc'), null);
  assert.equal(normalizeLevel(null), null);
});

test('mappedLevels parses saved mappings, sorts them, and ignores junk', () => {
  const setup = {
    levelRoleIds: {
      20: 'role-20',
      '5': 'role-5',
      bad: 'role-bad',
      0: 'role-zero',
      10: '',
      15: 'role-15',
    },
  };
  assert.deepEqual(mappedLevels(setup), [
    { level: 5, roleId: 'role-5' },
    { level: 15, roleId: 'role-15' },
    { level: 20, roleId: 'role-20' },
  ]);
  assert.deepEqual(mappedLevels({}), []);
  assert.deepEqual(mappedLevels(null), []);
});

test('levelRoleRowList merges configured levels with custom mappings', () => {
  const configRoles = [
    { level: 5, name: 'Level 5' },
    { level: 10, name: 'Level 10' },
  ];
  const setup = { levelRoleIds: { 5: 'role-5', 42: 'role-42' } };
  assert.deepEqual(levelRoleRowList(configRoles, setup), [
    { level: 5, config: configRoles[0], roleId: 'role-5' },
    { level: 10, config: configRoles[1], roleId: null },
    { level: 42, config: null, roleId: 'role-42' },
  ]);
});

test('rewardRolesForLevel picks the highest earned reward and dedupes role IDs', () => {
  const setup = {
    levelRoleIds: {
      5: 'role-5',
      10: 'role-10',
      20: 'role-20',
      30: 'role-30',
    },
  };

  assert.deepEqual(rewardRolesForLevel(setup, 1), { topRoleId: null, roleIds: [] });
  assert.deepEqual(rewardRolesForLevel(setup, 5), {
    topRoleId: 'role-5',
    roleIds: ['role-5'],
  });
  assert.deepEqual(rewardRolesForLevel(setup, 12), {
    topRoleId: 'role-10',
    roleIds: ['role-5', 'role-10'],
  });
  assert.deepEqual(rewardRolesForLevel(setup, 50), {
    topRoleId: 'role-30',
    roleIds: ['role-5', 'role-10', 'role-20', 'role-30'],
  });
  assert.deepEqual(
    rewardRolesForLevel({ levelRoleIds: { 5: 'same', 10: 'same' } }, 10),
    { topRoleId: 'same', roleIds: ['same'] },
  );
});
