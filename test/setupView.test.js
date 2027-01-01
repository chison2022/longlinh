const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const warService = require('../src/services/warService');
const { buildSetupView } = require('../src/bot/ui/panel');
const { setupView } = require('../src/bot/interactions/setup');
const { defaultConfig } = require('../src/services/guildConfigService');

const base = (over = {}) => ({ ...defaultConfig('G'), announceChannelId: 'c1', adminChannelId: 'c2', ...over });

describe('/setup main view: class roles, war schedule, dashboard', () => {
  afterEach(() => mock.restoreAll());

  it('says which classes have no Discord role of the same name, or that all do; a warning only when the gate hands out class roles', () => {
    const info = buildSetupView(base(), null, { classRoles: { total: 7, missing: ['Long Ngâm', 'Cửu Linh'] } }).content;
    assert.match(info, /^ℹ️ Role phái: 5\/7 phái có role trùng tên \(chưa có: Long Ngâm, Cửu Linh\)\. Không có role thì thành viên tự chọn phái lúc đăng ký\. Bấm ⚡ Cài nhanh để bot tạo, hoặc tự tạo role trùng tên\. Danh sách phái/m);
    const gate = buildSetupView(base({ features: { gate: true } }), null, { classRoles: { total: 7, missing: ['Long Ngâm'] } }).content;
    assert.match(gate, /^⚠️ Role phái: 6\/7 .*, và 🚪 Cổng vào không cấp được role phái\./m);
    assert.match(buildSetupView(base(), null, { classRoles: { total: 7, missing: [] } }).content, /^✅ Role phái: đủ 7\/7 phái có role trùng tên$/m);
    const many = Array.from({ length: 11 }, (_, i) => `P${i}`);
    assert.match(buildSetupView(base(), null, { classRoles: { total: 11, missing: many } }).content, /chưa có: P0, P1, P2, P3, P4, P5, P6, P7 và 3 phái khác\)/);
    assert.doesNotMatch(buildSetupView(base(), null, {}).content, /Role phái/, 'no guild: no line');
  });

  it('warns when the war is not created by itself, and where to turn it on', () => {
    assert.match(buildSetupView(base(), null, { schedule: { war: 'T7 20:00', open: '' } }).content, /^⚠️ Bang chiến: T7 20:00, tự mở đăng ký \*\*TẮT\*\*: bot không tự tạo bang chiến\. Bật ở bảng điều khiển → ⚙️ Cài đặt, ô "Tự mở đăng ký" \(vd: T2 12:00\), hoặc mỗi tuần bấm ⚔️ Tạo bang chiến$/m);
    assert.match(buildSetupView(base(), null, { schedule: { war: 'T7 20:00', open: 'T2 12:00' } }).content, /^✅ Bang chiến: T7 20:00, tự mở đăng ký T2 12:00$/m);
    assert.match(buildSetupView(base(), null, { schedule: { war: 'T7 20:00', open: 'T2 12:00', ping: true } }).content, /^✅ Bang chiến: T7 20:00, tự mở đăng ký T2 12:00 \(tag role thành viên\)$/m);
    assert.match(buildSetupView(base({ announceChannelId: null }), null, { schedule: { war: 'T7 20:00', open: 'T2 12:00' } }).content, /^⚠️ Bang chiến: .* \(cần kênh thông báo\)$/m);
  });

  it('says whether the dashboard was posted', () => {
    assert.match(buildSetupView(base(), null, {}).content, /^⚠️ Bảng điều khiển: chưa đăng \(chọn 2 kênh rồi bấm 📌 Đăng tất cả\)$/m);
    assert.match(buildSetupView(base({ panelChannelId: 'c2', panelMessageId: 'm1' }), null, {}).content, /^✅ Bảng điều khiển: đã đăng ở <#c2>$/m);
    assert.match(buildSetupView(base({ panelChannelId: 'old', panelMessageId: 'm1' }), null, {}).content, /^⚠️ Bảng điều khiển: đang ở <#old>, khác kênh admin\. Bấm 📌 Đăng tất cả để chuyển sang$/m);
  });

  it('setupView reads the class roles from the guild and the schedule from the config', async () => {
    mock.method(warService, 'getCurrentEvent', async () => null);
    const roles = new Map([['r1', { id: 'r1', name: 'Thiết Y' }], ['r2', { id: 'r2', name: 'tố vấn' }], ['G', { id: 'G', name: '@everyone' }]]);
    const guild = { id: 'G', roles: { cache: roles }, channels: { cache: new Map() }, members: { cache: new Map() } };
    const config = base({ classes: ['Thiết Y', 'Tố Vấn', 'Huyết Hà'] });
    const v = await setupView({ guild, guildId: 'G' }, config);
    assert.match(v.content, /^ℹ️ Role phái: 2\/3 phái có role trùng tên \(chưa có: Huyết Hà\)/m);
    assert.match(v.content, /^⚠️ Bang chiến: T7 20:00, tự mở đăng ký \*\*TẮT\*\*/m);
    const ping = await setupView({ guild, guildId: 'G' }, base({ schedule: { ...config.schedule, enabled: true, openDay: 1, openTime: '12:00', openPing: true } }));
    assert.match(ping.content, /^✅ Bang chiến: T7 20:00, tự mở đăng ký T2 12:00 \(tag role thành viên\)$/m, 'the +tag token is not shown raw');
  });
  it('setupView without a guild role cache: no class-role line, the schedule line is still there', async () => {
    mock.method(warService, 'getCurrentEvent', async () => null);
    const v = await setupView({ guild: null, guildId: 'G' }, base());
    assert.doesNotMatch(v.content, /Role phái/);
    assert.match(v.content, /^⚠️ Bang chiến:/m);
  });
});

describe('/setup sub-views', () => {
  const guildWith = (perms) => ({ id: 'G', members: { me: {} }, channels: { cache: new Map([['v1', { permissionsFor: () => ({ has: (flag) => perms.includes(flag) }) }]]) } });
  const { PermissionFlagsBits: P } = require('discord.js');

  it('the voice channel is checked for Xem kênh + Kết nối, not for the text-channel permissions', () => {
    const ok = buildSetupView(base({ hangChannelId: 'v1' }), null, { view: 'voice', guild: guildWith([P.ViewChannel, P.Connect]) });
    assert.match(ok.content, /^✅ Kênh: <#v1>$/m);
    const noConnect = buildSetupView(base({ hangChannelId: 'v1' }), null, { view: 'voice', guild: guildWith([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles]) });
    assert.match(noConnect.content, /^⚠️ Kênh: <#v1>\. Bot thiếu quyền: Kết nối$/m);
  });

  it('the gate request channel is checked for the card permissions (no files needed)', () => {
    const guild = (perms) => ({ id: 'G', members: { me: {} }, channels: { cache: new Map([['g1', { permissionsFor: () => ({ has: (flag) => perms.includes(flag) }) }]]) } });
    const cfg = base({ gateAdminChannelId: 'g1', features: { gate: true } });
    assert.match(buildSetupView(cfg, null, { view: 'gate', guild: guild([P.ViewChannel, P.SendMessages, P.EmbedLinks]) }).content, /^✅ Kênh nhận yêu cầu: <#g1>$/m);
    assert.match(buildSetupView(cfg, null, { view: 'gate', guild: guild([P.ViewChannel, P.EmbedLinks]) }).content, /^⚠️ Kênh nhận yêu cầu: <#g1>\. Bot thiếu quyền: Gửi tin nhắn$/m);
  });

  it('⚙️ Nâng cao only offers to turn on what is still off', () => {
    const allOn = base({ features: { events: true, mailbox: true, gate: true, voiceHang: true } });
    assert.doesNotMatch(buildSetupView(allOn, null, { view: 'adv' }).content, /Muốn thêm/);
    assert.match(buildSetupView(base({ features: { events: true, mailbox: false, gate: false, voiceHang: true } }), null, { view: 'adv' }).content, /^Muốn thêm 📮 \/ 🚪 ở đây: bật ở 🧩 Tính năng trước\.$/m);
  });
});
