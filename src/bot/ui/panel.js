const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  ChannelType,
  ContainerBuilder,
  PermissionFlagsBits,
} = require('discord.js');
const { STATUS_LABELS } = require('../../services/warService');
const { discordTs } = require('../../utils/time');
const { truncate, textDisplay, separator, v2Payload } = require('./common');
const { missingLine } = require('../eventStats');
const { headcountLines } = require('../../services/headcountService');
const { isOn, FEATURES, enabledLine } = require('../../services/features');

const PANEL_COLOR = 0x9b59b6;

const button = (id, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

// The admin dashboard: ONE live Components V2 message (refreshed by bot/refresher.js).
// `event` = the current war event or null; `stats` = eventStats() of it; `game` = { count, at } of the last in-game roster import;
// `roleEmpty` = the member role is set but nobody holds it (the member cache is complete): the "⏳ chưa đăng ký" count is left out and this is said instead.
// `headcount` = { official, apprentice } of the latest game roster (null without a roster: no quân số line); `rosterTarget` = the wanted number of official members.
// The customIds are the same as the first (embed) dashboard had, so an old dashboard keeps working until it is redrawn.
function buildPanel({ event = null, stats = null, game = null, roleEmpty = false, headcount = null, rosterTarget, config = null } = {}) {
  const lines = [];
  if (event && stats) {
    lines.push(`⚔️ **${truncate(event.title, 150)}** · ${STATUS_LABELS[event.status] || event.status}`);
    if (event.status === 'open') {
      const deadline = new Date(event.deadlineAt);
      lines.push(`⏰ Chốt ${discordTs(deadline, 't')} ${discordTs(deadline, 'd')} (${discordTs(deadline, 'R')})`);
    }
    lines.push(
      `✅ **${stats.join}**/${stats.capacity} đi · ❌ ${stats.absent} vắng${stats.unregistered === null ? '' : ` · ⏳ ${stats.unregistered} chưa đăng ký`}`
    );
    lines.push(...stats.missing.map(missingLine));
  } else {
    lines.push('⚔️ Chưa có bang chiến tuần này');
  }
  const has = Boolean(event);
  const locked = has && event.status === 'locked';
  const canLock = has && (event.status === 'open' || event.status === 'locked');
  const canPublish = has && event.status !== 'done';
  const member = ['👥 **Thành viên**'];
  if (roleEmpty) member.push('⚠️ Role thành viên chưa có ai');
  if (game) member.push(`🎮 Game: ${game.count} người · cập nhật ${discordTs(new Date(game.at), 'R')}`);
  member.push(...headcountLines(headcount, rosterTarget));

  const container = new ContainerBuilder()
    .setAccentColor(PANEL_COLOR)
    .addTextDisplayComponents(textDisplay('### 🏯 Bảng điều khiển'), textDisplay(lines.join('\n')))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        button('adm:create', '⚔️ Tạo bang chiến', ButtonStyle.Primary),
        locked ? button('adm:lock', '🟢 Mở lại', ButtonStyle.Success) : button('adm:lock', '🔒 Chốt', ButtonStyle.Secondary, !canLock),
        button(has ? `tm:pub:${event._id}` : 'tm:pub', '📢 Công bố', ButtonStyle.Primary, !canPublish),
        button('adm:regexp', '📋 Dữ liệu đăng ký', ButtonStyle.Secondary, !has)
      )
    )
    .addSeparatorComponents(separator())
    .addTextDisplayComponents(textDisplay(member.join('\n')))
    .addActionRowComponents(
      new ActionRowBuilder().addComponents(
        button('adm:unreg', '👥 Chưa đăng ký'),
        button('adm:game', '🎮 Thành viên game'),
        button('adm:report', '📊 Báo cáo')
      )
    )
    .addActionRowComponents(new ActionRowBuilder().addComponents(button('adm:settings', '⚙️ Cài đặt'), button('adm:offcfg', '🎚️ Ngưỡng')))
    .addTextDisplayComponents(textDisplay('-# Chỉ quản lý dùng được các nút này.'));
  return v2Payload([container]);
}

