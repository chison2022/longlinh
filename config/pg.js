const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { appRoot } = require('../src/paths');

// A server on this machine: localhost, a loopback address, or a Unix socket (postgres:///longlinh?host=/var/run/postgresql).
// The host is picked the way pg picks it: the LAST host query parameter wins over the host in the URL; with neither, pg falls
// back to PGHOST, then to localhost. Anything that does not parse counts as remote.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const isLocalHost = (host) => host.startsWith('/') || LOCAL_HOSTS.has(host);
function isLocalUrl(url, env) {
  try {
    const u = new URL(url);
    const host = u.searchParams.getAll('host').at(-1) || u.hostname || env.PGHOST || 'localhost';
    return isLocalHost(host);
  } catch {
    return false;
  }
}

// A CA is required unless the server runs on this machine (then the traffic never leaves it, and TLS is off when no CA is given).
const needsCa = (env = process.env) => !isLocalUrl(env.PG_URL, env);

// Connection options: PG_URL from .env. A remote server (Aiven, a Lightsail managed database) is reached over TLS checked against
// the CA in PG_CA (a path relative to the app folder: the repo, or the install dir next to the .env when packaged) or PG_CA_PEM.
// A server on this machine needs no CA.
function pgOptions(env = process.env) {
  const url = env.PG_URL;
  if (!url) throw new Error('PG_URL is missing in .env');
  const u = new URL(url);
  u.searchParams.delete('sslmode'); // the ssl option below replaces it (a sslmode in the URL would override the CA)
  // PG_CA_PEM = the certificate text itself (a host without files, e.g. the Activity on Render); else PG_CA = a path to the file
  const caPath = env.PG_CA;
  const pem = env.PG_CA_PEM && env.PG_CA_PEM.replace(/\\n/g, '\n');
  if (!pem && !caPath) {
    if (needsCa(env)) throw new Error('PG_CA is missing in .env');
    return { connectionString: u.toString(), ssl: false };
  }
  const ca = pem || fs.readFileSync(path.resolve(appRoot(), caPath), 'utf8');
  return { connectionString: u.toString(), ssl: { ca, rejectUnauthorized: true } };
}

// free plan: 20 connections in all. A dropped idle connection must not crash the bot: the pool replaces it on the next query.
function pgPool(max = 5) {
  const pool = new Pool({ ...pgOptions(), max, idleTimeoutMillis: 60000, connectionTimeoutMillis: 15000 });
  pool.on('error', (err) => console.error(`[db] idle connection lost: ${redactPg(err.message)}`));
  return pool;
}

// Hide the password of a postgres:// URL inside an error message.
const redactPg = (msg) => String(msg).replace(/postgres(ql)?:\/\/[^@\s/]+@/g, 'postgres$1://<redacted>@');

module.exports = { pgOptions, pgPool, redactPg, needsCa };
