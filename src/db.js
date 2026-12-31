// The one door to PostgreSQL. Services call q / one / tx; nothing else touches the driver.
// - q(sql, params) -> rows, one(sql, params) -> first row or null.
// - tx(fn): runs fn inside one transaction. Every q / one called while fn runs (also inside other services) goes through
//   that transaction (AsyncLocalStorage), so a service function can be reused inside a bigger transaction unchanged. A nested tx
//   is a SAVEPOINT: when it throws, only its own work is undone and the outer transaction can go on (e.g. after a caught 23505).
//   Savepoints of one level run one at a time: never await, inside a nested tx, a sibling tx started later on the same level (it waits forever).
// - The backend is a pg Pool in the bot, a PGlite instance in tests (useBackend).
const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// makeDb() = one independent database handle (its own backend, transaction context and health flag). The module's own exports are the
// default handle: the main database.
function makeDb() {
  const als = new AsyncLocalStorage();
  let backend = null; // { query(sql, params) -> { rows }, transaction(fn(client)) }
  // Did the last round trip reach the server? A query that fails for a connection reason (not an SQL error) sets it false; a probe
  // every RECHECK_MS then sets it back. isConnected() reads it, so /health and the dashboard see an outage.
  let healthy = false;
  let recheck = null;
  const RECHECK_MS = 15 * 1000;

  function useBackend(b) {
    backend = b;
    healthy = Boolean(b);
  }

  // SQLSTATE codes are 5 characters (class 08 = connection exception, 57P0x = server shutting down); anything else (ECONNRESET, a
  // timeout, "Connection terminated") means the server was not reached.
  function isConnectionError(err) {
    const code = err && typeof err.code === 'string' ? err.code : '';
    if (/^[0-9A-Z]{5}$/.test(code) && !code.startsWith('E')) return code.startsWith('08') || code.startsWith('57P0');
    return true;
  }

  function noteResult(ok) {
    if (ok) {
      healthy = true;
      return;
    }
    healthy = false;
    if (recheck || !backend) return;
    recheck = setInterval(() => {
      if (!backend) return;
      backend.query('select 1', []).then(() => {
        healthy = true;
        clearInterval(recheck);
        recheck = null;
      }, () => {});
    }, RECHECK_MS);
    if (recheck.unref) recheck.unref();
  }

  // pg Pool -> backend. int8 (ids, count(*)) comes back as a JS number: every id and count here fits easily.
  function poolBackend(pool) {
    require('pg').types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
    return {
      pool,
      query: (sql, params) => pool.query(sql, params),
      exec: (sql) => pool.query(sql), // several statements, no parameters
      async transaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('begin');
          const out = await fn(client);
          await client.query('commit');
          return out;
        } catch (err) {
          await client.query('rollback').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      },
      end: () => pool.end(),
    };
  }

  // PGlite (tests) -> backend.
  function pgliteBackend(db) {
    return {
      db,
      query: (sql, params) => db.query(sql, params),
      exec: (sql) => db.exec(sql),
      transaction: (fn) => db.transaction((t) => fn(t)),
      end: () => db.close(),
    };
  }

  function current() {
    const level = als.getStore();
    if (level) return level.client;
    if (!backend) throw new Error('database not connected');
    return backend;
  }

  async function q(sql, params = []) {
    try {
      const rows = (await current().query(sql, params)).rows;
      if (!healthy) noteResult(true);
      return rows;
    } catch (err) {
      if (backend && isConnectionError(err)) noteResult(false);
      throw err;
    }
  }

  async function one(sql, params = []) {
    return (await q(sql, params))[0] || null;
  }

  // One level of a transaction: its client, and the queue its nested savepoints wait in. Savepoints of one level run one after the
  // other (RELEASE of an earlier one would also release a later one started meanwhile); a savepoint's own nested ones get a new level.
  const levelOf = (client) => ({ client, queue: Promise.resolve() });
  let savepoints = 0;

  function tx(fn) {
    const outer = als.getStore();
    if (outer) {
      const run = async () => {
        const name = `sp_${++savepoints}`;
        await outer.client.query(`savepoint ${name}`);
        let out;
        try {
          out = await als.run(levelOf(outer.client), fn);
        } catch (err) {
          try {
            await outer.client.query(`rollback to savepoint ${name}`);
          } catch {
            /* the connection is gone: the outer transaction fails anyway */
          }
          throw err;
        }
        await outer.client.query(`release savepoint ${name}`);
        return out;
      };
      const done = outer.queue.then(run, run);
      outer.queue = done.catch(() => {});
      return done;
    }
    if (!backend) throw new Error('database not connected');
    return backend.transaction((client) => als.run(levelOf(client), fn));
  }

  const UNIQUE_VIOLATION = '23505';
  const isUniqueViolation = (err) => !!err && err.code === UNIQUE_VIOLATION;

  // 24-hex ids for rows whose id rides in Discord customIds (wars, events, gate requests, letters): same shape as the old
  // Mongo ids, so buttons on older messages keep working. 4 bytes of time + 8 random bytes.
  function newId(now = Date.now()) {
    const t = Math.floor(now / 1000).toString(16).padStart(8, '0').slice(-8);
    return t + crypto.randomBytes(8).toString('hex');
  }
  const isId = (id) => typeof id === 'string' && /^[0-9a-f]{24}$/.test(id);

  const SCHEMA_FILE = path.join(__dirname, '..', 'db', 'schema.sql');

  // Creates the tables when the database is empty (a fresh service or a test database). Never alters existing tables: db/schema.sql is
  // the only source of truth, a database made from an older one is recreated, not migrated. The one exception is UPGRADE_SQL: tables
  // added later, created with `if not exists` on a database made from an earlier db/schema.sql (same DDL as there).
  const OLD_SCHEMA_MESSAGE =
    'Cơ sở dữ liệu đang theo schema cũ (không có bảng tk_links): xóa và tạo lại từ db/schema.sql, không chạy bot trên DB này. / ' +
    'The database has the old schema (no tk_links table): drop it and recreate it from db/schema.sql; the bot does not run against it.';

  const UPGRADE_SQL = `create table if not exists war_messages (
  message_id   text primary key,
  guild_id     text not null,
  war_id       char(24) not null,
  channel_id   text not null,
  attempt_at   timestamptz,                -- last failed delete: retried an hour later
  created_at   timestamptz not null default now(),
  foreign key (guild_id, war_id) references war_events (guild_id, id) on delete cascade
);
create index if not exists war_messages_war on war_messages (war_id);`;

  async function ensureSchema() {
    const row = await one("select to_regclass('public.guilds') as t, to_regclass('public.tk_links') as links");
    const c = current();
    const run = (sql) => (c.exec ? c.exec(sql) : c.query(sql));
    if (row && row.t) {
      if (!row.links) throw new Error(OLD_SCHEMA_MESSAGE);
      try {
        await run(UPGRADE_SQL);
      } catch (err) {
        if (!['23505', '42P07'].includes(err.code)) throw err; // another process (an import script) created it at the same moment
      }
      return false;
    }
    await run(fs.readFileSync(SCHEMA_FILE, 'utf8'));
    return true;
  }

  // pg Pool from .env (PG_URL, plus PG_CA for a remote server), checked with one round trip.
  async function connectPg({ max = 5 } = {}) {
    const { pgPool } = require('../config/pg');
    const b = poolBackend(pgPool(max));
    try {
      await b.query('select 1');
    } catch (err) {
      await b.end().catch(() => {}); // a failed attempt must not leave its pool behind (the boot retries until the network is up)
      throw err;
    }
    useBackend(b);
    return b;
  }

  async function disconnectPg() {
    const b = backend;
    backend = null;
    healthy = false;
    if (recheck) clearInterval(recheck);
    recheck = null;
    if (b && b.end) await b.end();
  }

  const ping = () => q('select 1');
  const isConnected = () => !!backend && healthy;


  return { q, one, tx, useBackend, poolBackend, pgliteBackend, connectPg, disconnectPg, ensureSchema, ping, isConnected, newId, isId, isUniqueViolation, UNIQUE_VIOLATION };
}

const main = makeDb();
module.exports = { ...main, makeDb };