// Permissions the bot needs in the announce / admin channel, with their Vietnamese names.
const CHANNEL_PERMISSIONS = [
  ['ViewChannel', 'Xem kênh'],
  ['SendMessages', 'Gửi tin nhắn'],
  ['EmbedLinks', 'Nhúng liên kết'],
  ['AttachFiles', 'Đính kèm tệp'],
];

// What the bot needs in a channel where it only posts cards (no files): the gate requests, the mailbox inbox.
const CARD_PERMISSIONS = CHANNEL_PERMISSIONS.filter(([flag]) => flag !== 'AttachFiles');

// What the bot needs in the voice channel it sits in.
const VOICE_PERMISSIONS = [
  ['ViewChannel', 'Xem kênh'],
  ['Connect', 'Kết nối'],
];

// Names of the permissions (`wanted`, default CHANNEL_PERMISSIONS) the bot lacks in `channel`; null when the channel is unknown.
function missingPermissions(guild, channel, wanted = CHANNEL_PERMISSIONS) {
  if (!channel || !guild || !guild.members || !guild.members.me || typeof channel.permissionsFor !== 'function') return null;
  const perms = channel.permissionsFor(guild.members.me);
  if (!perms) return null;
  return wanted.filter(([flag]) => !perms.has(PermissionFlagsBits[flag])).map(([, name]) => name);
}

function channelLine(label, id, guild, wanted = CHANNEL_PERMISSIONS) {
  if (!id) return `⚠️ ${label}: _chưa chọn_`;
  const channel = guild && guild.channels && guild.channels.cache ? guild.channels.cache.get(id) : null;
  if (guild && !channel) return `⚠️ ${label}: <#${id}>. Bot không thấy kênh này.`;
  const missing = missingPermissions(guild, channel, wanted);
  if (missing && missing.length) return `⚠️ ${label}: <#${id}>. Bot thiếu quyền: ${missing.join(', ')}`;
  return `✅ ${label}: <#${id}>`;
}

// Ephemeral /setup view; selects show current values. `ctx` = { guild?, memberCount?, moveEvent?, classRoles?, schedule? }:
//  - guild: the bot's permissions in the announce / admin channel are checked (when given),
//  - memberCount: members with the member role (only when the member cache is known to be complete),
//  - botRoleIds: the chosen manager roles that belong to a bot / integration (nobody can hold them like a normal role),
//  - moveEvent: an open/locked event whose message sits in another channel -> a "Chuyển bài" button,
//  - classRoles: { total, missing: [class names] } = which classes have no Discord role of the same name (the class is read from it;
//    without one the member picks the class once, and the 🚪 gate cannot hand out a class role),
//  - schedule: { war, open, ping } = formatSettings strings without the +tag token (open '' = the war is not created by itself).
// The second /setup screen (ctx.view === 'gn'): where the member panel "🎮 Liên kết tên trong game" goes.
function buildGnSetupView(config, note, ctx = {}) {
  const chan = new ChannelSelectMenuBuilder()
    .setCustomId('setup:gnchan')
    .setPlaceholder('Kênh liên kết tên trong game')
    .setChannelTypes(ChannelType.GuildText);
  if (config.gnChannelId) chan.setDefaultChannels(config.gnChannelId);
  const lines = [
    '**🎮 Bảng liên kết tên trong game**',
    'Thành viên tự chọn nhân vật của mình trong game ở bảng này (dùng lúc nào cũng được).',
    config.gnChannelId ? channelLine('Kênh', config.gnChannelId, ctx.guild) : '⚠️ Kênh: _chưa chọn_',
    config.gnPanelMessageId ? '✅ Bảng đã đăng. Bấm nút bên dưới để làm mới (hoặc đăng lại nếu bị xoá).' : 'Chưa đăng bảng.',
  ];
  if (note) lines.push('', note);
  return {
    content: lines.join('\n'),
    allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(chan),
      new ActionRowBuilder().addComponents(button('setup:gnpost', '📌 Đăng / làm mới bảng liên kết tên', ButtonStyle.Success, !config.gnChannelId), button('setup:main', '↩ Quay lại')),
    ],
  };
}

