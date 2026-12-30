// db/schema.sql keys on an in-memory PostgreSQL (test/pgdb.js): per-guild rows reach their parents through (guild_id, id), a nullable
// reference is cleared alone (guild_id stays), Tuyến Khiên partners live in tk_links (list order kept), and each war round has its
// own attendance import.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { PGlite } = require('@electric-sql/pglite');
const db = require('../src/db');
const { setupDb, resetDb } = require('./pgdb');
const gr = require('../src/services/gameRosterService');
const memberStore = require('../src/services/members');
const linkService = require('../src/services/linkService');
const attendance = require('../src/services/attendanceService');
const { sid } = require('./helpers');

const G = '700000000000000001';
const H = '700000000000000002';
const W = 'b00000000000000000000001';
const WH = 'b00000000000000000000002';

const war = (id, guildId) =>
  db.q(`insert into war_events (id, guild_id, title, start_at, deadline_at, status) values ($1, $2, 'T7', '2026-11-21T13:00:00Z', '2026-11-21T05:00:00Z', 'done')`, [id, guildId]);
const typed = async (guildId, name) =>
  (await db.one(`insert into game_characters (guild_id, name, name_key, origin) values ($1, $2, $3, 'typed') returning id`, [guildId, name, gr.nameKey(name)])).id;
const fkError = (err) => err.code === '23503';
const checkError = (err) => err.code === '23514';

before(setupDb);
beforeEach(async () => {
  await resetDb();
  await db.q('insert into guilds (id) values ($1), ($2)', [G, H]);
  await war(W, G);
  await war(WH, H);
});

describe('guild-scoped keys', () => {
  it("an attendance entry cannot point at another guild's character, member or war", async () => {
    const other = await typed(H, 'Lạ');
    const otherMember = await memberStore.memberId(H, sid(5));
    const ins = (warId, ch, mid) =>
      db.q("insert into attendance_entries (guild_id, war_id, round, seen_name, character_id, member_id) values ($1, $2, 1, 'X', $3, $4)", [G, warId, ch, mid]);
    await assert.rejects(ins(W, other, null), fkError);
    await assert.rejects(ins(W, null, otherMember), fkError);
    await assert.rejects(ins(WH, null, null), fkError);
    await ins(W, await typed(G, 'Nhà'), await memberStore.memberId(G, sid(5)));
  });

  it("a gate request or a character's last import cannot point at another guild's rows", async () => {
    const mid = await memberStore.memberId(G, sid(1));
    await assert.rejects(
      db.q(`insert into gate_requests (id, guild_id, member_id, character_id, game_name) values ($1, $2, $3, $4, 'Lạ')`, [db.newId(), G, mid, await typed(H, 'Lạ')]),
      fkError
    );
    const imp = (await db.one('insert into roster_imports (guild_id) values ($1) returning id', [H])).id;
    await assert.rejects(db.q(`insert into game_characters (guild_id, name, name_key, last_import_id) values ($1, 'A', 'a', $2)`, [G, imp]), fkError);
  });

  it('deleting a typed character clears only character_id of the attendance entries and gate requests (guild_id stays)', async () => {
    const ch = await typed(G, 'Gõ Tay');
    const mid = await memberStore.memberId(G, sid(1));
    await db.q("insert into attendance_entries (guild_id, war_id, round, seen_name, character_id, member_id) values ($1, $2, 1, 'Gõ Tay', $3, $4)", [G, W, ch, mid]);
    await db.q(`insert into gate_requests (id, guild_id, member_id, character_id, game_name, status) values ($1, $2, $3, $4, 'Gõ Tay', 'rejected')`, [db.newId(), G, mid, ch]);
    await gr.releaseGameUid(G, ch); // removes the typed row nobody is linked to
    assert.equal(await db.one('select id from game_characters where id = $1', [ch]), null);
    const a = await db.one('select guild_id, character_id, member_id from attendance_entries where war_id = $1', [W]);
    assert.deepEqual(a, { guild_id: G, character_id: null, member_id: mid });
    const g = await db.one('select guild_id, character_id, member_id from gate_requests where member_id = $1', [mid]);
    assert.deepEqual(g, { guild_id: G, character_id: null, member_id: mid });
  });

  it('deleting a roster import clears only last_import_id', async () => {
    const imp = (await db.one('insert into roster_imports (guild_id) values ($1) returning id', [G])).id;
    await db.q(`insert into game_characters (guild_id, name, name_key, last_import_id) values ($1, 'A', 'a', $2)`, [G, imp]);
    await db.q('delete from roster_imports where id = $1', [imp]);
    assert.deepEqual(await db.one("select guild_id, last_import_id from game_characters where name = 'A'"), { guild_id: G, last_import_id: null });
  });
});

