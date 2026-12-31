const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { pgOptions, needsCa } = require('../config/pg');

describe('config/pg pgOptions', () => {
  it('a remote server needs a CA', () => {
    const env = { PG_URL: 'postgres://u:p@db.example.com:5432/longlinh?sslmode=require' };
    assert.equal(needsCa(env), true);
    assert.throws(() => pgOptions(env), /PG_CA is missing/);
  });
  it('a remote server is reached over TLS checked against PG_CA_PEM, and sslmode is dropped from the URL', () => {
    const o = pgOptions({ PG_URL: 'postgres://u:p@db.example.com:5432/longlinh?sslmode=require', PG_CA_PEM: 'A\\nB' });
    assert.deepEqual(o.ssl, { ca: 'A\nB', rejectUnauthorized: true });
    assert.ok(!o.connectionString.includes('sslmode'));
  });
  it('a server on this machine needs no CA and is reached without TLS', () => {
    for (const url of ['postgres://u:p@localhost:5432/longlinh', 'postgres://u:p@127.0.0.1/longlinh?sslmode=disable', 'postgres://u:p@[::1]:5432/longlinh', 'postgres:///longlinh?host=/var/run/postgresql']) {
      assert.equal(needsCa({ PG_URL: url }), false, url);
      assert.equal(pgOptions({ PG_URL: url }).ssl, false, url);
    }
  });
  it('a CA given for a local server is still used', () => {
    assert.deepEqual(pgOptions({ PG_URL: 'postgres://u:p@localhost/longlinh', PG_CA_PEM: 'X' }).ssl, { ca: 'X', rejectUnauthorized: true });
  });
  it('a host that only starts with "localhost" is remote', () => {
    assert.equal(needsCa({ PG_URL: 'postgres://u:p@localhost.evil.example/longlinh' }), true);
    assert.equal(needsCa({ PG_URL: 'not a url' }), true);
    assert.equal(needsCa({ PG_URL: 'postgres://u:p@localhost/longlinh?host=db.example.com' }), true, 'the host parameter wins');
    assert.equal(needsCa({ PG_URL: 'postgres://u:p@x/longlinh?host=localhost&host=db.example.com' }), true, 'the LAST host parameter wins, as in pg');
    assert.equal(needsCa({ PG_URL: 'postgres:///longlinh', PGHOST: 'db.example.com' }), true, 'no host in the URL: pg uses PGHOST');
    assert.equal(needsCa({ PG_URL: 'postgres:///longlinh', PGHOST: '/var/run/postgresql' }), false);
    assert.equal(needsCa({ PG_URL: 'postgres:///longlinh' }), false, 'no host anywhere: pg uses localhost');
    assert.throws(() => pgOptions({}), /PG_URL is missing/);
  });
});