// The third /setup screen (ctx.view === 'mb'): the "📮 Hòm thư góp ý" panel channel and the inbox channel where managers read the letters.
// ctx.mailReady = the owner's public key is installed (anonymous letters possible).
function buildMailSetupView(config, note, ctx = {}) {
  const inboxId = config.mailInboxChannelId || config.adminChannelId;
  const chan = new ChannelSelectMenuBuilder().setCustomId('setup:mbchan').setPlaceholder('Kênh đặt bảng hòm thư (thành viên thấy nút gửi)').setChannelTypes(ChannelType.GuildText);
  if (config.mailChannelId) chan.setDefaultChannels(config.mailChannelId);
  const inbox = new ChannelSelectMenuBuilder().setCustomId('setup:mbinbox').setPlaceholder('Kênh nhận thư (quản lý đọc), mặc định = kênh admin').setChannelTypes(ChannelType.GuildText);
  if (inboxId) inbox.setDefaultChannels(inboxId);
  const lines = [
    '**📮 Hòm thư góp ý**',
    'Thành viên gửi góp ý (có thể ẩn danh) từ bảng này. Thư hiện ở kênh nhận thư để quản lý xem và trả lời.',
    config.mailChannelId ? channelLine('Kênh bảng', config.mailChannelId, ctx.guild) : '⚠️ Kênh bảng: _chưa chọn_',
    inboxId ? channelLine(`Kênh nhận thư${config.mailInboxChannelId ? '' : ' (= kênh admin)'}`, inboxId, ctx.guild, CARD_PERMISSIONS) : '⚠️ Kênh nhận thư: _chưa chọn_ (và chưa có kênh admin)',
    ctx.mailReady ? `🔑 Thư ẩn danh: sẵn sàng${ctx.mailFingerprint ? ` · dấu vân tay khoá: \`${ctx.mailFingerprint}\` (so với lúc chạy mail:keygen)` : ''}` : '⚠️ Thư ẩn danh: chưa bật (chưa có config/mailbox-public.pem, chủ bot chạy `npm run mail:keygen`). Gửi kèm tên vẫn dùng được.',
    config.mailPanelMessageId ? '✅ Bảng đã đăng. Bấm nút bên dưới để làm mới (hoặc đăng lại nếu bị xoá).' : 'Chưa đăng bảng.',
  ];
  if (note) lines.push('', note);
  return {
    content: lines.join('\n'),
    allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(chan),
      new ActionRowBuilder().addComponents(inbox),
      new ActionRowBuilder().addComponents(button('setup:mbpost', '📌 Đăng / làm mới bảng hòm thư', ButtonStyle.Success, !config.mailChannelId || !inboxId), button('setup:main', '↩ Quay lại')),
    ],
  };
}

// The fourth /setup screen (ctx.view === 'ev'): the watched channel (a manager's post there becomes an event, its card answers the post) and where
// managers handle events (the shortfall notice and the persistent panel; unset = the admin channel, and the line says so). ctx.watchOn = false: the bot
// logged in without the Message Content intent. (The old "card channel" eventChannelId has no picker any more: only a fallback for older events.)
function buildEventSetupView(config, note, ctx = {}) {
  const adminId = config.eventAdminChannelId || config.adminChannelId;
  const admin = new ChannelSelectMenuBuilder().setCustomId('setup:evadmin').setPlaceholder('Kênh quản lý sự kiện (bảng quản lý, tin thiếu người)').setChannelTypes(ChannelType.GuildText);
  if (config.eventAdminChannelId) admin.setDefaultChannels(config.eventAdminChannelId);
  const watch = new ChannelSelectMenuBuilder().setCustomId('setup:evwatch').setPlaceholder('Kênh đăng bài sự kiện (bài của quản lý ở đây được mở báo danh)').setChannelTypes(ChannelType.GuildText).setMinValues(0).setMaxValues(1);
  if (config.eventWatchChannelId) watch.setDefaultChannels(config.eventWatchChannelId);
  const watchLine = !config.eventWatchChannelId
    ? '⚠️ Kênh đăng bài sự kiện: _chưa chọn_ (chưa có cách tạo sự kiện mới)'
    : ctx.watchOn === false
      ? `⚠️ Kênh đăng bài sự kiện: <#${config.eventWatchChannelId}>. Bot chưa đọc được bài: bật **Message Content Intent** ở Discord Developer Portal → Bot rồi khởi động lại bot.`
      : channelLine('Kênh đăng bài sự kiện', config.eventWatchChannelId, ctx.guild);
  const lines = [
    '**🎉 Sự kiện**',
    '• Quản lý đăng bài sự kiện ở kênh đăng bài: bot trả lời ngay dưới bài bằng thẻ điểm danh (✅ / ❌ và số người đã tick). Bài có ghi giờ thì bot tự nhắc và tự chốt theo giờ đó; không ghi giờ thì quản lý tự bấm chốt.',
    '• Bảng quản lý ở kênh quản lý sự kiện: xem, sửa, chốt, huỷ, nhắc các sự kiện đang mở.',
    watchLine,
    adminId ? channelLine(`Kênh quản lý sự kiện${config.eventAdminChannelId ? '' : ' (mặc định: kênh admin)'}`, adminId, ctx.guild) : '⚠️ Kênh quản lý sự kiện: _chưa chọn_ (và chưa có kênh admin)',
    config.eventPanelMessageId ? '✅ Bảng quản lý đã đăng. Bấm nút bên dưới để làm mới (hoặc đăng lại nếu bị xoá).' : 'Chưa đăng bảng quản lý.',
  ];
  if (note) lines.push('', note);
  return {
    content: lines.join('\n'),
    allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(watch),
      new ActionRowBuilder().addComponents(admin),
      new ActionRowBuilder().addComponents(button('setup:evpost', '📌 Đăng / làm mới bảng quản lý sự kiện', ButtonStyle.Success, !adminId), button('setup:main', '↩ Quay lại')),
    ],
  };
}

