// /setup ⚡ Cài nhanh: fills what a server still lacks in one press, then /setup shows the summary.
//   channels  - the announce and admin channels, guessed by name; never created (the summary says what to create)
//   roles     - the member role (guessed, else created) and the class roles (createClassRoles); manager roles are never written,
//               only suggested (they get every /setup and dashboard right)
//   schedule  - auto-open of the war registration, Monday 12:00
//   panels    - postAllPanels with the new settings
// Only empty settings are filled. The member-role and schedule steps run only on a server that was fresh at its first press
// (config.quickSetup.eligible), each at most once (its marker is set when the step wrote something), so a later deliberate clear
// or switch-off sticks.
const { ChannelType, PermissionFlagsBits } = require('discord.js');
// services and panel modules are used as namespace objects (looked up at call time, so tests can stub them)
const guildConfigService = require('../services/guildConfigService');
const warService = require('../services/warService');
const { missingPermissions } = require('./ui/panel');
const gateRoles = require('./gateRoles');
const postAll = require('./postAll');
const { logEvent } = require('../eventLog');

const ANNOUNCE_KEYS = ['bang chien', 'dang ky bang chien', 'thong bao', 'announce', 'announcements'];
const ADMIN_KEYS = ['admin', 'quan ly', 'quan tri', 'ban quan ly', 'bql', 'staff'];
const MEMBER_KEYS = ['thanh vien', 'member', 'bang chung'];
const MANAGER_KEYS = ['bang chu', 'pho bang', 'quan ly', 'admin', 'truong lao'];
const MEMBER_ROLE_NAME = 'Thành viên';
const MEMBER_ROLE_COLOR = 0x95a5a6;
const OPEN_DAY = 1; // Monday
const OPEN_TIME = '12:00';
const REASON = 'LongLinh /setup: ⚡ Cài nhanh';

