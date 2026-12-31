const test = require('node:test');
const assert = require('node:assert/strict');
const { setupDb, resetDb } = require('./pgdb');
const db = require('../src/db');

test.before(setupDb);
test.beforeEach(resetDb);

test('pgdb: schema loaded, tx rolls back on error, nested q joins the transaction', async () => {
  await db.q("insert into guilds (id) values ('g1')");
  await assert.rejects(db.tx(async () => {
    await db.q("insert into guilds (id) values ('g2')");
    throw new Error('boom');
  }));
  assert.deepEqual((await db.q('select id from guilds order by id')).map((r) => r.id), ['g1']);
  assert.ok(db.isId(db.newId()));
});

test('a nested tx is a savepoint: its failure undoes only its own work, and the outer transaction goes on', async () => {
  await db.tx(async () => {
    await db.q("insert into guilds (id) values ('g1')");
    await assert.rejects(db.tx(async () => {
      await db.q("insert into guilds (id) values ('g2')");
      await db.q("insert into guilds (id) values ('g1')"); // 23505: before savepoints this aborted the whole transaction
    }), (err) => db.isUniqueViolation(err));
    await db.q("insert into guilds (id) values ('g3')"); // still usable
    assert.equal(await db.tx(async () => db.one("select id from guilds where id = 'g3'").then((r) => r.id)), 'g3', 'a nested tx that succeeds is kept');
  });
  assert.deepEqual((await db.q('select id from guilds order by id')).map((r) => r.id), ['g1', 'g3']);
});

test('nested savepoints started side by side run one after the other', async () => {
  await db.tx(async () => {
    const results = await Promise.allSettled([
      db.tx(async () => db.q("insert into guilds (id) values ('a')")),
      db.tx(async () => {
        await db.q("insert into guilds (id) values ('b')");
        throw new Error('undo b');
      }),
      db.tx(async () => db.tx(async () => db.q("insert into guilds (id) values ('c')"))),
    ]);
    assert.deepEqual(results.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  });
  assert.deepEqual((await db.q('select id from guilds order by id')).map((r) => r.id), ['a', 'c']);
});