// The fifth /setup screen (ctx.view === 'gate'): the new-member gate. ctx.health = gateHealth(config, guild) lines [{ ok, text }].
function buildGateSetupView(config, note, ctx = {}) {
  const gateChan = new ChannelSelectMenuBuilder().setCustomId('setup:gatechan').setPlaceholder('Kênh cổng vào (người mới chỉ thấy kênh này)').setChannelTypes(ChannelType.GuildText);
  if (config.gateChannelId) gateChan.setDefaultChannels(config.gateChannelId);
  const adminId = config.gateAdminChannelId || config.adminChannelId;
  const admin = new ChannelSelectMenuBuilder().setCustomId('setup:gateadmin').setPlaceholder('Kênh nhận yêu cầu vào bang (mặc định = kênh admin)').setChannelTypes(ChannelType.GuildText);
  if (config.gateAdminChannelId) admin.setDefaultChannels(config.gateAdminChannelId);
  else if (config.adminChannelId) admin.setDefaultChannels(config.adminChannelId);
  const stranger = new RoleSelectMenuBuilder().setCustomId('setup:gatestranger').setPlaceholder('Role người lạ (gán khi vào server, gỡ khi được duyệt). Để trống = không dùng').setMinValues(0).setMaxValues(1);
  if (config.strangerRoleId) stranger.setDefaultRoles(config.strangerRoleId);
  const guest = new RoleSelectMenuBuilder().setCustomId('setup:gateguestrole').setPlaceholder('Role khách (người bấm 🤝 Vào làm khách tự nhận). Để trống = không có nút').setMinValues(0).setMaxValues(1);
  if (config.guestRoleId) guest.setDefaultRoles(config.guestRoleId);
  const lines = [
    '**🚪 Cổng vào người mới**',
    '• Người mới chỉ thấy kênh cổng vào. Quyền kênh bạn tự chỉnh, bot không đụng.',
    '• Họ bấm ⚔️ Xin vào bang rồi nhập tên nhân vật.',
    '• Tên có trong danh sách game: bot tự duyệt, cấp role thành viên + role phái. Quản lý nhận thẻ có nút ↩️ Thu hồi.',
    '• Tên tự gõ: chờ quản lý duyệt.',
    config.guestRoleId ? `🤝 Vào làm khách: **BẬT** (ai bấm cũng tự nhận role <@&${config.guestRoleId}>, không cần duyệt). Bấm 📌 để bảng cổng vào hiện nút.` : '🤝 Vào làm khách: **TẮT** (chọn role khách bên dưới để bật)',
    config.gateAutoApprove !== false ? '🤖 Tự duyệt: **BẬT** (tên có trong danh sách game vào ngay)' : '✋ Tự duyệt: **TẮT** (mọi yêu cầu chờ quản lý duyệt)',
    isOn(config, 'gate') ? '🟢 Cổng đang **BẬT**' : '⚪ Cổng đang **TẮT** (bảng vẫn dùng được khi đã đăng, nhưng nút báo cổng đang tắt; bật lại ở 🧩 Tính năng)',
    config.gateChannelId ? channelLine('Kênh cổng vào', config.gateChannelId, ctx.guild) : '⚠️ Kênh cổng vào: _chưa chọn_',
    adminId ? channelLine(`Kênh nhận yêu cầu${config.gateAdminChannelId ? '' : ' (= kênh admin)'}`, adminId, ctx.guild, CARD_PERMISSIONS) : '⚠️ Kênh nhận yêu cầu: _chưa chọn_ (và chưa có kênh admin)',
    `✏️ Lời chào: thành viên ${config.gateWelcomeMember ? 'tuỳ chỉnh' : 'mặc định'}${config.gateGuildName ? `, tên bang "${truncate(config.gateGuildName, 40)}"` : ''}`,
    config.gatePanelMessageId ? '✅ Bảng đã đăng. Bấm nút bên dưới để làm mới (hoặc đăng lại nếu bị xoá).' : 'Chưa đăng bảng.',
    '',
    '**Kiểm tra**',
    ...(ctx.health || []).map((h) => (/^(-#|ℹ️)/.test(h.text) ? h.text : `${h.ok ? '✅' : '⚠️'} ${h.text}`)),
  ];
  if (note) lines.push('', note);
  return {
    content: truncate(lines.join('\n'), 2000),
    allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(gateChan),
      new ActionRowBuilder().addComponents(admin),
      new ActionRowBuilder().addComponents(stranger),
      new ActionRowBuilder().addComponents(guest),
      new ActionRowBuilder().addComponents(
        button('setup:gatewelcome', '✏️ Lời chào'),
        button('setup:gateauto', config.gateAutoApprove !== false ? '✋ Tắt tự duyệt' : '🤖 Bật tự duyệt'),
        button('setup:gatetoggle', isOn(config, 'gate') ? '⏸ Tắt cổng' : '▶ Bật cổng', isOn(config, 'gate') ? ButtonStyle.Danger : ButtonStyle.Success),
        button('setup:gatepost', '📌 Đăng / làm mới bảng cổng vào', ButtonStyle.Success, !config.gateChannelId),
        button('setup:main', '↩ Quay lại')
      ),
    ],
  };
}

// The 🧩 Tính năng screen (ctx.view === 'feat'): one multi-select with the eight toggles, the switched-on ones preselected.
function buildFeaturesSetupView(config, note) {
  const select = new StringSelectMenuBuilder()
    .setCustomId('setup:features')
    .setPlaceholder('Chọn các tính năng muốn bật')
    .setMinValues(0)
    .setMaxValues(FEATURES.length)
    .addOptions(FEATURES.map((f) => ({ label: f.label, value: f.key, description: truncate(f.desc, 100), emoji: { name: f.emoji }, default: isOn(config, f.key) })));
  const lines = [
    '**🧩 Tính năng**',
    'Bật những gì bang bạn dùng, tắt phần còn lại: nút, nhắc và thông báo của tính năng tắt sẽ ẩn / ngừng (dữ liệu cũ vẫn còn).',
    'Luôn bật: đăng ký bang chiến, 🎯 Vai trò, phái, 📋 danh sách, 👥 chưa đăng ký + nhắc, 📢 công bố, 🎮 liên kết tên + thành viên game, 📊 Báo cáo, 👥 quân số.',
    `Đang bật: ${enabledLine(config)}`,
  ];
  if (note) lines.push('', note);
  return {
    content: truncate(lines.join('\n'), 2000),
    allowedMentions: { parse: [] },
    components: [new ActionRowBuilder().addComponents(select), new ActionRowBuilder().addComponents(button('setup:main', '↩ Quay lại'))],
  };
}

// The ⚙️ Nâng cao screen (ctx.view === 'adv'): the separate-channel sub-views, only those of the enabled features (🎮 is always there).
function buildAdvancedSetupView(config, note) {
  const row = new ActionRowBuilder().addComponents(button('setup:gnview', '🎮 Bảng liên kết tên'));
  if (isOn(config, 'mailbox')) row.addComponents(button('setup:mbview', '📮 Hòm thư'));
  if (isOn(config, 'events')) row.addComponents(button('setup:evview', '🎉 Sự kiện'));
  if (isOn(config, 'gate')) row.addComponents(button('setup:gateview', '🚪 Cổng vào'));
  if (isOn(config, 'voiceHang')) row.addComponents(button('setup:voiceview', '🎧 Treo voice'));
  const off = [['mailbox', '📮'], ['events', '🎉'], ['gate', '🚪'], ['voiceHang', '🎧']].filter(([key]) => !isOn(config, key)).map(([, emoji]) => emoji);
  const lines = [
    '**⚙️ Nâng cao**',
    'Chỉ cần khi muốn kênh riêng cho từng bảng. 📌 Đăng tất cả đã dùng kênh mặc định (kênh thông báo / kênh admin).',
    ...(off.length ? [`Muốn thêm ${off.join(' / ')} ở đây: bật ở 🧩 Tính năng trước.`] : []),
  ];
  if (note) lines.push('', note);
  return { content: truncate(lines.join('\n'), 2000), allowedMentions: { parse: [] }, components: [row, new ActionRowBuilder().addComponents(button('setup:main', '↩ Quay lại'))] };
}

// The 🎧 Treo voice screen (ctx.view === 'voice'): the voice channel the bot sits in. ctx.voiceStatus = where the bot is now.
function buildVoiceSetupView(config, note, ctx = {}) {
  const chan = new ChannelSelectMenuBuilder()
    .setCustomId('setup:voicechan')
    .setPlaceholder('Kênh voice bot ngồi treo')
    .setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice);
  if (config.hangChannelId) chan.setDefaultChannels(config.hangChannelId);
  const lines = [
    '**🎧 Treo voice**',
    'Bot vào ngồi sẵn trong kênh voice đã chọn (tắt mic, tắt loa) và tự vào lại khi bị kéo ra hay mất kết nối. Bot cần quyền Xem kênh + Kết nối ở kênh đó.',
    config.hangChannelId ? channelLine('Kênh', config.hangChannelId, ctx.guild, VOICE_PERMISSIONS) : '⚠️ Kênh: _chưa chọn_',
  ];
  if (ctx.voiceStatus) lines.push(ctx.voiceStatus);
  if (note) lines.push('', note);
  return {
    content: lines.join('\n'),
    allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(chan),
      new ActionRowBuilder().addComponents(button('setup:voiceclear', '⏏ Rời kênh', ButtonStyle.Danger, !config.hangChannelId), button('setup:main', '↩ Quay lại')),
    ],
  };
}

