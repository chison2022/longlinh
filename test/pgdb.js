// Shared PostgreSQL for tests (not a test file), with db/schema.sql loaded:
//   const { setupDb, resetDb } = require('./pgdb');
//   before(setupDb); beforeEach(resetDb);
// By default one in-memory PGlite per test process: nothing reaches a real server.
// TEST_PG_URL=postgres://... runs the same tests against a real, EMPTY, throwaway server through the bot's own pg Pool backend (its
// tables are truncated before every test). The files share that one database, so run them one at a time:
//   TEST_PG_URL=postgres://u:p@127.0.0.1:5432/scratch node --test --test-concurrency=1 "test/**/*.test.js"
const db = require('../src/db');

let instance = null;

function backend() {
  const url = process.env.TEST_PG_URL;
  if (url) {
    // every table gets truncated: refuse a database whose name does not say it is a throwaway one
    const u = new URL(url);
    const name = u.searchParams.get('database') || u.pathname.slice(1);
    if (!/(^|[_-])(test|scratch)([_-]|$)/i.test(name)) throw new Error(`TEST_PG_URL: database "${name}" is not named test / scratch, refusing to empty it`);
    const { Pool } = require('pg');
    // allowExitOnIdle: the test process may end while the pool still holds idle connections
    return db.poolBackend(new Pool({ connectionString: url, max: 5, allowExitOnIdle: true }));
  }
  const { PGlite, types } = require('@electric-sql/pglite');
  return db.pgliteBackend(new PGlite({ parsers: { [types.INT8]: (v) => (v === null ? null : Number(v)) } }));
}

async function setupDb() {
  if (!instance) {
    instance = backend();
    db.useBackend(instance);
    await db.ensureSchema();
  } else {
    db.useBackend(instance);
  }
  return instance;
}

// Empties every table and restarts the identity counters.
async function resetDb() {
  await setupDb();
  const tables = (await db.q("select tablename from pg_tables where schemaname = 'public'")).map((r) => r.tablename);
  if (tables.length) await instance.exec(`truncate ${tables.join(', ')} restart identity cascade`);
}

module.exports = { setupDb, resetDb };