describe('tk_links', () => {
  it('setLinks keeps the pick order, creates a member row for an unknown partner, and reads back through getMember / loadMembers', async () => {
    await memberStore.memberId(G, sid(1), 'Một');
    const out = await linkService.setLinks(G, sid(1), [sid(3), sid(2)]);
    assert.deepEqual(out, { links: [sid(3), sid(2)], rejected: [] });
    assert.ok(await db.one('select id from discord_members where guild_id = $1 and discord_id = $2', [G, sid(3)]), 'the picked partner has a row');
    assert.deepEqual((await memberStore.getMember(G, sid(1))).links, [sid(3), sid(2)]);
    assert.deepEqual((await memberStore.getMember(G, sid(2))).links, [], 'a member without declarations reads []');
    const loaded = await linkService.loadMembers(G);
    assert.deepEqual(loaded.map((m) => [m.discordId, m.links]), [[sid(1), [sid(3), sid(2)]]], 'partners who declared nobody stay out');
    // a new pick goes first; the kept one follows in its stored order
    await linkService.setLinks(G, sid(1), [sid(4), sid(3), sid(2)], [sid(3), sid(2)]);
    assert.deepEqual((await memberStore.getMember(G, sid(1))).links, [sid(4), sid(3), sid(2)]);
    // dropping one from the shown list removes it
    await linkService.setLinks(G, sid(1), [sid(4), sid(2)], [sid(4), sid(3), sid(2)]);
    assert.deepEqual((await memberStore.getMember(G, sid(1))).links, [sid(4), sid(2)]);
  });

  it('a partner who un-picks me removes my declaration too; clearLinks removes both directions', async () => {
    await linkService.setLinks(G, sid(1), [sid(2), sid(3)]);
    await linkService.setLinks(G, sid(3), [], [sid(1)]); // 3 saw 1 (who declared 3) and un-picked
    assert.deepEqual((await memberStore.getMember(G, sid(1))).links, [sid(2)]);
    await linkService.setLinks(G, sid(4), [sid(1)]);
    assert.deepEqual((await memberStore.getMember(G, sid(4))).links, [sid(1)]);
    await linkService.clearLinks(G, sid(1));
    assert.deepEqual((await memberStore.getMember(G, sid(1))).links, []);
    assert.deepEqual((await memberStore.getMember(G, sid(4))).links, [], 'the link declared towards 1 is gone too');
    assert.equal((await db.one('select count(*)::int as n from tk_links')).n, 0);
  });

  it('refuses a self link, a sixth position and a partner of another guild', async () => {
    const a = await memberStore.memberId(G, sid(1));
    const b = await memberStore.memberId(G, sid(2));
    const x = await memberStore.memberId(H, sid(3));
    const ins = (m, p, pos, guildId = G) => db.q('insert into tk_links (guild_id, member_id, partner_id, position) values ($1, $2, $3, $4)', [guildId, m, p, pos]);
    await assert.rejects(ins(a, a, 0), checkError);
    await assert.rejects(ins(a, b, 5), checkError);
    await assert.rejects(ins(a, x, 0), fkError);
    await ins(a, b, 4);
    assert.deepEqual((await memberStore.getMember(G, sid(1))).links, [sid(2)]);
  });

  it('deleting a member removes the links it declared and the ones pointing at it', async () => {
    await linkService.setLinks(G, sid(1), [sid(2)]);
    await linkService.setLinks(G, sid(3), [sid(1)]);
    await db.q('delete from discord_members where guild_id = $1 and discord_id = $2', [G, sid(1)]);
    assert.equal((await db.one('select count(*)::int as n from tk_links')).n, 0);
  });
});

describe('attendance imports', () => {
  const entry = (n) => ({ gameName: `Game ${n}`, discordId: sid(n), how: 'link' });

  it('two rounds keep two import rows with their own source; re-importing a round replaces only that round', async () => {
    await attendance.saveAttendance({ guildId: G, eventId: W, entries: [entry(1), entry(2)], source: 'l1.txt', round: 1 });
    await attendance.saveAttendance({ guildId: G, eventId: W, entries: [entry(1)], source: 'l2.txt', round: 2, importedBy: sid(9) });
    const rows = () => db.q('select round, source, imported_by, imported_at from attendance_imports where war_id = $1 order by round', [W]);
    const before = await rows();
    assert.deepEqual(before.map((r) => [r.round, r.source, r.imported_by]), [[1, 'l1.txt', 'script'], [2, 'l2.txt', sid(9)]]);
    assert.equal((await attendance.getAttendance(W, 1)).source, 'l1.txt');
    assert.equal((await attendance.getAttendance(W, 2)).source, 'l2.txt');
    await attendance.saveAttendance({ guildId: G, eventId: W, entries: [entry(3)], source: 'l2b.txt', round: 2 });
    const after = await rows();
    assert.deepEqual(after.map((r) => [r.round, r.source]), [[1, 'l1.txt'], [2, 'l2b.txt']]);
    assert.equal(after[0].imported_at.getTime(), before[0].imported_at.getTime(), 'round 1 untouched');
    assert.deepEqual((await attendance.getAttendance(W, 1)).entries.map((e) => e.gameName), ['Game 1', 'Game 2']);
    assert.deepEqual((await attendance.getAttendance(W, 2)).entries.map((e) => e.gameName), ['Game 3']);
    const e = await db.one('select guild_id from attendance_entries where war_id = $1 and round = 2', [W]);
    assert.equal(e.guild_id, G);
  });

  it('getAttendance: null without any import; a round with no import of its own reads empty', async () => {
    assert.equal(await attendance.getAttendance(W, 1), null);
    await attendance.saveAttendance({ guildId: G, eventId: W, entries: [entry(1)], source: 'l1.txt', round: 1 });
    const r2 = await attendance.getAttendance(W, 2);
    assert.deepEqual([r2.importedAt, r2.source, r2.entries], [null, '', []]);
    assert.ok((await attendance.getAttendance(W, 1)).importedAt instanceof Date);
  });
});

describe('ensureSchema', () => {
  it('refuses a database made from the old schema (guilds without tk_links)', async () => {
    const pg = new PGlite();
    const other = db.makeDb();
    other.useBackend(other.pgliteBackend(pg));
    try {
      await pg.exec('create table guilds (id text primary key)');
      await assert.rejects(other.ensureSchema(), /schema cũ.*db\/schema\.sql/s);
    } finally {
      await pg.close();
    }
  });
});
