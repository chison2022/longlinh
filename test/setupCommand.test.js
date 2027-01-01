// /setup: the permission check comes before the guild's settings row is created.
const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const guildConfigService = require('../src/services/guildConfigService');

const G = '800000000000000077';
let created;
let stored; // what getOrCreateConfig returns (null: the defaults)
guildConfigService.getConfigOrDefault = async (guildId) => guildConfigService.defaultConfig(guildId);
guildConfigService.getOrCreateConfig = async (guildId) => {
  created.push(guildId);
  return stored || guildConfigService.defaultConfig(guildId);
};
const { execute } = require('../src/bot/commands/setup');
const { NO_PERMISSION } = require('../src/bot/interactions/common');

const interactionOf = (perms) => {
  const replies = [];
  return {
    replies,
    i: {
      guildId: G,
      member: { roles: { cache: new Map() } },
      memberPermissions: new PermissionsBitField(perms),
      deferReply: async () => {},
      editReply: async (p) => replies.push(p),
    },
  };
};

beforeEach(() => {
  created = [];
  stored = null;
});

describe('/setup', () => {
  it('a member without the right gets NO_PERMISSION and no settings row is created', async () => {
    const { i, replies } = interactionOf([]);
    await execute(i);
    assert.deepEqual(replies, [NO_PERMISSION]);
    assert.deepEqual(created, []);
  });
  it('a manager gets the settings row (created when missing)', async () => {
    const { i } = interactionOf([PermissionFlagsBits.ManageGuild]);
    await execute(i).catch(() => {}); // drawing the view needs a real guild: it is tested elsewhere, only the order is checked here
    assert.deepEqual(created, [G]);
  });
  it('a server never set up gets the short intro (⚡ Cài nhanh / ✏️ Tự chọn); once ⚡ ran, the full view', async () => {
    let t = interactionOf([PermissionFlagsBits.ManageGuild]);
    await execute(t.i);
    const ids = (reply) => reply.components.flatMap((row) => row.toJSON().components.map((c) => c.custom_id));
    assert.deepEqual(ids(t.replies[0]), ['setup:quick', 'setup:main']);
    stored = { ...guildConfigService.defaultConfig(G), quickSetup: { eligible: true, memberRole: null, schedule: null } };
    t = interactionOf([PermissionFlagsBits.ManageGuild]);
    await execute(t.i).catch(() => {}); // the full view needs a real guild: only "not the intro" is checked
    assert.ok(!t.replies[0] || !ids(t.replies[0]).includes('setup:main'));
  });
});
