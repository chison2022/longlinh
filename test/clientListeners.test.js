const { describe, it, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Client, Events } = require('discord.js');
const { startBot, getClient } = require('../src/bot/client');
const { resolveClassStyles, clearClassStyles } = require('../src/bot/classStyle');
const { ensureMembers, isComplete } = require('../src/bot/memberCache');
const { loadGameNames } = require('../src/bot/gameNames');
const gameRoster = require('../src/services/gameRosterService');
const db = require('../src/db');

// A real discord.js Client, but login() does nothing (no network); events are emitted by hand.
describe('client: class style cache invalidation listeners', () => {
  afterEach(async () => {
    mock.restoreAll();
    clearClassStyles();
    if (getClient()) await getClient().destroy();
  });
  const coll = (arr) => Object.assign([...arr], { filter: (f) => coll(arr.filter(f)), map: (f) => arr.map(f) });
  const guild = (id) => ({ id, roles: { cache: coll([]) }, emojis: { cache: coll([{ id: '7', name: 'tovan', animated: false }]) } });
  const prime = (g) => resolveClassStyles(g, ['Tố Vấn']);
  const cached = (g, before) => resolveClassStyles(g, ['Tố Vấn']) === before;

  it('emoji create/update/delete and role create/delete drop that guild only', async () => {
    mock.method(Client.prototype, 'login', async () => 'x');
    const client = await startBot('t');
    for (const ev of [Events.GuildEmojiCreate, Events.GuildEmojiUpdate, Events.GuildEmojiDelete, Events.GuildRoleCreate, Events.GuildRoleDelete]) {
      const g = guild('G-' + ev);
      const other = guild('O-' + ev);
      const a = prime(g);
      const b = prime(other);
      const arg = { guild: { id: g.id } };
      if (ev === Events.GuildEmojiUpdate) client.emit(ev, { guild: { id: g.id } }, arg);
      else client.emit(ev, arg);
      assert.equal(cached(g, a), false, ev);
      assert.equal(cached(other, b), true, ev + ' other guild untouched');
    }
  });
  it('leaving a guild drops its cached styles and its member-cache flag', async () => {
    mock.method(Client.prototype, 'login', async () => 'x');
    const client = await startBot('t');
    const g = { ...guild('GD'), memberCount: 0, members: { cache: new Map(), fetch: async () => new Map() } };
    const other = guild('GO');
    const a = prime(g);
    const b = prime(other);
    await ensureMembers(g);
    assert.equal(isComplete(g), true);
    client.emit(Events.GuildDelete, { id: 'GD' });
    assert.equal(cached(g, a), false);
    assert.equal(cached(other, b), true);
    assert.equal(isComplete(g), false);
  });
  it('leaving a guild drops its cached game names', async () => {
    mock.method(Client.prototype, 'login', async () => 'x');
    mock.method(db, 'isConnected', () => true);
    const latest = mock.method(gameRoster, 'latest', async () => null);
    const client = await startBot('t');
    const g = { id: 'GN', members: { cache: new Map() } };
    await loadGameNames(g);
    await loadGameNames(g);
    assert.equal(latest.mock.callCount(), 1, 'the second load is a cache hit');
    client.emit(Events.GuildDelete, { id: 'GN' });
    await loadGameNames(g);
    assert.equal(latest.mock.callCount(), 2, 'after leaving, the next load reads the DB again');
  });
  it('roleUpdate (old, new) uses the NEW role guild id', async () => {
    mock.method(Client.prototype, 'login', async () => 'x');
    const client = await startBot('t');
    const g = guild('GU');
    const a = prime(g);
    client.emit(Events.GuildRoleUpdate, { guild: { id: 'other' } }, { guild: { id: 'GU' } });
    assert.equal(cached(g, a), false);
  });
  it('an event without a guild is a no-op (does not clear other guilds)', async () => {
    mock.method(Client.prototype, 'login', async () => 'x');
    const client = await startBot('t');
    const g = guild('GN');
    const a = prime(g);
    client.emit(Events.GuildEmojiCreate, {});
    assert.equal(cached(g, a), true);
  });
});
