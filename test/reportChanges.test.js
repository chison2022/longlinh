// 📥 Nạp thay đổi: the changes file the report page exports is read back, every change is checked against the data now (a value that
// moved on since the report is skipped, never forced), and the ones that still hold are written. On an in-memory PostgreSQL.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const { setupDb, resetDb } = require('./pgdb');
const gr = require('../src/services/gameRosterService');
const rc = require('../src/services/reportChanges');
const attendance = require('../src/services/attendanceService');
const memberStore = require('../src/services/members');
const { sid } = require('./helpers');

const G = '800000000000000011';
const W = 'b00000000000000000000001';
const CLASSES = ['Tố Vấn', 'Thiết Y', 'Huyết Hà'];
const m = (name, extra = {}) => ({ name, rank: 'Bang Chúng', className: 'Tố Vấn', daysInGuild: 3, status: 'Online', offDays: 0, ...extra });
const file = (changes, extra = {}) => JSON.stringify({ type: rc.FILE_TYPE, v: 1, guildId: G, reportAt: '2026-11-27T10:00:00Z', exportedAt: '2026-11-27T10:05:00Z', changes, ...extra });
const people = new Set([sid(1), sid(2), sid(3)]);

// the links as matchGuild would report them (hand pairs only here: nobody's Discord name equals a game name)
async function matchNow() {
  const infos = [...people].map((id, i) => ({ id, name: `Discord ${i + 1}`, bot: false }));
  const found = await gr.matchGuild(G, infos);
  return found.match;
}
const plan = async (changes) => rc.planChanges(G, changes, { match: await matchNow(), people, classes: CLASSES });

before(setupDb);
beforeEach(async () => {
  await resetDb();
  await db.q('insert into guilds (id) values ($1)', [G]);
  await gr.saveImport({ guildId: G, source: 'f.xlsx', members: [m('An'), m('Bình', { className: 'Thiết Y' }), m('Chi')], importedAt: new Date('2026-11-20T10:00:00Z') });
  await gr.setMappings(G, [{ discordId: sid(1), gameName: 'An' }]);
  await db.q(`insert into war_events (id, guild_id, title, start_at, deadline_at, status) values ($1, $2, 'T7 21/11', '2026-11-21T13:00:00Z', '2026-11-21T05:00:00Z', 'done')`, [W, G]);
  await attendance.saveAttendance({ guildId: G, eventId: W, entries: [{ gameName: 'An', discordId: sid(1), how: 'link' }] });
});

describe('parseChangesFile', () => {
  it('accepts the page file, sorts links first (new pairs before unlinks)', () => {
    const r = rc.parseChangesFile(file([
      { op: 'note', game: 'An', from: '', to: ' hay off ' },
      { op: 'link', game: 'Chi', from: sid(3), to: null },
      { op: 'link', game: 'Bình', from: null, to: sid(2) },
    ]), G);
    assert.deepEqual(r.changes.map((c) => [c.op, c.game]), [['link', 'Bình'], ['link', 'Chi'], ['note', 'An']]);
    assert.equal(r.changes[2].to, 'hay off');
  });
  it('refuses another server, another file, a broken change, a change twice', () => {
    assert.throws(() => rc.parseChangesFile('nope', G), /JSON/);
    assert.throws(() => rc.parseChangesFile(JSON.stringify({ type: 'x' }), G), /không phải file thay đổi/);
    assert.throws(() => rc.parseChangesFile(file([{ op: 'note', game: 'An', from: '', to: 'x' }], { guildId: '1' }), G), /server khác/);
    assert.throws(() => rc.parseChangesFile(file([]), G), /không có thay đổi/);
    assert.throws(() => rc.parseChangesFile(file([{ op: 'link', game: 'An', from: null, to: '12' }]), G), /hỏng/);
    assert.throws(() => rc.parseChangesFile(file([{ op: 'attend', game: 'An', war: 'zz', from: true, to: false }]), G), /hỏng/);
    assert.throws(() => rc.parseChangesFile(file([{ op: 'drop', game: 'An' }]), G), /hỏng/);
    assert.throws(() => rc.parseChangesFile(file([{ op: 'cls', game: 'An', from: 'Tố Vấn', to: 'Thiết Y' }, { op: 'cls', game: 'an', from: 'Tố Vấn', to: 'Huyết Hà' }]), G), /hai lần/);
  });
});

