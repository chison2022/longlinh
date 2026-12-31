// war_messages on an in-memory PostgreSQL (test/pgdb.js): what the scheduler deletes from Discord once a war is done.
const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const db = require('../src/db');
const { setupDb, resetDb } = require('./pgdb');
const w = require('../src/services/warService');

const G = '800000000000000001';
const START = new Date('2026-10-10T13:00:00Z');
const NOW = new Date('2026-10-11T13:00:00Z');
let ev;

before(setupDb);
beforeEach(async () => {
  await resetDb();
  await db.q('insert into guilds (id) values ($1)', [G]);
  ev = await w.createEvent({ guildId: G, title: 'Bang chiến', startAt: START, deadlineAt: START });
});

const tracked = async () => (await db.q('select message_id, channel_id, attempt_at from war_messages order by message_id')).map((r) => r.message_id);

describe('war_messages', () => {
  it('trackMessage stores a message once; an unknown war is logged, not thrown', async () => {
    assert.equal(await w.trackMessage(ev, 'chan', 'm1'), true);
    assert.equal(await w.trackMessage(ev, 'chan', 'm1'), true, 'same message again: no error, no second row');
    assert.deepEqual(await tracked(), ['m1']);
    const err = mock.method(console, 'error', () => {});
    try {
      assert.equal(await w.trackMessage({ _id: '0'.repeat(24), guildId: G }, 'chan', 'm2'), false);
      assert.equal(err.mock.callCount(), 1);
    } finally {
      err.mock.restore();
    }
    assert.deepEqual(await tracked(), ['m1']);
  });

  it('retireDoneCards moves only done cards into war_messages and clears message_id; a second run moves nothing', async () => {
    await w.setMessage(ev._id, 'chan', 'card1');
    const open = await w.createEvent({ guildId: G, title: 'open', startAt: new Date('2026-10-17T13:00:00Z'), deadlineAt: new Date('2026-10-17T13:00:00Z') });
    await w.setMessage(open._id, 'chan', 'card2');
    assert.deepEqual(await w.retireDoneCards(), [], 'nothing done yet');
    await w.markDone(ev._id);
    assert.deepEqual(await w.retireDoneCards(open._id), [], 'only the war asked for');
    assert.deepEqual(await w.retireDoneCards(), [String(ev._id)]);
    assert.equal((await w.getEvent(ev._id)).messageId, null);
    assert.equal((await w.getEvent(open._id)).messageId, 'card2', 'the open war keeps its card');
    assert.deepEqual(await tracked(), ['card1']);
    assert.deepEqual(await w.retireDoneCards(), []);
  });

  it('listCleanup lists messages of done wars only: never tried first, then the oldest failure; a recent failure waits', async () => {
    const open = await w.createEvent({ guildId: G, title: 'open', startAt: new Date('2026-10-17T13:00:00Z'), deadlineAt: new Date('2026-10-17T13:00:00Z') });
    await w.trackMessage(open, 'chan', 'other');
    for (const id of ['a', 'b', 'c']) await w.trackMessage(ev, 'chan', id);
    assert.deepEqual(await w.listCleanup(5, NOW), [], 'the war is not done');
    await w.markDone(ev._id);
    const hourAgo = new Date(NOW.getTime() - 3600e3);
    await w.markCleanupFailed('a', new Date(hourAgo.getTime() - 60e3)); // failed long ago: may go again
    await w.markCleanupFailed('b', new Date(NOW.getTime() - 60e3)); // failed a minute ago: waits
    const rows = await w.listCleanup(5, hourAgo);
    assert.deepEqual(rows.map((r) => r.messageId), ['c', 'a']);
    assert.deepEqual(rows[0], { _id: 'c', messageId: 'c', channelId: 'chan', warId: String(ev._id), guildId: G, attemptAt: null, startAt: START });
    assert.deepEqual(rows[1].attemptAt, new Date(hourAgo.getTime() - 60e3), 'the last failure, for the give-up rule');
    assert.deepEqual((await w.listCleanup(1, hourAgo)).map((r) => r.messageId), ['c'], 'the limit holds');
    await w.forgetMessage('c');
    assert.deepEqual(await tracked(), ['a', 'b', 'other']);
  });

  it('more failing messages than the limit never block a deletable one (each failure goes to the back)', async () => {
    await w.markDone(ev._id);
    for (let i = 0; i < 6; i++) await w.trackMessage(ev, 'chan', `bad${i}`);
    let at = NOW.getTime();
    for (let round = 0; round < 2; round++) {
      for (const r of await w.listCleanup(5, new Date(at))) await w.markCleanupFailed(r.messageId, new Date(at - 1000)); // all fail
      at += 1;
    }
    await w.trackMessage(ev, 'chan', 'good');
    assert.ok((await w.listCleanup(5, new Date(at))).some((r) => r.messageId === 'good'));
  });

  it('a deleted war takes its tracked messages with it', async () => {
    await w.trackMessage(ev, 'chan', 'm1');
    await w.deleteEvent(ev._id);
    assert.deepEqual(await tracked(), []);
  });
});

describe('ensureSchema upgrade', () => {
  it('adds war_messages to a database made from the schema before it, and runs again without error', async () => {
    const pg = new PGlite();
    const other = db.makeDb();
    other.useBackend(other.pgliteBackend(pg));
    try {
      const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
      const before = sql.replace(/create table war_messages \([\s\S]*?\);\s*create index war_messages_war[^;]*;/, '');
      assert.notEqual(before, sql, 'the war_messages block was found');
      await pg.exec(before);
      assert.equal((await other.one("select to_regclass('public.war_messages') as t")).t, null);
      assert.equal(await other.ensureSchema(), false);
      assert.equal((await other.one("select to_regclass('public.war_messages') as t")).t, 'war_messages');
      assert.equal(await other.ensureSchema(), false, 'idempotent');
    } finally {
      await pg.close();
    }
  });
});
