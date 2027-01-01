// adm:report - the "📊 Báo cáo" button of the dashboard: one offline HTML file (members, this week's war, attendance per war / round,
// events) built from the bot's data at click time and sent to the manager only (ephemeral):
// the tables of services/reportFeed drawn by services/reportHtml. Admin-gated and deferred by ./admin.
const { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const defaults = require('../../../config/defaults');
const feed = require('../../services/reportFeed');
const { loadFeedData } = require('../../services/reportData');
const { buildReportHtml } = require('../../services/reportHtml');
const { memberInfo, tracked, groupUnregistered } = require('../../services/rosterService');
const gameRoster = require('../../services/gameRosterService');
const memberStore = require('../../services/members');
const { plainClass } = require('../../services/lineupStyle');
const { notesOf } = require('../../services/reportChanges');
const { targetOf } = require('../../services/headcountService');
const { ensureMembers, MEMBERS_WARNING } = require('../memberCache');
const { classesOf } = require('./regExport');
const { formatLocalDateTime, toLocalParts, dayNameOf } = require('../../utils/time');
const { logEvent, ixCtx } = require('../../eventLog');

const TEXTS = {
  failed: '⚠️ Không tạo được báo cáo, thử lại sau ít phút.',
};

const pad = (n) => String(n).padStart(2, '0');

// "bao-cao-27-11-2026.html"
function fileNameOf(now) {
  const p = toLocalParts(now);
  return `bao-cao-${pad(p.day)}-${pad(p.month + 1)}-${p.year}.html`;
}

// "Thứ 6 27/11/2026 20:15" and "27/11/2026" (local VN time)
function stamps(now) {
  const p = toLocalParts(now);
  const day = `${pad(p.day)}/${pad(p.month + 1)}/${p.year}`;
  return { when: `${dayNameOf(now)} ${day} ${pad(p.hour)}:${pad(p.minute)}`, today: day };
}

// The page's ✏️ Sửa dữ liệu mode: who can be linked (the tracked members + anyone linked now), the current links, notes, war columns.
async function editBlock({ guildId, config, infos, data, tabs, now }) {
  const ids = {};
  for (const m of (data.match && data.match.matched) || []) ids[m.game.name] = m.discordId;
  const linkedIds = new Set(Object.values(ids));
  const people = infos
    .filter((i) => !i.bot)
    .filter((i) => linkedIds.has(i.id) || tracked([i], config).length)
    .map((i) => ({ id: i.id, name: i.name, username: i.username || '' }));
  const matrix = tabs.find((t) => t.title === feed.MATRIX_TAB);
  return { guildId, at: now.toISOString(), people, ids, notes: await notesOf(guildId), warKeys: matrix && matrix.warKeys ? matrix.warKeys : [] };
}

// The page's goals: this guild's saved headcount target (the same one the dashboard shows) and the fixed caps.
const targetsOf = (config) => ({
  official: targetOf(config),
  officialCap: defaults.officialCap,
  apprenticeCap: defaults.apprenticeCap,
  offDays: Number.isInteger(config.offWarnDays) ? config.offWarnDays : 5,
  needs: [defaults.healerClass, defaults.tankClass],
});

// Who has not answered this week: the very list behind 👥 Chưa đăng ký (members with a role, no answer), so both places give the
// same number. Each is named by the linked game name when there is one. [] without a war; null without a member role (👥 Chưa đăng
// ký cannot count then either).
async function missingOf({ guildId, config, infos, data }) {
  if (!data.week) return [];
  if (!config.memberRoleId) return null;
  const saved = await memberStore.listMembers(guildId, 'm.class_name is not null');
  const answered = data.week.regs.map((r) => r.discordId);
  const { groups } = groupUnregistered(infos, answered, config, new Map(saved.map((s) => [s.discordId, s.className])));
  const gameNames = data.match ? gameRoster.gameNameMap(data.match) : new Map(); // no game roster imported yet
  const discordNames = new Map(infos.map((i) => [i.id, i.name]));
  return groups.flatMap((g) => g.ids.map((id) => ({ name: gameNames.get(id) || discordNames.get(id), cls: g.className ? plainClass(g.className) : '' })));
}

const importRow = () => new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('adm:rimp').setLabel('📥 Nạp thay đổi').setStyle(ButtonStyle.Primary));

async function onReport(interaction, config, { fetchFn = globalThis.fetch, now = new Date() } = {}) {
  try {
    const { complete, members } = await ensureMembers(interaction.guild);
    const infos = [...members.values()].map(memberInfo);
    const data = await loadFeedData({ guildId: interaction.guildId, config, infos });
    const tabs = feed.buildSheet(data, { sep: ';' });
    const classes = await classesOf(interaction.guild, config, fetchFn);
    const { when, today } = stamps(now);
    const edit = await editBlock({ guildId: interaction.guildId, config, infos, data, tabs, now });
    const html = buildReportHtml({
      guildName: interaction.guild ? interaction.guild.name : '',
      when,
      today,
      tabs: tabs.map((t) => ({ title: t.title, header: t.header, rows: t.rows })),
      classes,
      targets: targetsOf(config),
      missing: await missingOf({ guildId: interaction.guildId, config, infos, data }),
      edit,
    });
    const file = new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: fileNameOf(now) });
    logEvent('admin', 'report', { ...ixCtx(interaction), bytes: Buffer.byteLength(html, 'utf8'), complete });
    const lines = [`📊 **Báo cáo** lúc ${formatLocalDateTime(now)}. Tải file, mở bằng trình duyệt.`, '-# Sửa dữ liệu trong file rồi gửi lại bằng 📥 Nạp thay đổi.'];
    if (!complete) lines.push(MEMBERS_WARNING);
    return interaction.editReply({ content: lines.join('\n'), files: [file], components: [importRow()], allowedMentions: { parse: [] } });
  } catch (err) {
    console.error('[report] failed:', err && err.message);
    logEvent('admin', 'report_error', { ...ixCtx(interaction), err });
    return interaction.editReply(TEXTS.failed);
  }
}

module.exports = { missingOf, onReport, editBlock, fileNameOf, stamps, targetsOf, TEXTS };