describe('planChanges + applyChanges', () => {
  it('writes link, class, ID, note and attendance; logs who wrote the note', async () => {
    const changes = rc.parseChangesFile(file([
      { op: 'link', game: 'Bình', from: null, to: sid(2) },
      { op: 'cls', game: 'Chi', from: 'Tố Vấn', to: 'Huyết Hà' },
      { op: 'uid', game: 'Chi', from: '', to: '12345678' },
      { op: 'note', game: 'An', from: '', to: 'đi muộn' },
      { op: 'attend', game: 'An', war: W, label: '21/11', from: true, to: false },
    ]), G).changes;
    const items = await plan(changes);
    assert.deepEqual(items.map((i) => [i.change.op, i.ok, i.reason]), [['link', true, undefined], ['cls', true, undefined], ['uid', true, undefined], ['note', true, undefined], ['attend', true, undefined]]);
    const done = await rc.applyChanges(G, items, { by: sid(9) });
    assert.ok(done.every((d) => d.ok), JSON.stringify(done));
    assert.equal((await gr.loadMappings(G)).get(sid(2)), 'Bình');
    const chi = await db.one("select class_name, game_uid from game_characters where guild_id = $1 and name = 'Chi'", [G]);
    assert.deepEqual([chi.class_name, chi.game_uid], ['Huyết Hà', '12345678']);
    const an = await db.one("select note, note_by from game_characters where guild_id = $1 and name = 'An'", [G]);
    assert.deepEqual([an.note, an.note_by], ['đi muộn', sid(9)]);
    assert.deepEqual(await rc.notesOf(G), { An: 'đi muộn' });
    assert.equal((await attendance.getAttendance(W, 1)).entries.length, 0, 'An no longer came');
    // and back: came again, marked as a manager's edit
    const back = await plan(rc.parseChangesFile(file([{ op: 'attend', game: 'An', war: W, label: '21/11', from: false, to: true }]), G).changes);
    assert.ok(back[0].ok);
    await rc.applyChanges(G, back, { by: sid(9) });
    const e = await db.one('select member_id, stats from attendance_entries where war_id = $1', [W]);
    assert.equal(e.member_id, await memberStore.memberId(G, sid(1)));
    assert.equal((typeof e.stats === 'string' ? JSON.parse(e.stats) : e.stats).sua, sid(9));
  });

  it('skips what moved on since the report, and says why', async () => {
    await db.q("update game_characters set class_name = 'Thiết Y', note = 'cũ' where guild_id = $1 and name = 'Chi'", [G]);
    const items = await plan(rc.parseChangesFile(file([
      { op: 'link', game: 'An', from: null, to: sid(2) }, // An is held by sid(1) now
      { op: 'link', game: 'Bình', from: null, to: '999999999999999999' }, // not in the server
      { op: 'cls', game: 'Chi', from: 'Tố Vấn', to: 'Huyết Hà' }, // class changed meanwhile
      { op: 'cls', game: 'Bình', from: 'Thiết Y', to: 'Lạ Hoắc' }, // not a class of the guild
      { op: 'uid', game: 'Bình', from: '', to: '12' }, // bad ID
      { op: 'note', game: 'Chi', from: '', to: 'mới' }, // note changed meanwhile
      { op: 'attend', game: 'An', war: W, label: '21/11', from: false, to: true }, // already came
      { op: 'attend', game: 'Bình', war: W, label: '21/11', from: false, to: true }, // no Discord link
      { op: 'attend', game: 'An', war: 'b00000000000000000000009', label: '?', from: false, to: true }, // no such war
      { op: 'note', game: 'Không Có', from: '', to: 'x' }, // not in the roster
    ]), G).changes);
    const byGame = items.map((i) => [i.change.op, i.change.game, i.ok]);
    assert.ok(items.every((i) => !i.ok), JSON.stringify(byGame));
    const reasons = items.map((i) => i.reason).join('\n');
    for (const re of [/Discord đã đổi/, /không còn trong server/, /phái đã đổi/, /không có trong danh sách phái/, /ghi chú đã được sửa/, /chuyên cần trận này đã đổi/, /chưa ghép Discord/, /không tìm thấy trận/, /không còn trong danh sách game/]) assert.match(reasons, re);
    assert.equal(await rc.applyChanges(G, items, { by: sid(9) }).then((d) => d.length), 0, 'nothing written');
  });

  it('an unlink of a hand pair is written; attendance of a character the same file re-pairs waits', async () => {
    const items = await plan(rc.parseChangesFile(file([
      { op: 'link', game: 'An', from: sid(1), to: null },
      { op: 'attend', game: 'An', war: W, label: '21/11', from: true, to: false },
    ]), G).changes);
    assert.deepEqual(items.map((i) => i.ok), [true, false]);
    assert.match(items[1].reason, /đổi cả Discord/);
    await rc.applyChanges(G, items, { by: sid(9) });
    assert.equal((await gr.loadMappings(G)).has(sid(1)), false);
  });

  it('two names made only of symbols are two characters: unlinking one keeps the other pair, editing both is not "twice"', async () => {
    await gr.saveImport({ guildId: G, source: 'f.xlsx', members: [m('An'), m('Bình'), m('Chi'), m('★★'), m('☆☆')], importedAt: new Date('2026-11-21T10:00:00Z') });
    await gr.setMappings(G, [{ discordId: sid(2), gameName: '★★' }, { discordId: sid(3), gameName: '☆☆' }]);
    const changes = rc.parseChangesFile(file([
      { op: 'link', game: '★★', from: sid(2), to: null },
      { op: 'note', game: '★★', from: '', to: 'một' },
      { op: 'note', game: '☆☆', from: '', to: 'hai' },
    ]), G).changes;
    const items = await plan(changes);
    assert.ok(items.every((i) => i.ok), JSON.stringify(items.map((i) => i.reason)));
    await rc.applyChanges(G, items, { by: sid(9) });
    const maps = await gr.loadMappings(G);
    assert.equal(maps.has(sid(2)), false);
    assert.equal(maps.get(sid(3)), '☆☆', 'the other symbol name keeps its pair');
    assert.deepEqual(await rc.notesOf(G), { '★★': 'một', '☆☆': 'hai' });
  });

  it('a Discord paired with another character meanwhile is not taken from it, unless the file undoes that pair', async () => {
    await gr.setMappings(G, [{ discordId: sid(2), gameName: 'Chi' }]);
    let items = await plan(rc.parseChangesFile(file([{ op: 'link', game: 'Bình', from: null, to: sid(2) }]), G).changes);
    assert.equal(items[0].ok, false);
    assert.match(items[0].reason, /đang ghép cho nhân vật khác \(Chi\)/);
    items = await plan(rc.parseChangesFile(file([{ op: 'link', game: 'Chi', from: sid(2), to: null }, { op: 'link', game: 'Bình', from: null, to: sid(2) }]), G).changes);
    assert.deepEqual(items.map((i) => i.ok), [true, true], 'the page moves a person: unpair + pair');
    await rc.applyChanges(G, items, { by: sid(9) });
    assert.equal((await gr.loadMappings(G)).get(sid(2)), 'Bình');
  });

  it('an ID held by another character is skipped in the preview; two characters swapping IDs works', async () => {
    await gr.setGameUid(G, 'An', '11111111');
    await gr.setGameUid(G, 'Bình', '22222222');
    let items = await plan(rc.parseChangesFile(file([{ op: 'uid', game: 'Chi', from: '', to: '11111111' }]), G).changes);
    assert.equal(items[0].ok, false);
    assert.match(items[0].reason, /đang thuộc nhân vật An/);
    items = await plan(rc.parseChangesFile(file([{ op: 'uid', game: 'An', from: '11111111', to: '22222222' }, { op: 'uid', game: 'Bình', from: '22222222', to: '11111111' }]), G).changes);
    assert.deepEqual(items.map((i) => i.ok), [true, true]);
    const done = await rc.applyChanges(G, items, { by: sid(9) });
    assert.ok(done.every((d) => d.ok), JSON.stringify(done));
    const uids = await db.q("select name, game_uid from game_characters where guild_id = $1 and name in ('An', 'Bình') order by name", [G]);
    assert.deepEqual(uids.map((r) => [r.name, r.game_uid]), [['An', '22222222'], ['Bình', '11111111']]);
  });

  it('an op that is not a plain string is refused', () => {
    assert.throws(() => rc.parseChangesFile(file([{ op: ['link'], game: 'An', from: null, to: null }]), G), /hỏng/);
    assert.throws(() => rc.parseChangesFile(file([{ op: 'constructor', game: 'An' }]), G), /hỏng/);
  });

  it('"came" for a character whose screen row has another seen name updates that row (no second row)', async () => {
    const chi = await db.one("select id from game_characters where guild_id = $1 and name = 'Chi'", [G]);
    await db.q("insert into attendance_entries (guild_id, war_id, round, seen_name, character_id, member_id, how) values ($3, $1, 1, 'Chi_ocr', $2, null, 'none')", [W, chi.id, G]);
    await gr.setMappings(G, [{ discordId: sid(3), gameName: 'Chi' }]);
    const items = await plan(rc.parseChangesFile(file([{ op: 'attend', game: 'Chi', war: W, label: '21/11', from: false, to: true }]), G).changes);
    assert.ok(items[0].ok, items[0].reason);
    await rc.applyChanges(G, items, { by: sid(9) });
    const rows = await db.q('select seen_name, member_id from attendance_entries where war_id = $1 and character_id = $2', [W, chi.id]);
    assert.deepEqual(rows.map((r) => [r.seen_name, r.member_id]), [['Chi_ocr', await memberStore.memberId(G, sid(3))]]);
  });

  it('attendance of a war with no imported result screen is skipped', async () => {
    const W2 = 'b00000000000000000000002';
    await db.q(`insert into war_events (id, guild_id, title, start_at, deadline_at, status) values ($1, $2, 'T7 28/11', '2026-11-28T13:00:00Z', '2026-11-28T05:00:00Z', 'done')`, [W2, G]);
    const items = await plan(rc.parseChangesFile(file([{ op: 'attend', game: 'An', war: W2, label: '28/11', from: false, to: true }]), G).changes);
    assert.deepEqual([items[0].ok, items[0].reason], [false, 'trận này chưa có kết quả nhập từ video']);
  });

  it('describe(): one readable line per change', () => {
    const name = (id) => (id === sid(2) ? 'Hai' : id);
    assert.equal(rc.describe({ op: 'link', game: 'Bình', from: null, to: sid(2) }, name), 'Bình: Discord không ghép → Hai');
    assert.equal(rc.describe({ op: 'attend', game: 'An', label: '21/11', from: true, to: false }), 'An · 21/11: đi → không đi');
  });
});