// /setup on a fresh server: what ⚡ Cài nhanh does, and the way to the full view (setup:main always draws it).
function buildIntroView(note) {
  const lines = [
    '**Cài đặt bot bang hội**',
    'Bấm **⚡ Cài nhanh**, bot tự làm hết những gì làm được:',
    '• tìm kênh thông báo bang chiến và kênh admin theo tên (không tự tạo kênh: thiếu kênh nào bot sẽ nói cần tạo kênh gì)',
    '• tìm role thành viên theo tên, không có thì tạo; tạo role cho các phái còn thiếu',
    '• bật tự mở đăng ký bang chiến T2 12:00 và đăng các bảng',
    'Muốn tự chọn từng mục thì bấm **✏️ Tự chọn**. Cài xong vẫn sửa được ở /setup.',
  ];
  if (note) lines.push('', note);
  return {
    content: truncate(lines.join('\n'), 2000),
    allowedMentions: { parse: [] },
    components: [new ActionRowBuilder().addComponents(button('setup:quick', '⚡ Cài nhanh', ButtonStyle.Success), button('setup:main', '✏️ Tự chọn'))],
  };
}

function buildSetupView(config, note, ctx = {}) {
  if (ctx.view === 'intro') return buildIntroView(note);
  if (ctx.view === 'feat') return buildFeaturesSetupView(config, note);
  if (ctx.view === 'adv') return buildAdvancedSetupView(config, note);
  if (ctx.view === 'gate') return buildGateSetupView(config, note, ctx);
  if (ctx.view === 'gn') return buildGnSetupView(config, note, ctx);
  if (ctx.view === 'mb') return buildMailSetupView(config, note, ctx);
  if (ctx.view === 'ev') return buildEventSetupView(config, note, ctx);
  if (ctx.view === 'voice') return buildVoiceSetupView(config, note, ctx);
  const announce = new ChannelSelectMenuBuilder()
    .setCustomId('setup:announce')
    .setPlaceholder('Kênh thông báo bang chiến')
    .setChannelTypes(ChannelType.GuildText);
  if (config.announceChannelId) announce.setDefaultChannels(config.announceChannelId);

  const admin = new ChannelSelectMenuBuilder()
    .setCustomId('setup:admin')
    .setPlaceholder('Kênh admin (đặt bảng điều khiển)')
    .setChannelTypes(ChannelType.GuildText);
  if (config.adminChannelId) admin.setDefaultChannels(config.adminChannelId);

  const roles = new RoleSelectMenuBuilder()
    .setCustomId('setup:roles')
    .setPlaceholder('Role quản lý (được dùng bảng điều khiển)')
    .setMinValues(0)
    .setMaxValues(10);
  if (config.adminRoleIds.length) roles.setDefaultRoles(config.adminRoleIds.slice(0, 10));

  const member = new RoleSelectMenuBuilder()
    .setCustomId('setup:member')
    .setPlaceholder('Role thành viên (để nhắc đăng ký)')
    .setMinValues(0)
    .setMaxValues(1);
  if (config.memberRoleId) member.setDefaultRoles(config.memberRoleId);

  const botRoles = (ctx.botRoleIds || []).filter((id) => config.adminRoleIds.includes(id));
  const memberCount = Number.isInteger(ctx.memberCount) ? ` (${ctx.memberCount} người)` : '';
  const lines = [
    '**Cài đặt bot bang hội**',
    ...(note && ctx.noteFirst ? [note, ''] : []), // the ⚡ Cài nhanh summary: before the status lines, so the 2000-char cut never drops it
    channelLine('Kênh thông báo', config.announceChannelId, ctx.guild),
    channelLine('Kênh admin', config.adminChannelId, ctx.guild),
    `✅ Role quản lý: ${config.adminRoleIds.length ? config.adminRoleIds.map((id) => `<@&${id}>`).join(' ') : '_chỉ người có quyền Quản lý máy chủ_'}`,
    ...(botRoles.length ? [`⚠️ Role quản lý là role của bot: ${botRoles.map((id) => `<@&${id}>`).join(' ')}. Hãy chọn role gán cho người.`] : []),
    config.memberRoleId
      ? ctx.memberCount === 0
        ? `⚠️ Role thành viên chưa có ai: <@&${config.memberRoleId}> (0 người)`
        : `✅ Role thành viên: <@&${config.memberRoleId}>${memberCount}`
      : '⚠️ Role thành viên: _chưa chọn_ (không đếm / nhắc được người chưa đăng ký)',
  ];
  if (ctx.classRoles) {
    const { total, missing } = ctx.classRoles;
    const MAX_NAMES = 8;
    const names = missing.slice(0, MAX_NAMES).join(', ') + (missing.length > MAX_NAMES ? ` và ${missing.length - MAX_NAMES} phái khác` : '');
    lines.push(missing.length
      ? `${isOn(config, 'gate') ? '⚠️' : 'ℹ️'} Role phái: ${total - missing.length}/${total} phái có role trùng tên (chưa có: ${names}). Không có role thì thành viên tự chọn phái lúc đăng ký${isOn(config, 'gate') ? ', và 🚪 Cổng vào không cấp được role phái' : ''}. Bấm ⚡ Cài nhanh để bot tạo, hoặc tự tạo role trùng tên. Danh sách phái sửa ở bảng điều khiển → ⚙️ Cài đặt`
      : `✅ Role phái: đủ ${total}/${total} phái có role trùng tên`);
  }
  if (ctx.schedule) {
    const { war, open, ping } = ctx.schedule;
    lines.push(open
      ? `${config.announceChannelId ? '✅' : '⚠️'} Bang chiến: ${war}, tự mở đăng ký ${open}${ping ? ' (tag role thành viên)' : ''}${config.announceChannelId ? '' : ' (cần kênh thông báo)'}`
      : `⚠️ Bang chiến: ${war}, tự mở đăng ký **TẮT**: bot không tự tạo bang chiến. Bật ở bảng điều khiển → ⚙️ Cài đặt, ô "Tự mở đăng ký" (vd: T2 12:00), hoặc mỗi tuần bấm ⚔️ Tạo bang chiến`);
  }
  if (!config.panelMessageId || !config.panelChannelId) lines.push('⚠️ Bảng điều khiển: chưa đăng (chọn 2 kênh rồi bấm 📌 Đăng tất cả)');
  else if (config.adminChannelId && config.panelChannelId !== config.adminChannelId) lines.push(`⚠️ Bảng điều khiển: đang ở <#${config.panelChannelId}>, khác kênh admin. Bấm 📌 Đăng tất cả để chuyển sang`);
  else lines.push(`✅ Bảng điều khiển: đã đăng ở <#${config.panelChannelId}>`);
  lines.push(`Tính năng đang bật: ${enabledLine(config)}`);
  if (ctx.moveEvent) lines.push('', `📌 Bài **${ctx.moveEvent.title}** đang ở <#${ctx.moveEvent.channelId}>, khác kênh thông báo hiện tại.`);
  if (note && !ctx.noteFirst) lines.push('', note);

  // A plain message holds 5 rows: 4 selects + this row of at most 5 buttons (the "Chuyển bài" one only while an event message sits in another channel).
  const lastRow = new ActionRowBuilder().addComponents(button('setup:quick', '⚡ Cài nhanh', ButtonStyle.Primary), button('setup:postall', '📌 Đăng tất cả', ButtonStyle.Success), button('setup:featview', '🧩 Tính năng'), button('setup:advview', '⚙️ Nâng cao'));
  if (ctx.moveEvent) lastRow.addComponents(button(`adm:move:${ctx.moveEvent._id}`, '📌 Chuyển bài sang kênh mới', ButtonStyle.Primary));

  return {
    content: truncate(lines.join('\n'), 2000),
    allowedMentions: { parse: [] },
    components: [
      new ActionRowBuilder().addComponents(announce),
      new ActionRowBuilder().addComponents(admin),
      new ActionRowBuilder().addComponents(roles),
      new ActionRowBuilder().addComponents(member),
      lastRow,
    ],
  };
}

module.exports = { buildPanel, buildSetupView, missingPermissions };
