// The .json member list the roster page and scripts/roster-video.js write: parsing and its guards (pure, no DB).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const gameRoster = require('../src/services/gameRosterService');
const defaults = require('../config/defaults');

const CLASSES = defaults.classes;
const member = (name, over = {}) => ({ name, rank: 'Bang Chúng', className: 'Thiết Y', daysInGuild: 10, status: 'Online', ...over });
const file = (members, over = {}) => JSON.stringify({ type: 'longlinh-danh-sach', v: 1, takenAt: '2026-11-18T12:52:00.000Z', members, ...over });

describe('parseRosterJson', () => {
  it('reads the five in-game fields and works out the days offline', () => {
    const { members, takenAt, guildId } = gameRoster.parseRosterJson(file([member('A', { daysInGuild: 7 })]), CLASSES);
    assert.deepEqual(members, [{ name: 'A', rank: 'Bang Chúng', className: 'Thiết Y', daysInGuild: 7, status: 'Online', offDays: 0 }]);
    assert.equal(takenAt, '2026-11-18T12:52:00.000Z');
    assert.equal(guildId, null);
  });

  it('keeps the guild id when the file carries one, ignores a junk one', () => {
    assert.equal(gameRoster.parseRosterJson(file([member('A')], { guildId: '1563996837457952853' }), CLASSES).guildId, '1563996837457952853');
    assert.equal(gameRoster.parseRosterJson(file([member('A')], { guildId: 'abc' }), CLASSES).guildId, null);
    assert.equal(gameRoster.parseRosterJson(file([member('A')], { takenAt: 'hôm qua' }), CLASSES).takenAt, null);
  });

  it('MAX_ROWS: more than 500 members are rejected, 500 pass', () => {
    const rows = Array.from({ length: gameRoster.MAX_ROWS + 1 }, (_, i) => member(`N${i}`));
    assert.throws(() => gameRoster.parseRosterJson(file(rows), CLASSES), /Quá nhiều dòng/);
    assert.equal(gameRoster.parseRosterJson(file(rows.slice(0, gameRoster.MAX_ROWS)), CLASSES).members.length, gameRoster.MAX_ROWS);
  });

  it('a name cut as "..." is stored as the cut "…" of the game', () => {
    const { members } = gameRoster.parseRosterJson(file([member('Thiên Long Bá...'), member('Bình ...'), member('A.B')]), CLASSES);
    assert.deepEqual(members.map((x) => x.name), ['Thiên Long Bá…', 'Bình…', 'A.B']);
  });

  it('the class is canonicalised; one the guild does not list is kept as typed', () => {
    const { members } = gameRoster.parseRosterJson(file([member('A', { className: 'tố vấn' }), member('B', { className: 'Phái Lạ' }), member('C', { className: '' })]), CLASSES);
    assert.deepEqual(members.map((x) => x.className), ['Tố Vấn', 'Phái Lạ', 'Chưa rõ']);
  });

  it('daysInGuild: a number is rounded, text may carry thousand separators, empty is 0', () => {
    const { members } = gameRoster.parseRosterJson(file([
      member('A', { daysInGuild: 7.4 }),
      member('B', { daysInGuild: '156,967' }),
      member('C', { daysInGuild: '' }),
    ]), CLASSES);
    assert.deepEqual(members.map((x) => x.daysInGuild), [7, 156967, 0]);
  });

  it('daysInGuild: a missing key is an error, so a typo cannot turn everyone into a newcomer', () => {
    const rows = [{ name: 'A', rank: 'x', className: 'Thiết Y', status: 'Online', days: 20 }];
    assert.throws(() => gameRoster.parseRosterJson(file(rows), CLASSES), /Dòng 1: thiếu "daysInGuild"/);
  });

  it('daysInGuild: a non-number and a negative number are rejected, the echo is clipped', () => {
    assert.throws(() => gameRoster.parseRosterJson(file([member('A', { daysInGuild: '.' })]), CLASSES), /"daysInGuild" phải là số/);
    assert.throws(() => gameRoster.parseRosterJson(file([member('A', { daysInGuild: -3 })]), CLASSES), /không âm/);
    assert.throws(() => gameRoster.parseRosterJson(file([member('A', { daysInGuild: { x: 1 } })]), CLASSES), /"daysInGuild" phải là số/);
    assert.throws(
      () => gameRoster.parseRosterJson(file([member('A', { daysInGuild: 'x'.repeat(200) })]), CLASSES),
      (e) => e.message.length < 120 && /…/.test(e.message),
    );
  });

  it('a row without a name is skipped, like an empty row of the old sheet', () => {
    const { members } = gameRoster.parseRosterJson(file([member('A'), member('   '), member('B')]), CLASSES);
    assert.deepEqual(members.map((x) => x.name), ['A', 'B']);
  });

  it('a formula-looking name stays a plain string', () => {
    assert.equal(gameRoster.parseRosterJson(file([member('=SUM(1)')]), CLASSES).members[0].name, '=SUM(1)');
  });
});

