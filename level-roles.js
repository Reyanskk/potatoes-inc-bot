'use strict';

// Pure helpers for level reward roles. Kept separate from index.js so the
// mapping/selection rules can be unit tested without booting Discord.

function normalizeLevel(value) {
  const level = Number(value);
  return Number.isInteger(level) && level >= 1 && level <= 1000 ? level : null;
}

function mappedLevels(setup) {
  const raw =
    setup && setup.levelRoleIds && typeof setup.levelRoleIds === 'object'
      ? setup.levelRoleIds
      : {};
  const mapped = [];
  for (const [key, roleId] of Object.entries(raw)) {
    const level = normalizeLevel(key);
    if (!level || typeof roleId !== 'string' || !roleId) continue;
    mapped.push({ level, roleId });
  }
  return mapped.sort((a, b) => a.level - b.level || a.roleId.localeCompare(b.roleId));
}

function levelRoleRowList(configRoles = [], setup = {}) {
  const mapped = new Map(mappedLevels(setup).map((entry) => [entry.level, entry.roleId]));
  const configByLevel = new Map();
  for (const entry of Array.isArray(configRoles) ? configRoles : []) {
    const level = normalizeLevel(entry?.level);
    if (level) configByLevel.set(level, entry);
  }
  const levels = [...new Set([...configByLevel.keys(), ...mapped.keys()])].sort(
    (a, b) => a - b,
  );
  return levels.map((level) => ({
    level,
    config: configByLevel.get(level) || null,
    roleId: mapped.get(level) || null,
  }));
}

function rewardRolesForLevel(setup, level) {
  const current = normalizeLevel(level);
  if (!current) return { topRoleId: null, roleIds: [] };
  const eligible = mappedLevels(setup).filter((entry) => entry.level <= current);
  if (!eligible.length) return { topRoleId: null, roleIds: [] };
  const top = eligible.reduce((best, entry) => (entry.level > best.level ? entry : best));
  return {
    topRoleId: top.roleId,
    roleIds: [...new Set(eligible.map((entry) => entry.roleId))],
  };
}

module.exports = {
  normalizeLevel,
  mappedLevels,
  levelRoleRowList,
  rewardRolesForLevel,
};
