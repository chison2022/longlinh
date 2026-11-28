// 📥 Nạp thay đổi on Discord: the upload form, the preview (✅ sẽ ghi / ⚠️ bỏ qua, within one message), the one-time token of
// ✅ Áp dụng, and the edit block the 📊 Báo cáo file carries for the page's ✏️ Sửa dữ liệu.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const db = require('../src/db');
const { setupDb, resetDb } = require('./pgdb');
const ri = require('../src/bot/interactions/reportImport');
const report = require('../src/bot/interactions/report');
const feed = require('../src/services/reportFeed');
const gr = require('../src/services/gameRosterService');
const { sid } = require('./helpers');
const { PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const admin = require('../src/bot/interactions/admin');

const G = '800000000000000021';
const fakeIx = (over = {}) => {
  const log = [];
  return {
    log,
    i: { guildId: G, user: { id: sid(1) }, editReply: async (p) => log.push(['editReply', p]), ...over },
  };
};
const textOf = (p) => (typeof p === 'string' ? p : p.content);

describe('📥 Nạp thay đổi', () => {
  it('the form has one required .json upload', () => {
    const m = ri.importModal().toJSON();
    assert.equal(m.custom_id, 'adm:rimpModal');
    assert.equal(m.components.length, 1);
    assert.equal(m.components[0].component.custom_id, 'file');
    assert.equal(m.components[0].component.required, true);
    assert.equal(m.components[0].component.max_values, 1);
  });

  it('the preview lists both groups, escapes names, never mentions, and the Apply button carries the count', () => {
    const items = [
      { change: { op: 'note', game: '*An*', from: '', to: '@everyone đi muộn' }, ok: true },
      { change: { op: 'cls', game: 'Bình', from: 'Tố Vấn', to: 'X' }, ok: false, reason: 'phái “X” không có trong danh sách phái của bang' },
    ];
    const p = ri.previewPayload({ token: 'abc', fileName: 'thay-doi.json', items, name: (id) => id, complete: true });
    assert.match(p.content, /✅ \*\*1\*\* sẽ ghi · ⚠️ \*\*1\*\* bỏ qua/);
    assert.match(p.content, /\\\*An\\\*/);
    assert.ok(!p.content.includes('@everyone'), 'mention broken by a zero-width space');
    assert.deepEqual(p.allowedMentions, { parse: [] });
    const buttons = p.components[0].toJSON().components.map((c) => [c.custom_id, c.label]);
    assert.deepEqual(buttons, [['adm:rimpok:abc', '✅ Áp dụng 1 thay đổi'], ['adm:rimpno:abc', '✖ Huỷ']]);
    const none = ri.previewPayload({ token: 't', fileName: 'f.json', items: [items[1]], name: (id) => id, complete: false });
    assert.deepEqual(none.components[0].toJSON().components.map((c) => c.custom_id), ['adm:rimpno:t'], 'nothing to write: no Apply');
  });

  it('a long preview stays within one message and says how many lines were cut', () => {
    const items = Array.from({ length: 400 }, (_, n) => ({ change: { op: 'note', game: `Nhân vật số ${n}`, from: '', to: 'ghi chú khá dài cho thử nghiệm độ dài tin nhắn' }, ok: true }));
    const p = ri.previewPayload({ token: 't', fileName: 'f.json', items, name: (id) => id, complete: true });
    assert.ok(p.content.length <= 2000, String(p.content.length));
    assert.match(p.content, /… và \d+ dòng nữa/);
  });

  it('✅ Áp dụng: an expired token clears the preview; another manager, another server or a double click is told apart and the preview stays; ✖ Huỷ drops it', async () => {
    const a = fakeIx();
    await ri.onApply(a.i, {}, 'nope');
    assert.equal(a.log[0][0], 'editReply');
    assert.equal(textOf(a.log[0][1]), ri.TEXTS.expired);
    ri._pending.set('tok', { guildId: G, userId: sid(2), fileName: 'f.json', parsed: { changes: [] }, at: Date.now() });
    const followUp = (log) => async (p) => log.push(['followUp', p]);
    const b = fakeIx();
    b.i.followUp = followUp(b.log);
    await ri.onApply(b.i, {}, 'tok');
    assert.deepEqual(b.log.map((l) => [l[0], l[1].content]), [['followUp', ri.TEXTS.notYours]], 'another manager cannot apply it');
    const g = fakeIx({ guildId: '800000000000000099', user: { id: sid(2) } });
    g.i.followUp = followUp(g.log);
    await ri.onApply(g.i, {}, 'tok');
    assert.equal(g.log[0][1].content, ri.TEXTS.notYours, 'nor from another server');
    ri._pending.get('tok').applying = true;
    const d = fakeIx({ user: { id: sid(2) } });
    d.i.followUp = followUp(d.log);
    await ri.onApply(d.i, {}, 'tok');
    assert.equal(d.log[0][1].content, ri.TEXTS.busy);
    ri._pending.get('tok').applying = false;
    const c = fakeIx({ user: { id: sid(2) } });
    await ri.onCancel(c.i, 'tok');
    assert.equal(textOf(c.log[0][1]), ri.TEXTS.cancelled);
    assert.ok(!ri._pending.has('tok'));
  });
});

describe('📊 Báo cáo edit block', () => {
  before(setupDb);
  beforeEach(async () => {
    await resetDb();
    await db.q('insert into guilds (id) values ($1)', [G]);
    await gr.saveImport({ guildId: G, source: 'f.xlsx', members: [{ name: 'An', className: 'Tố Vấn' }, { name: 'Bình', className: 'Tố Vấn' }] });
    await db.q("update game_characters set note = 'hay off' where guild_id = $1 and name = 'Bình'", [G]);
  });
  it('routing: 📥 opens the form with no defer; ✅ / ✖ edit the preview in place; a non-admin is refused and the buttons go', async () => {
    const MANAGE = new PermissionsBitField(PermissionFlagsBits.ManageGuild);
    const NOBODY = new PermissionsBitField(PermissionFlagsBits.SendMessages);
    const ix = (perms) => {
      const log = [];
      const i = {
        guildId: G, user: { id: sid(1) }, member: { roles: [], permissions: perms }, memberPermissions: perms,
        deferReply: async () => log.push(['deferReply']), deferUpdate: async () => log.push(['deferUpdate']),
        editReply: async (o) => log.push(['editReply', o]), reply: async (o) => log.push(['reply', o]), followUp: async (o) => log.push(['followUp', o]),
        showModal: async (m) => log.push(['showModal', m.toJSON().custom_id]),
      };
      return { i, log };
    };
    const open = ix(MANAGE);
    await admin.handle(open.i, ['adm', 'rimp']);
    assert.deepEqual(open.log, [['showModal', 'adm:rimpModal']]);
    const no = ix(MANAGE);
    await admin.handle(no.i, ['adm', 'rimpno', 'zzz']);
    assert.equal(no.log[0][0], 'deferUpdate');
    assert.equal(no.log[1][1].content, ri.TEXTS.cancelled);
    const ok = ix(NOBODY);
    await admin.handle(ok.i, ['adm', 'rimpok', 'zzz']);
    assert.equal(ok.log[0][0], 'deferUpdate');
    assert.match(ok.log[1][1].content, /không có quyền/);
    assert.deepEqual(ok.log[1][1].components, []);
    const form = ix(NOBODY);
    await admin.handle(form.i, ['adm', 'rimp']);
    assert.equal(form.log[0][0], 'reply');
  });
  it('people = tracked members + whoever is linked; ids, notes and the BaoDanh war keys', async () => {
    const config = { memberRoleId: 'R' };
    const infos = [
      { id: sid(1), name: 'Một', username: 'mot', bot: false, roleIds: ['R'], roleNames: [] },
      { id: sid(2), name: 'Hai', username: 'hai', bot: false, roleIds: [], roleNames: [] }, // no role but linked
      { id: sid(3), name: 'Ba', username: 'ba', bot: false, roleIds: [], roleNames: [] }, // no role, not linked
      { id: sid(4), name: 'Bot', username: 'bot', bot: true, roleIds: ['R'], roleNames: [] },
    ];
    const data = { match: { matched: [{ game: { name: 'An' }, discordId: sid(2) }] } };
    const tabs = [{ title: feed.MATRIX_TAB, warKeys: ['w1', 'w2#2'] }];
    const now = new Date('2026-11-27T10:00:00Z');
    const e = await report.editBlock({ guildId: G, config, infos, data, tabs, now });
    assert.deepEqual(e.people.map((p) => p.id), [sid(1), sid(2)]);
    assert.deepEqual(e.ids, { An: sid(2) });
    assert.deepEqual(e.notes, { Bình: 'hay off' });
    assert.deepEqual(e.warKeys, ['w1', 'w2#2']);
    assert.equal(e.at, now.toISOString());
    assert.equal(e.guildId, G);
  });
});
