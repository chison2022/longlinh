// ⚡ Cài nhanh (src/bot/quickSetup.js): name guessing, the safety filters, the first-run gating and the summary.
const { describe, it, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits: P, ChannelType } = require('discord.js');
const { vn } = require('./helpers');
const guildConfigService = require('../src/services/guildConfigService');
const warService = require('../src/services/warService');
const postAll = require('../src/bot/postAll');
const { buildSetupView } = require('../src/bot/ui/panel');
const { assertMessage } = require('./discordLimits');
const qs = require('../src/bot/quickSetup');
const { createClassRoles, createPlainRole } = require('../src/bot/gateRoles');

const G = 'G';
const perms = (list) => ({ has: (f) => list.includes(f) });
const BOT_CHANNEL = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles];

// channels: [{ id, name, seen: [role ids that may view], bot: false = the bot lacks its permissions, type }]
// roles: [{ id, name, position, perms: [flags], managed }]
function makeGuild({ channels = [], roles = [], manageRoles = true, botTop = 50, failCreate = null } = {}) {
  const everyone = { id: G, name: '@everyone', position: 0, permissions: perms([]) };
  const roleMap = new Map([[G, everyone]]);
  for (const r of roles) roleMap.set(r.id, { position: 1, managed: false, ...r, permissions: perms(r.perms || []) });
  const me = { id: 'BOT', permissions: perms(manageRoles ? [P.ManageRoles] : []), roles: { highest: { position: botTop } } };
  const created = [];
  const guild = {
    id: G,
    members: { me },
    roles: {
      cache: roleMap,
      everyone,
      create: async (o) => {
        if (failCreate && failCreate(o)) throw new Error('Missing Access');
        const role = { id: `new${created.length + 1}`, name: o.name, position: 1, managed: false, permissions: perms([]) };
        created.push(o);
        roleMap.set(role.id, role);
        return role;
      },
    },
    created,
  };
  const chMap = new Map();
  channels.forEach((c, i) => {
    chMap.set(c.id, {
      id: c.id,
      name: c.name,
      type: c.type ?? ChannelType.GuildText,
      rawPosition: c.pos ?? i,
      parent: null,
      permissionsFor: (who) => (who === me ? perms(c.bot === false ? [] : BOT_CHANNEL) : perms((c.seen || []).includes(who.id) ? [P.ViewChannel] : [])),
    });
  });
  guild.channels = { cache: chMap };
  return guild;
}

const NOW = vn(2026, 10, 6, 10, 0); // a Tuesday: inside the Monday 12:00 -> Saturday 18:00 registration window
const SUNDAY = vn(2026, 10, 11, 10, 0); // after the Saturday war: the next window opens on Monday

let config;
let stored; // what guildConfigService.getConfig returns for the fresh re-read
let writes;
let posted;

beforeEach(() => {
  config = { ...guildConfigService.defaultConfig(G), classes: ['Thiết Y', 'Tố Vấn'] };
  stored = null; // default: the re-read returns `config`
  writes = [];
  posted = [];
  mock.method(guildConfigService, 'getConfig', async () => stored || config);
  mock.method(guildConfigService, 'updateConfig', async (_id, patch) => {
    writes.push(patch);
    return { ...(stored || config), ...patch };
  });
  mock.method(postAll, 'postAllPanels', async (_client, cfg) => {
    posted.push(cfg);
    return [];
  });
  mock.method(warService, 'getCurrentEvent', async () => null);
});

const fullGuild = (extra = {}) =>
  makeGuild({
    channels: [
      { id: 'chat', name: 'chat-chung', seen: [G] },
      { id: 'war', name: '⚔️・bang-chiến', seen: [G] },
      { id: 'adm', name: 'admin-bang', seen: [] },
    ],
    roles: [{ id: 'mem', name: 'Thành Viên', position: 5 }],
    ...extra,
  });

describe('name matching', () => {
  it('looseName drops diacritics, đ, emoji and punctuation', () => {
    assert.equal(qs.looseName('⚔️・Bang-Chiến_Đêm'), 'bang chien dem');
  });
  it('whole words only; an exact name beats a longer one; the earlier keyword wins', () => {
    const keys = ['thanh vien', 'member', 'bang chung'];
    assert.equal(qs.matchScore('Meme', keys), null);
    assert.equal(qs.matchScore('Non-member', keys), 3 + 1, 'contains "member" as a whole word');
    assert.equal(qs.matchScore('Membership', keys), null);
    assert.ok(qs.matchScore('Thành viên', keys) < qs.matchScore('Thành viên VIP', keys));
    assert.ok(qs.matchScore('member', keys) < qs.matchScore('Thành viên cũ', keys));
  });
});

