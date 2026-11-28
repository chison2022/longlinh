// An evening with two rounds: each round's result screen is stored apart (attendance_entries.round), the history counts each round
// on its own, and the sheet / report columns split that evening into "L1" / "L2".
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const { setupDb, resetDb } = require('./pgdb');
const attendance = require('../src/services/attendanceService');
const memberStore = require('../src/services/members');
const { buildSheet } = require('../src/services/reportFeed');
const { sid } = require('./helpers');

const G = '900000000000000001';
const W1 = 'a00000000000000000000001'; // a one-round evening
const W2 = 'a00000000000000000000002'; // a two-round evening

async function seed() {
  await db.q('insert into guilds (id) values ($1)', [G]);
  await db.q(`insert into war_events (id, guild_id, title, start_at, deadline_at, status) values ($1, $2, 'T7 14/11', '2026-11-14T13:00:00Z', '2026-11-14T05:00:00Z', 'done')`, [W1, G]);
  await db.q(`insert into war_events (id, guild_id, title, start_at, deadline_at, status) values ($1, $2, 'T7 21/11', '2026-11-21T13:00:00Z', '2026-11-21T05:00:00Z', 'done')`, [W2, G]);
  for (const n of [1, 2, 3]) {
    const mid = await memberStore.memberId(G, sid(n), `Người ${n}`);
    for (const w of [W1, W2]) await db.q(`insert into registrations (war_id, member_id, guild_id, status, class_name) values ($1, $2, $3, 'join', 'Tố Vấn')`, [w, mid, G]);
  }
}
const entry = (n) => ({ gameName: `Game ${n}`, discordId: sid(n), how: 'link' });

describe('attendance per round', () => {
  before(setupDb);
  beforeEach(async () => {
    await resetDb();
    await seed();
  });

  it('a second round is stored next to the first; importing a round again replaces only that round', async () => {
    await attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1), entry(2), entry(3)], round: 1 });
    await attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1)], round: 2 });
    assert.equal((await attendance.getAttendance(W2, 1)).entries.length, 3);
    assert.equal((await attendance.getAttendance(W2, 2)).entries.length, 1);
    await attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1), entry(2)], round: 2 });
    assert.equal((await attendance.getAttendance(W2, 1)).entries.length, 3, 'round 1 untouched');
    assert.equal((await attendance.getAttendance(W2, 2)).entries.length, 2);
    await assert.rejects(attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1)], round: 0 }), /lượt/);
  });

  it('the history counts each round on its own; a one-round war keeps its plain key', async () => {
    await attendance.saveAttendance({ guildId: G, eventId: W1, entries: [entry(1), entry(2)] });
    await attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1), entry(2), entry(3)], round: 1 });
    await attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1)], round: 2 });
    const h = await attendance.history(G);
    assert.deepEqual(h.wars.map((w) => [w.eventId, w.round, w.rounds]), [[W1, 1, 1], [`${W2}#1`, 1, 2], [`${W2}#2`, 2, 2]]);
    const p2 = h.people.get(sid(2));
    assert.deepEqual([p2.registered, p2.came, p2.noShow], [3, 2, 1], 'went to round 1 of 21/11, not to round 2');
    assert.equal(p2.byWar.get(`${W2}#2`), 'noShow');
    assert.equal(h.people.get(sid(3)).byWar.get(W1), 'noShow');
  });

  it('the sheet splits the two-round evening into L1 / L2 columns with the right marks', async () => {
    await attendance.saveAttendance({ guildId: G, eventId: W1, entries: [entry(1), entry(2)] });
    await attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1), entry(2), entry(3)], round: 1 });
    await attendance.saveAttendance({ guildId: G, eventId: W2, entries: [entry(1)], round: 2 });
    const att = await attendance.history(G);
    const regsOf = async (w) => db.q(`select m.discord_id as "discordId", m.display_name as "displayName", r.status, r.class_name as "className" from registrations r join discord_members m on m.id = r.member_id where r.war_id = $1`, [w]);
    const wars = [
      { war: { _id: W1, title: 'T7 14/11', startAt: new Date('2026-11-14T13:00:00Z') }, regs: await regsOf(W1) },
      { war: { _id: W2, title: 'T7 21/11', startAt: new Date('2026-11-21T13:00:00Z') }, regs: await regsOf(W2) },
    ];
    const roster = [1, 2, 3].map((n) => ({ name: `Game ${n}`, className: 'Tố Vấn', daysInGuild: 30 }));
    const infos = [1, 2, 3].map((n) => ({ id: sid(n), name: `Người ${n}`, username: `u${n}`, bot: false, roleIds: [], roleNames: [], joinedAt: new Date('2026-10-01') }));
    const match = { matched: [1, 2, 3].map((n) => ({ discordId: sid(n), game: roster[n - 1], manual: true })), unmatchedGame: [], unmatchedDiscord: [] };
    const tabs = buildSheet({ config: {}, infos, roster, rosterAt: new Date('2026-11-25'), match, history: wars, matrix: wars, attendance: att }, { sep: ';' });
    const matrix = tabs.find((t) => t.title === 'BaoDanh');
    assert.deepEqual(matrix.header.slice(3, 6), ['14/11', '21/11 L1', '21/11 L2']);
    const row = (name) => matrix.rows.find((r) => r[1] === name).slice(3, 6);
    assert.deepEqual(row('Game 1'), ['V', 'V', 'V']);
    assert.deepEqual(row('Game 2'), ['V', 'V', '!']);
    assert.deepEqual(row('Game 3'), ['!', 'V', '!']);
    const hist = tabs.find((t) => t.title === 'BangChien_LichSu');
    assert.ok(hist.header.some((h) => /21\/11 L2$/.test(h)), hist.header.join(' | '));
  });
});

describe('the BaoDanh matrix keeps whole evenings', () => {
  it('12 columns at most, never an "L2" without its "L1"', () => {
    const wars = Array.from({ length: 12 }, (_, i) => ({ war: { _id: `w${String(i).padStart(2, '0')}`, title: `T7 ${i}`, startAt: new Date(Date.UTC(2026, 8, 5 + 7 * i, 13)) }, regs: [] }));
    const att = { wars: [{ eventId: 'w00#1', warId: 'w00', round: 1, rounds: 2 }, { eventId: 'w00#2', warId: 'w00', round: 2, rounds: 2 }], people: new Map() };
    const tabs = buildSheet({ config: {}, infos: [], roster: [{ name: 'A', className: 'Tố Vấn', daysInGuild: 200 }], rosterAt: new Date('2026-11-25'), match: { matched: [], unmatchedGame: [], unmatchedDiscord: [] }, history: [], matrix: wars, attendance: att }, { sep: ';' });
    const cols = tabs.find((t) => t.title === 'BaoDanh').header.slice(3, -1);
    assert.equal(cols.length, 11, 'the two-round evening at the oldest end is dropped whole');
    assert.ok(!cols.some((c) => / L\d$/.test(c)), cols.join(' | '));
  });
});