describe('parseRosterJson guards', () => {
  it('garbage, an empty file and a bare array are rejected', () => {
    assert.throws(() => gameRoster.parseRosterJson('not json'), /Không đọc được file/);
    assert.throws(() => gameRoster.parseRosterJson(''), /File rỗng/);
    assert.throws(() => gameRoster.parseRosterJson('[]'), /không phải file danh sách/);
    assert.throws(() => gameRoster.parseRosterJson('null'), /không phải file danh sách/);
  });

  it('the wrong kind of file and the wrong version are named in the message', () => {
    assert.throws(() => gameRoster.parseRosterJson(JSON.stringify({ type: 'longlinh-thay-doi', v: 1, members: [] })), /không phải danh sách thành viên/);
    assert.throws(() => gameRoster.parseRosterJson(file([member('A')], { v: 2 })), /Phiên bản file không đúng/);
    assert.throws(() => gameRoster.parseRosterJson(JSON.stringify({ type: 'longlinh-danh-sach', v: 1 })), /không có danh sách "members"/);
    assert.throws(() => gameRoster.parseRosterJson(file([])), /không có thành viên/);
  });

  it('a BOM at the start does not break the file', () => {
    assert.equal(gameRoster.parseRosterJson(`﻿${file([member('A')])}`, CLASSES).members.length, 1);
  });

  it('a field that is an object or an array is a row error, not a stringified blob', () => {
    assert.throws(() => gameRoster.parseRosterJson(file([member('A', { status: { a: 1 } })]), CLASSES), /Dòng 1: "status" phải là chữ hoặc số/);
    assert.throws(() => gameRoster.parseRosterJson(file([member('A', { rank: ['x'] })]), CLASSES), /Dòng 1: "rank" phải là chữ hoặc số/);
    assert.throws(() => gameRoster.parseRosterJson(file(['A']), CLASSES), /Dòng 1: không đọc được/);
  });

  it('a field longer than its cap is rejected', () => {
    assert.throws(() => gameRoster.parseRosterJson(file([member('x'.repeat(gameRoster.NAME_MAX + 1))]), CLASSES), /"name" quá dài/);
    assert.throws(() => gameRoster.parseRosterJson(file([member('A', { rank: 'x'.repeat(gameRoster.TEXT_MAX + 1) })]), CLASSES), /"rank" quá dài/);
  });

  it('"__proto__" in the file does not reach a prototype, and only the five known fields are read', () => {
    const rows = [{ ...member('A'), __proto__: { polluted: 1 }, gameUid: '12345', discordName: 'x', note: 'y' }];
    const { members } = gameRoster.parseRosterJson(file(rows), CLASSES);
    assert.equal({}.polluted, undefined);
    assert.equal(Object.prototype.polluted, undefined);
    assert.deepEqual(Object.keys(members[0]), ['name', 'rank', 'className', 'daysInGuild', 'status', 'offDays']);
  });

  it('a "__proto__" written as a plain JSON key is ignored too', () => {
    const raw = `{"type":"longlinh-danh-sach","v":1,"members":[{"name":"A","rank":"x","className":"Thiết Y","daysInGuild":1,"status":"Online","__proto__":{"polluted":2}}]}`;
    const { members } = gameRoster.parseRosterJson(raw, CLASSES);
    assert.equal({}.polluted, undefined);
    assert.equal(members.length, 1);
  });
});

describe('rosterFileProblem', () => {
  const G = '123456789012345678';
  const at = new Date('2026-12-30T05:00:00.123Z');
  it('refuses a file of another server, whatever its date', () => {
    assert.equal(gameRoster.rosterFileProblem({ guildId: '999999999999999999', takenAt: null }, G, null).reason, 'other_guild');
  });
  it('refuses a file older than the latest import, to the millisecond; the same instant or later passes', () => {
    const older = new Date(at.getTime() - 1).toISOString();
    const p = gameRoster.rosterFileProblem({ guildId: G, takenAt: older }, G, at);
    assert.equal(p.reason, 'stale');
    assert.match(p.message, /bản mới hơn/);
    assert.equal(gameRoster.rosterFileProblem({ guildId: G, takenAt: at.toISOString() }, G, at), null);
    assert.equal(gameRoster.rosterFileProblem({ guildId: G, takenAt: new Date(at.getTime() + 1).toISOString() }, G, at), null);
  });
  it('nothing to compare (no takenAt, no guildId, no earlier import) is not a problem', () => {
    assert.equal(gameRoster.rosterFileProblem({ guildId: null, takenAt: null }, G, at), null);
    assert.equal(gameRoster.rosterFileProblem({ guildId: G, takenAt: at.toISOString() }, G, null), null);
  });
});
