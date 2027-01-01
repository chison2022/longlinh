// `LongLinh.exe --selftest`: proves the install works without logging in to Discord. Checks config, the native canvas module
// (the class icon colours of the HTML pages need it), and a read-only PostgreSQL ping. Returns { ok, lines }.
const { buildRosterHtml, buildRosterData } = require('./services/rosterPage');
const { needsCa } = require('../config/pg');

// A 1x1 red PNG read through the native module, the same call the bot makes for a class icon.
const RED_DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
async function probeCanvas() {
  const { loadImage } = require('@napi-rs/canvas'); // required here, so a broken native binary is a FAIL line, not a crash
  const { iconTonesOf } = require('./bot/ui/canvasKit');
  const [color] = iconTonesOf('selftest', await loadImage(RED_DOT)); // [] when the canvas module cannot draw
  if (!/^#[0-9a-f]{6}$/i.test(color || '')) throw new Error('no colour from the icon');
  return { color };
}

async function runSelftest({ env = process.env, connectDb, disconnect, pingDb, probe = probeCanvas } = {}) {
  const lines = [];
  let ok = true;
  const step = async (name, fn) => {
    try {
      lines.push(`PASS ${name}: ${(await fn()) || 'ok'}`);
    } catch (err) {
      ok = false;
      lines.push(`FAIL ${name}: ${err.message}`);
    }
  };
  await step('config', async () => {
    const missing = ['PG_URL', ...(needsCa(env) && !env.PG_CA_PEM ? ['PG_CA'] : [])].filter((k) => !env[k]);
    if (missing.length) throw new Error(`missing in .env: ${missing.join(', ')}`);
    return `PG_URL set, ${env.PG_CA || env.PG_CA_PEM ? 'TLS checked against the CA' : 'server on this machine, no TLS'}, DISCORD_TOKEN ${env.DISCORD_TOKEN ? 'set' : 'not set'} (never used by selftest)`;
  });
  await step('canvas', async () => `icon colour ${(await probe()).color}`);
  await step('trang HTML', async () => {
    const html = buildRosterHtml(buildRosterData([{ name: 'Nguyễn Văn Á', rank: 'Bang Chúng', className: 'Test', daysInGuild: 3, status: 'Online' }], { importedAt: new Date() }));
    if (!html.startsWith('<!DOCTYPE html>') || !html.includes('DANH_SACH_DATA')) throw new Error('the roster page template is broken');
    return `${html.length} bytes`;
  });
  await step('postgresql', async () => {
    await connectDb();
    try {
      await pingDb();
    } finally {
      await disconnect().catch(() => {});
    }
    return 'DB ping (read-only)';
  });
  lines.push(ok ? 'SELFTEST PASS' : 'SELFTEST FAIL');
  return { ok, lines };
}

module.exports = { runSelftest };