// "🏯・Bang-Chiến_2" -> "bang chien 2": diacritics and đ dropped, anything that is not a letter or digit becomes a space.
function looseName(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// How well `name` matches `keys` (an ordered list): lower is better, null = no match. The keyword must appear as whole consecutive
// words; an exact name beats a name that only contains it, then the earlier keyword wins.
function matchScore(name, keys) {
  const loose = looseName(name);
  if (!loose) return null;
  const padded = ` ${loose} `;
  let best = null;
  keys.forEach((key, i) => {
    const score = loose === key ? i : padded.includes(` ${key} `) ? keys.length + i : null;
    if (score !== null && (best === null || score < best)) best = score;
  });
  return best;
}

// The best-scoring item; ties go to `order` (lower first).
function pick(items, keys, nameOf, order) {
  let best = null;
  for (const item of items) {
    const score = matchScore(nameOf(item), keys);
    if (score === null) continue;
    if (!best || score < best.score || (score === best.score && order(item) < order(best.item))) best = { item, score };
  }
  return best ? best.item : null;
}

const channelsOf = (guild) => [...((guild && guild.channels && guild.channels.cache) || new Map()).values()];
const rolesOf = (guild) => [...((guild && guild.roles && guild.roles.cache) || new Map()).values()];
// Channel order as Discord lists it: the category first, then the channel inside it.
const channelOrder = (ch) => ((ch.parent ? ch.parent.rawPosition ?? ch.parent.position ?? 0 : -1) + 1) * 10000 + (ch.rawPosition ?? ch.position ?? 0);
const roleOrder = (r) => -(r.position || 0); // the highest role first

// Would someone holding only @everyone and `role` see the channel? discord.js rolePermissions starts from role | @everyone and applies
// the @everyone then the role overwrites. (A member role denied ViewChannel while @everyone may see is reported as visible through
// @everyone: rare, accepted.)
function visibleTo(channel, role) {
  if (!role || typeof channel.permissionsFor !== 'function') return false;
  const perms = channel.permissionsFor(role);
  return Boolean(perms && perms.has(PermissionFlagsBits.ViewChannel));
}

const isText = (ch) => ch && ch.type === ChannelType.GuildText;
// The full channel permission list (Attach Files included) for both channels, as the /setup status lines check them.
const botCanPost = (guild, ch) => {
  const missing = missingPermissions(guild, ch);
  return Array.isArray(missing) && missing.length === 0;
};

// -> { channel, hidden } : the announce channel, or `hidden` = a keyword channel the members cannot see (for the ❌ wording).
function guessAnnounce(guild, memberRole) {
  const everyone = guild.roles && guild.roles.everyone;
  const named = channelsOf(guild).filter((ch) => isText(ch) && matchScore(ch.name, ANNOUNCE_KEYS) !== null && botCanPost(guild, ch));
  const usable = named.filter((ch) => visibleTo(ch, everyone) || visibleTo(ch, memberRole));
  const channel = pick(usable, ANNOUNCE_KEYS, (ch) => ch.name, channelOrder);
  return { channel, hidden: channel ? null : pick(named, ANNOUNCE_KEYS, (ch) => ch.name, channelOrder) };
}

// The admin channel: hidden from @everyone and from the member role (when known), never the announce channel.
function guessAdmin(guild, memberRole, announceId) {
  const everyone = guild.roles && guild.roles.everyone;
  const usable = channelsOf(guild).filter(
    (ch) => isText(ch) && ch.id !== announceId && botCanPost(guild, ch) && !visibleTo(ch, everyone) && !(memberRole && visibleTo(ch, memberRole))
  );
  return pick(usable, ADMIN_KEYS, (ch) => ch.name, channelOrder);
}

// A role the bot could hand out as the member role: not @everyone, not a bot role, below the bot's top role, no power, not one of the
// other configured roles.
function safeMemberRole(guild, role, config) {
  if (!role || role.id === guild.id || role.managed || (role.tags && role.tags.botId)) return false;
  const top = guild.members && guild.members.me && guild.members.me.roles && guild.members.me.roles.highest;
  if (top && role.position >= top.position) return false;
  if (gateRoles.unsafeRole(guild, role.id, config)) return false;
  return ![config.guestRoleId, config.strangerRoleId].includes(role.id);
}

function guessMemberRole(guild, config) {
  return pick(rolesOf(guild).filter((r) => safeMemberRole(guild, r, config)), MEMBER_KEYS, (r) => r.name, roleOrder);
}

// Up to 3 roles that look like manager roles: shown as a hint, never saved.
function managerHints(guild) {
  return rolesOf(guild)
    .filter((r) => r.id !== guild.id && !r.managed && !(r.tags && r.tags.botId) && matchScore(r.name, MANAGER_KEYS) !== null)
    .sort((a, b) => roleOrder(a) - roleOrder(b))
    .slice(0, 3);
}

// A server nobody has set up yet: no channel chosen and no panel posted for any feature, gate off.
const FRESH_EMPTY = ['announceChannelId', 'adminChannelId', 'panelMessageId', 'gnChannelId', 'gnPanelMessageId', 'mailChannelId', 'mailPanelMessageId', 'eventChannelId', 'eventAdminChannelId', 'eventPanelMessageId', 'gateChannelId', 'gatePanelMessageId'];
const isFresh = (config) => !config.gateEnabled && FRESH_EMPTY.every((k) => !config[k]);

// The auto-open schedule to store, or { error } when Monday 12:00 would fall after the lock deadline of this setup.
function scheduleCandidate(schedule, now) {
  const next = { ...schedule, enabled: true, openDay: OPEN_DAY, openTime: OPEN_TIME };
  const cycle = warService.computeCycle(next, now);
  if (cycle.openAt >= cycle.deadline) return { error: true };
  return { schedule: next, cycle };
}

const inFlight = new Set();

// Runs every step for `guild`. `ctx` (ixCtx of the press) goes into the log. -> { busy: true } | { config, lines } (config: re-read
// after the panels were posted; lines: the summary, ❌ first).
async function runQuickSetup(client, guild, config, now = new Date(), ctx = {}) {
  if (inFlight.has(guild.id)) return { busy: true };
  inFlight.add(guild.id);
  try {
    return await run(client, guild, config, now, ctx);
  } finally {
    inFlight.delete(guild.id);
  }
}

async function run(client, guild, config, now, ctx) {
  const bad = [];
  const done = [];
  const info = [];
  const quick = config.quickSetup == null ? { eligible: isFresh(config), memberRole: null, schedule: null } : { ...config.quickSetup };
  const patch = {};
  const at = now.toISOString();

  // (a) the member role: the configured one, else a guess (created in (c) when there is none)
  const roles = guild.roles && guild.roles.cache;
  let memberRole = config.memberRoleId && roles ? roles.get(config.memberRoleId) || null : null;
  const memberStep = quick.eligible && !quick.memberRole && !config.memberRoleId;
  if (memberStep) {
    memberRole = guessMemberRole(guild, config);
    if (memberRole) patch.memberRoleId = memberRole.id;
  }

  // (b) channels
  if (!config.announceChannelId) {
    const { channel, hidden } = guessAnnounce(guild, memberRole);
    if (channel) {
      patch.announceChannelId = channel.id;
    } else if (hidden) {
      bad.push(`❌ Kênh thông báo: thấy <#${hidden.id}> nhưng thành viên chưa xem được. Mở quyền Xem kênh cho ${memberRole ? `<@&${memberRole.id}>` : '@everyone (hoặc chọn role thành viên trước)'} rồi bấm ⚡ lại, hoặc chọn tay ở ô Kênh thông báo`);
    } else {
      bad.push('❌ Kênh thông báo: chưa có. Tạo kênh #bang-chien (mọi thành viên xem được, bot gửi tin được) rồi bấm ⚡ Cài nhanh lại');
    }
  }
  if (!config.adminChannelId) {
    const channel = guessAdmin(guild, memberRole, patch.announceChannelId || config.announceChannelId);
    if (channel) {
      patch.adminChannelId = channel.id;
    } else {
      bad.push('❌ Kênh admin: chưa có. Tạo kênh #admin-bang (ẩn với @everyone, chỉ quản lý xem được, bot gửi tin được) rồi bấm ⚡ Cài nhanh lại');
    }
  }

  // (c) create the member role when none was found
  let createdRole = null;
  if (memberStep && !memberRole) {
    const res = await gateRoles.createPlainRole(guild, { name: MEMBER_ROLE_NAME, color: MEMBER_ROLE_COLOR }, REASON);
    if (res.role) {
      createdRole = res.role;
      patch.memberRoleId = res.role.id;
    } else {
      bad.push(`❌ Role thành viên: không tạo được (${res.problem === 'no_manage_roles' ? 'bot thiếu quyền Quản lý vai trò' : res.error || res.problem}). Chọn tay ở ô Role thành viên`);
    }
  }
  if (patch.memberRoleId) quick.memberRole = at;

  // (d) class roles
  const cls = await gateRoles.createClassRoles(guild, config.classes, REASON);
  if (cls.problem === 'no_manage_roles') bad.push('❌ Role phái: bot thiếu quyền Quản lý vai trò, không tạo được');
  else if (cls.problem === 'busy') info.push('⏳ Role phái: đang được tạo ở lần bấm khác');
  if (cls.failed.length) bad.push(`❌ Role phái: ${cls.failed.length} role không tạo được (${cls.failed[0].name}: ${cls.failed[0].error})`);
  if (cls.created.length) done.push(`➕ Đã tạo ${cls.created.length} role phái`);

  // (e) re-read: a choice another admin made meanwhile wins. (The channels were checked against the guessed member role even when that
  // guess is dropped here: harmless.)
  const fresh = (await guildConfigService.getConfig(guild.id, { fresh: true })) || config;
  if (fresh.quickSetup != null) {
    // another press stored its markers meanwhile: keep its eligibility, add up the markers
    quick.eligible = fresh.quickSetup.eligible;
    quick.memberRole = quick.memberRole || fresh.quickSetup.memberRole || null;
    quick.schedule = quick.schedule || fresh.quickSetup.schedule || null;
  }
  const LABEL = { announceChannelId: 'Kênh thông báo', adminChannelId: 'Kênh admin', memberRoleId: 'Role thành viên' };
  for (const key of ['announceChannelId', 'adminChannelId', 'memberRoleId']) {
    if (!patch[key]) continue;
    if (fresh[key]) {
      delete patch[key];
      info.push(`ℹ️ ${LABEL[key]}: bỏ qua, vừa có người chọn`);
    } else if (key === 'memberRoleId' && createdRole) {
      done.push(`➕ Đã tạo role <@&${createdRole.id}> làm role thành viên. Chưa ai có role này: hãy gán cho thành viên`);
    } else {
      done.push(`✅ ${LABEL[key]}: ${key === 'memberRoleId' ? `<@&${patch[key]}> (tìm theo tên)` : `<#${patch[key]}>`}`);
    }
  }
  if (createdRole && !patch.memberRoleId) info.push(`ℹ️ Đã tạo role <@&${createdRole.id}> nhưng không dùng: server đã có role thành viên`);

  // schedule (from the re-read config)
  if (quick.eligible && !quick.schedule && fresh.schedule && fresh.schedule.enabled === false) {
    const cand = scheduleCandidate(fresh.schedule, now);
    if (cand.error) {
      bad.push('❌ Tự mở đăng ký: T2 12:00 rơi sau hạn chốt của giờ bang chiến hiện tại. Đặt ở bảng điều khiển → ⚙️ Cài đặt');
    } else {
      patch.schedule = cand.schedule;
      quick.schedule = at;
      done.push('✅ Tự mở đăng ký: T2 12:00');
      const announceId = patch.announceChannelId || fresh.announceChannelId;
      if (announceId && cand.cycle.openAt <= now && now < cand.cycle.deadline && !(await hasCurrentWar(guild.id))) {
        info.push(`📣 Tuần này đang trong giờ đăng ký: bot sẽ đăng bài báo danh ở <#${announceId}> trong vài phút nếu tuần này chưa có bài`);
      }
    }
  }

  if (!quick.eligible && (!fresh.memberRoleId || (fresh.schedule && !fresh.schedule.enabled))) {
    info.push('ℹ️ Server này đã được cài từ trước nên ⚡ không đổi role thành viên và lịch tự mở đăng ký: chọn role ở ô Role thành viên, lịch ở bảng điều khiển → ⚙️ Cài đặt');
  }
  if (!(fresh.adminRoleIds || []).length) {
    const hints = managerHints(guild);
    info.push(`ℹ️ Role quản lý: chưa chọn (chỉ người có quyền Quản lý máy chủ dùng được bảng điều khiển).${hints.length ? ` Có thể là ${hints.map((r) => `<@&${r.id}>`).join(' ')}:` : ''} chọn ở ô Role quản lý`);
  }

  // (f) one write, (g) the panels
  patch.quickSetup = quick;
  const saved = await guildConfigService.updateConfig(guild.id, patch);
  const panels = await postAll.postAllPanels(client, saved, guild);
  postAll.logResults({ guild: guild.id, ...ctx }, panels);
  logEvent('setup', 'quick', {
    guild: guild.id,
    ...ctx,
    set: Object.keys(patch).filter((k) => k !== 'quickSetup'),
    memberRoleCreated: Boolean(createdRole),
    classRolesCreated: cls.created.length,
    failed: bad.length || undefined,
  });
  // without the "📌 Đăng tất cả" header; a failed panel joins the ❌ lines so the 2000-char cut keeps it
  const panelLines = postAll.summaryLines(panels).slice(1);
  const panelBad = panelLines.filter((l) => l.startsWith('❌'));
  const panelRest = panelLines.filter((l) => !l.startsWith('❌'));
  const after = (await guildConfigService.getConfig(guild.id, { fresh: true })) || saved; // the panel ids the posts stored
  return { config: after, lines: ['**⚡ Cài nhanh**', ...bad, ...panelBad, ...done, ...info, ...panelRest] };
}

async function hasCurrentWar(guildId) {
  try {
    const ev = await warService.getCurrentEvent(guildId);
    return Boolean(ev && ['open', 'locked', 'published'].includes(ev.status));
  } catch {
    return false;
  }
}

module.exports = { runQuickSetup, looseName, matchScore, guessAnnounce, guessAdmin, guessMemberRole, managerHints, isFresh, visibleTo };