describe('guessing channels and roles', () => {
  it('announce: a keyword channel members can see and the bot can post in; the admin channel: hidden from @everyone and members', () => {
    const guild = fullGuild();
    const mem = guild.roles.cache.get('mem');
    assert.equal(qs.guessAnnounce(guild, mem).channel.id, 'war');
    assert.equal(qs.guessAdmin(guild, mem, 'war').id, 'adm');
  });
  it('skips channels the bot cannot post in, and an "admin" channel members can see', () => {
    const guild = makeGuild({
      channels: [
        { id: 'war', name: 'bang-chien', seen: [G], bot: false },
        { id: 'ask', name: 'hoi-admin', seen: ['mem'] },
      ],
      roles: [{ id: 'mem', name: 'Thành viên' }],
    });
    const mem = guild.roles.cache.get('mem');
    assert.deepEqual(qs.guessAnnounce(guild, mem), { channel: null, hidden: null });
    assert.equal(qs.guessAdmin(guild, mem, null), null, 'members can read #hoi-admin');
  });
  it('a keyword channel only the member role sees is used; one nobody but admins sees is reported as hidden', () => {
    const guild = makeGuild({ channels: [{ id: 'war', name: 'bang-chien', seen: ['mem'] }], roles: [{ id: 'mem', name: 'Thành viên' }] });
    assert.equal(qs.guessAnnounce(guild, guild.roles.cache.get('mem')).channel.id, 'war');
    const res = qs.guessAnnounce(guild, null);
    assert.equal(res.channel, null);
    assert.equal(res.hidden.id, 'war');
  });
  it('member role: skips bot roles, roles with power, roles above the bot, and the guest / stranger roles', () => {
    const guild = makeGuild({
      roles: [
        { id: 'bot', name: 'Member Bot', managed: true },
        { id: 'pow', name: 'Thành viên', perms: [P.ManageMessages] },
        { id: 'high', name: 'Member', position: 60 },
        { id: 'guest', name: 'Khách thành viên' },
        { id: 'ok', name: 'Bang chúng' },
      ],
    });
    assert.equal(qs.guessMemberRole(guild, { ...config, guestRoleId: 'guest' }).id, 'ok');
  });
  it('manager roles are only hints', () => {
    const guild = makeGuild({ roles: [{ id: 'bc', name: 'Bang Chủ', position: 9 }, { id: 'x', name: 'Admin Minecraft Bot', managed: true }] });
    assert.deepEqual(qs.managerHints(guild).map((r) => r.id), ['bc']);
  });
  it('isFresh: nothing chosen or posted for any feature, gate off', () => {
    assert.equal(qs.isFresh(config), true);
    assert.equal(qs.isFresh({ ...config, gnChannelId: 'x' }), false);
    assert.equal(qs.isFresh({ ...config, gateEnabled: true }), false);
  });
});

describe('runQuickSetup', () => {
  it('a fresh server: channels and member role set, class roles created, auto-open on (schedule kept whole), panels posted', async () => {
    const guild = fullGuild();
    const res = await qs.runQuickSetup({}, guild, config, SUNDAY);
    assert.equal(writes.length, 1);
    const patch = writes[0];
    assert.equal(patch.announceChannelId, 'war');
    assert.equal(patch.adminChannelId, 'adm');
    assert.equal(patch.memberRoleId, 'mem');
    assert.deepEqual(patch.schedule, { ...config.schedule, enabled: true, openDay: 1, openTime: '12:00' }, 'warDay, warTime, lock kept');
    assert.equal(patch.adminRoleIds, undefined, 'manager roles are never written');
    assert.deepEqual(patch.quickSetup, { eligible: true, memberRole: SUNDAY.toISOString(), schedule: SUNDAY.toISOString() });
    assert.deepEqual(guild.created.map((o) => o.name), ['Thiết Y', 'Tố Vấn']);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].announceChannelId, 'war');
    const text = res.lines.join('\n');
    assert.match(text, /✅ Kênh thông báo: <#war>/);
    assert.match(text, /➕ Đã tạo 2 role phái/);
    assert.match(text, /✅ Tự mở đăng ký: T2 12:00/);
    assert.doesNotMatch(text, /📣/, 'Sunday: the window is not open yet');
  });
  it('missing channels: nothing created, the summary says what to create (❌ lines first)', async () => {
    const guild = makeGuild({ roles: [{ id: 'mem', name: 'Thành viên' }] });
    const res = await qs.runQuickSetup({}, guild, config, SUNDAY);
    assert.equal(writes[0].announceChannelId, undefined);
    assert.equal(writes[0].adminChannelId, undefined);
    assert.match(res.lines[1], /^❌ Kênh thông báo: chưa có\. Tạo kênh #bang-chien/);
    assert.match(res.lines[2], /^❌ Kênh admin: chưa có\. Tạo kênh #admin-bang/);
  });
  it('no member role: creates "Thành viên"; without Manage Roles it says so and retries on the next press', async () => {
    let guild = fullGuild({ roles: [] });
    await qs.runQuickSetup({}, guild, config, SUNDAY);
    assert.equal(guild.created[0].name, 'Thành viên');
    assert.deepEqual(guild.created[0].permissions, []);
    assert.equal(writes[0].memberRoleId, 'new1');

    writes = [];
    guild = fullGuild({ roles: [], manageRoles: false });
    const res = await qs.runQuickSetup({}, guild, config, SUNDAY);
    assert.equal(writes[0].memberRoleId, undefined);
    assert.equal(writes[0].quickSetup.memberRole, null, 'not marked: the next press tries again');
    assert.match(res.lines.join('\n'), /❌ Role thành viên: không tạo được \(bot thiếu quyền Quản lý vai trò\)/);
  });
  it('never overwrites a setting, and a server set up before never gets the member-role / schedule steps', async () => {
    config = { ...config, announceChannelId: 'old', adminChannelId: 'oldadm', panelMessageId: 'p', panelChannelId: 'oldadm' };
    const res = await qs.runQuickSetup({}, fullGuild(), config, SUNDAY);
    const patch = writes[0];
    assert.deepEqual(Object.keys(patch), ['quickSetup']);
    assert.equal(patch.quickSetup.eligible, false);
    assert.match(res.lines.join('\n'), /đã được cài từ trước nên ⚡ không đổi role thành viên và lịch/);
  });
  it('a step that wrote never runs again: a member role or an auto-open cleared later stays cleared', async () => {
    config = { ...config, quickSetup: { eligible: true, memberRole: 'x', schedule: 'y' } };
    await qs.runQuickSetup({}, fullGuild(), config, SUNDAY);
    assert.equal(writes[0].memberRoleId, undefined);
    assert.equal(writes[0].schedule, undefined);
  });
  it('the schedule: not enabled when Monday 12:00 falls after the lock deadline; warns when this week is already open', async () => {
    config = { ...config, schedule: { ...config.schedule, warDay: 1, warTime: '13:00', lockBeforeHours: 2 } };
    let res = await qs.runQuickSetup({}, fullGuild(), config, SUNDAY);
    assert.equal(writes[0].schedule, undefined);
    assert.match(res.lines.join('\n'), /❌ Tự mở đăng ký: T2 12:00 rơi sau hạn chốt/);

    writes = [];
    config = { ...guildConfigService.defaultConfig(G), classes: [] };
    res = await qs.runQuickSetup({}, fullGuild(), config, NOW);
    assert.match(res.lines.join('\n'), /📣 Tuần này đang trong giờ đăng ký: bot sẽ đăng bài báo danh ở <#war>/);

    writes = [];
    warService.getCurrentEvent.mock.mockImplementation(async () => ({ status: 'published' }));
    res = await qs.runQuickSetup({}, fullGuild(), config, NOW);
    assert.doesNotMatch(res.lines.join('\n'), /📣/, 'this week already has its war');
  });
  it('the re-read wins: a key another admin set meanwhile is not patched, the schedule is built from the re-read', async () => {
    stored = { ...config, announceChannelId: 'picked', schedule: { ...config.schedule, warTime: '21:00' } };
    const res = await qs.runQuickSetup({}, fullGuild(), config, SUNDAY);
    assert.equal(writes[0].announceChannelId, undefined);
    assert.equal(writes[0].schedule.warTime, '21:00');
    assert.match(res.lines.join('\n'), /ℹ️ Kênh thông báo: bỏ qua, vừa có người chọn/);
    assert.doesNotMatch(res.lines.join('\n'), /✅ Kênh thông báo/);
  });
  it('another press stored its markers meanwhile: its eligibility is kept and the markers add up', async () => {
    stored = { ...config, quickSetup: { eligible: true, memberRole: null, schedule: 'earlier' } };
    await qs.runQuickSetup({}, fullGuild(), config, SUNDAY);
    assert.deepEqual(writes[0].quickSetup, { eligible: true, memberRole: SUNDAY.toISOString(), schedule: 'earlier' });
    assert.equal(writes[0].schedule, undefined, 'the schedule step already ran in the other press');
  });
  it('a created member role that another admin made unnecessary meanwhile is reported, not chosen', async () => {
    stored = { ...config, memberRoleId: 'picked' };
    const res = await qs.runQuickSetup({}, fullGuild({ roles: [] }), config, SUNDAY);
    assert.equal(writes[0].memberRoleId, undefined);
    assert.match(res.lines.join('\n'), /ℹ️ Đã tạo role <@&new1> nhưng không dùng: server đã có role thành viên/);
  });
  it('a keyword announce channel the members cannot see: the ❌ line says so instead of "create it"', async () => {
    const guild = makeGuild({ channels: [{ id: 'war', name: 'bang-chien', seen: [] }], roles: [{ id: 'mem', name: 'Thành viên' }] });
    const res = await qs.runQuickSetup({}, guild, config, SUNDAY);
    assert.match(res.lines.join('\n'), /❌ Kênh thông báo: thấy <#war> nhưng thành viên chưa xem được\. Mở quyền Xem kênh cho <@&mem> rồi bấm ⚡ lại/);
  });
  it('the panels: a failed post joins the ❌ lines; the returned config is re-read after the posts (the dashboard ids)', async () => {
    postAll.postAllPanels.mock.mockImplementation(async () => {
      stored = { ...config, panelChannelId: 'adm', panelMessageId: 'p1' };
      return [
        { key: 'dashboard', label: '🏯 Bảng điều khiển', status: 'ok', action: 'posted', channelId: 'adm' },
        { key: 'gn', label: '🎮 Bảng liên kết tên', status: 'error', channelId: 'war', reason: 'bot thiếu quyền ở kênh này' },
      ];
    });
    const res = await qs.runQuickSetup({}, fullGuild(), config, SUNDAY);
    assert.equal(res.config.panelMessageId, 'p1');
    const firstOk = res.lines.findIndex((l) => l.startsWith('✅'));
    const panelErr = res.lines.findIndex((l) => l.startsWith('❌ 🎮 Bảng liên kết tên'));
    assert.ok(panelErr > 0 && panelErr < firstOk, res.lines.join('|'));
  });
  it('a second press while one runs is told to wait', async () => {
    let release;
    guildConfigService.getConfig.mock.mockImplementationOnce(() => new Promise((r) => { release = () => r(config); }));
    const first = qs.runQuickSetup({}, fullGuild(), config, SUNDAY);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(await qs.runQuickSetup({}, fullGuild(), config, SUNDAY), { busy: true });
    release();
    assert.ok((await first).lines);
  });
  it('with 25 classes the summary still fits, ❌ lines first, in the 2000-char /setup view', async () => {
    config = { ...config, classes: Array.from({ length: 25 }, (_, i) => `Phái Số ${i + 1} Có Tên Rất Dài`) };
    const guild = makeGuild({ roles: [{ id: 'mem', name: 'Thành viên' }], failCreate: (o) => o.name.endsWith('Dài') });
    const res = await qs.runQuickSetup({}, guild, config, SUNDAY);
    const classRoles = { total: 25, missing: config.classes };
    const view = buildSetupView(config, res.lines.join('\n'), { classRoles, noteFirst: true, schedule: { war: 'T7 20:00', open: '', ping: false } });
    assertMessage(view);
    assert.ok(view.content.length <= 2000);
    assert.ok(view.content.includes('❌ Kênh thông báo'), 'the ❌ lines survive the cut');
    assert.ok(view.content.includes('❌ Role phái: 25 role không tạo được'));
  });
});

describe('role creation helpers', () => {
  it('createPlainRole / createClassRoles: no bot, no Manage Roles, a failure per class', async () => {
    assert.deepEqual(await createPlainRole({ members: {} }, { name: 'x', color: 1 }, 'r'), { problem: 'no_bot' });
    assert.equal((await createClassRoles(makeGuild({ manageRoles: false }), ['A'], 'r')).problem, 'no_manage_roles');
    const guild = makeGuild({ roles: [{ id: 'a', name: 'Thiết Y' }], failCreate: (o) => o.name === 'Tố Vấn' });
    const res = await createClassRoles(guild, ['Thiết Y', 'Tố Vấn', 'Huyết Hà'], 'r');
    assert.deepEqual(res.created, ['Huyết Hà'], 'Thiết Y already has a role');
    assert.deepEqual(res.failed, [{ name: 'Tố Vấn', error: 'Missing Access' }]);
  });
  it('createClassRoles runs one guild at a time: a second call meanwhile is busy', async () => {
    let release;
    const guild = makeGuild();
    guild.roles.create = (o) => new Promise((r) => { release = () => r({ id: 'x', name: o.name }); });
    const first = createClassRoles(guild, ['A'], 'r');
    assert.equal((await createClassRoles(guild, ['A'], 'r')).problem, 'busy');
    release();
    assert.deepEqual((await first).created, ['A']);
  });
});

describe('/setup intro', () => {
  it('the intro has only ⚡ Cài nhanh and ✏️ Tự chọn (setup:main draws the full view)', () => {
    const view = buildSetupView(config, null, { view: 'intro' });
    const { rows } = assertMessage(view);
    assert.deepEqual(rows[0].components.map((c) => c.custom_id), ['setup:quick', 'setup:main']);
    assert.match(view.content, /⚡ Cài nhanh/);
  });
});
