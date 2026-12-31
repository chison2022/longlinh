// 📥 Nạp thay đổi (adm:rimp, under the 📊 Báo cáo reply): a manager uploads the .json the report page exported (✏️ Sửa dữ liệu ->
// 📤 Xuất thay đổi). The bot checks every change against the data now and shows a preview (what will be written, what is skipped and
// why); ✅ Áp dụng (adm:rimpok:<token>) checks again and writes, ✖ Huỷ (adm:rimpno:<token>) drops it. Admin-gated by ./admin.
// The parsed file waits in memory for 15 minutes (a restart forgets it: upload again).
const crypto = require('crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, LabelBuilder, FileUploadBuilder, MessageFlags, escapeMarkdown } = require('discord.js');
const reportChanges = require('../../services/reportChanges');
const gameRoster = require('../../services/gameRosterService');
const { memberInfo, isStranger } = require('../../services/rosterService');
const { ensureMembers, MEMBERS_WARNING } = require('../memberCache');
const { download } = require('./gameRoster');
const { invalidateGameNames } = require('../gameNames');
const { schedulePanelRefresh } = require('../refresher');
const { logEvent, ixCtx } = require('../../eventLog');

const MAX_BYTES = 2 * 1024 * 1024; // 500 changes with long notes stay far below
const TTL_MS = 15 * 60 * 1000;
const TEXT_BUDGET = 1850; // a message holds 2000 characters
const pending = new Map(); // token -> { guildId, userId, fileName, parsed, at }

const TEXTS = {
  expired: '⌛ Bản xem trước đã hết hạn (15 phút) hoặc bot vừa khởi động lại. Bấm 📥 Nạp thay đổi rồi chọn lại file.',
  cancelled: '✖ Đã huỷ, chưa ghi gì.',
  failed: '⚠️ Không đọc được file thay đổi, thử lại sau ít phút.',
  applyFailed: '⚠️ Ghi bị lỗi giữa chừng. Bấm 📊 Báo cáo xem phần nào đã ghi, rồi nạp lại file (phần đã ghi sẽ được bỏ qua).',
  checkFailed: '⚠️ Chưa ghi gì: không kiểm tra được dữ liệu lúc này. Bấm ✅ Áp dụng lại sau ít phút.',
  busy: '⏳ Đang ghi bản này, chờ chút.',
  notYours: '⛔ Bản xem trước này là của quản lý khác.',
};

function importModal() {
  return new ModalBuilder()
    .setCustomId('adm:rimpModal')
    .setTitle('Nạp thay đổi từ báo cáo')
    .addLabelComponents(
      new LabelBuilder()
        .setLabel('File thay đổi (.json)')
        .setDescription('File tải bằng 📤 Xuất thay đổi trong trang báo cáo. Bot cho xem trước rồi mới ghi.')
        .setFileUploadComponent(new FileUploadBuilder().setCustomId('file').setMinValues(1).setMaxValues(1).setRequired(true))
    );
}

const safe = (s, max = 80) => escapeMarkdown(String(s ?? '').slice(0, max)).replace(/@/g, '@​');

// Lines that fit in `budget` characters, the rest counted. -> text
function fit(lines, budget) {
  const out = [];
  let used = 0;
  for (let i = 0; i < lines.length; i++) {
    if (used + lines[i].length + 1 > budget) {
      out.push(`… và ${lines.length - i} dòng nữa`);
      break;
    }
    out.push(lines[i]);
    used += lines[i].length + 1;
  }
  return out.join('\n');
}

// What the checks need: who is in the server, the current links (as the report computed them: a "Kẻ lạ mặt" is never matched by name).
async function contextOf(interaction, config) {
  const { complete, members } = await ensureMembers(interaction.guild);
  const infos = [...members.values()].map(memberInfo);
  const linked = await gameRoster.loadMappings(interaction.guildId);
  const matchable = infos.filter((i) => !isStranger(i, config) || linked.has(i.id));
  const found = await gameRoster.matchGuild(interaction.guildId, matchable.map((i) => ({ id: i.id, name: i.name, bot: i.bot, roleIds: i.roleIds })), undefined, linked);
  const names = new Map(infos.map((i) => [i.id, i.name]));
  return {
    complete,
    people: new Set(infos.filter((i) => !i.bot).map((i) => i.id)),
    match: found ? found.match : null,
    name: (id) => names.get(id) || `id ${id}`,
    display: (id) => names.get(id),
  };
}

function previewPayload({ token, fileName, items, name, complete }) {
  const ok = items.filter((i) => i.ok);
  const bad = items.filter((i) => !i.ok);
  const head = [`📥 **Xem trước thay đổi** · \`${safe(fileName, 60)}\``, `✅ **${ok.length}** sẽ ghi · ⚠️ **${bad.length}** bỏ qua`];
  if (!complete) head.push(MEMBERS_WARNING);
  const lines = [];
  if (ok.length) lines.push('', '**Sẽ ghi**', ...ok.map((i) => `• ${safe(reportChanges.describe(i.change, name), 160)}`));
  if (bad.length) lines.push('', '**Bỏ qua** (dữ liệu đã đổi hoặc không ghi được)', ...bad.map((i) => `• ${safe(reportChanges.describe(i.change, name), 120)}: ${safe(i.reason, 160)}`));
  const foot = ok.length ? '-# Bấm ✅ Áp dụng để ghi. Bản xem trước giữ 15 phút.' : '-# Không còn gì để ghi. Muốn sửa lại: bấm 📊 Báo cáo lấy bản mới.';
  const content = `${head.join('\n')}\n${fit(lines, TEXT_BUDGET - head.join('\n').length - foot.length - 4)}\n${foot}`;
  const buttons = [];
  if (ok.length) buttons.push(new ButtonBuilder().setCustomId(`adm:rimpok:${token}`).setLabel(`✅ Áp dụng ${ok.length} thay đổi`).setStyle(ButtonStyle.Success));
  buttons.push(new ButtonBuilder().setCustomId(`adm:rimpno:${token}`).setLabel('✖ Huỷ').setStyle(ButtonStyle.Secondary));
  return { content, components: [new ActionRowBuilder().addComponents(...buttons)], allowedMentions: { parse: [] } };
}

function sweep(now = Date.now()) {
  for (const [k, p] of pending) if (!p.applying && now - p.at > TTL_MS) pending.delete(k);
}

// adm:rimp -> the upload form
function onOpen(interaction) {
  return interaction.showModal(importModal());
}

// adm:rimpModal -> read + check + preview (deferred ephemeral by ./admin)
async function onSubmit(interaction, config) {
  let parsed;
  let fileName = 'thay-doi.json';
  try {
    const att = interaction.fields.getUploadedFiles('file', true).first();
    fileName = att.name || fileName;
    const bytes = await download(att, { ext: /\.json$/i, kind: '.json (📤 Xuất thay đổi)', max: MAX_BYTES });
    parsed = reportChanges.parseChangesFile(bytes.toString('utf8'), interaction.guildId);
  } catch (err) {
    logEvent('admin', 'report_import', { ...ixCtx(interaction), ok: false, stage: 'read', reason: String(err.message).slice(0, 80) });
    return interaction.editReply({ content: `❌ ${err.message}`, allowedMentions: { parse: [] } });
  }
  try {
    const ctx = await contextOf(interaction, config);
    const items = await reportChanges.planChanges(interaction.guildId, parsed.changes, { match: ctx.match, people: ctx.people, classes: config.classes || [], name: ctx.name });
    sweep();
    for (const [k, q] of pending) if (q.guildId === interaction.guildId && q.userId === interaction.user.id && !q.applying) pending.delete(k); // one preview per manager
    const token = crypto.randomBytes(6).toString('hex');
    pending.set(token, { guildId: interaction.guildId, userId: interaction.user.id, fileName, parsed, at: Date.now() });
    setTimeout(sweep, TTL_MS + 1000).unref(); // an abandoned preview (up to 2 MB of changes) is dropped when it expires, not at the next upload
    logEvent('admin', 'report_import', { ...ixCtx(interaction), ok: true, stage: 'preview', changes: parsed.changes.length, writable: items.filter((i) => i.ok).length });
    return interaction.editReply(previewPayload({ token, fileName, items, name: ctx.name, complete: ctx.complete }));
  } catch (err) {
    console.error('[reportImport] preview failed:', err && err.message);
    logEvent('admin', 'report_import', { ...ixCtx(interaction), ok: false, stage: 'preview', err });
    return interaction.editReply(TEXTS.failed);
  }
}

// adm:rimpok:<token> -> check again with the data now, write, summary (deferred update by ./admin: the preview is replaced)
async function onApply(interaction, config, token) {
  sweep();
  const p = pending.get(token);
  if (!p) return interaction.editReply({ content: TEXTS.expired, components: [] });
  const tell = (content) => interaction.followUp({ content, flags: MessageFlags.Ephemeral }); // the preview stays as it is
  if (p.guildId !== interaction.guildId || p.userId !== interaction.user.id) return tell(TEXTS.notYours);
  if (p.applying) return tell(TEXTS.busy); // a double click
  p.applying = true;
  let ctx;
  let items;
  try {
    ctx = await contextOf(interaction, config);
    items = await reportChanges.planChanges(interaction.guildId, p.parsed.changes, { match: ctx.match, people: ctx.people, classes: config.classes || [], name: ctx.name });
  } catch (err) {
    p.applying = false; // nothing written: the same preview can be applied again
    p.at = Date.now();
    setTimeout(sweep, TTL_MS + 1000).unref(); // its first sweep may have run while it was being applied
    console.error('[reportImport] check failed:', err && err.message);
    logEvent('admin', 'report_import', { ...ixCtx(interaction), ok: false, stage: 'check', err });
    return tell(TEXTS.checkFailed);
  }
  let done;
  try {
    done = await reportChanges.applyChanges(interaction.guildId, items, { by: interaction.user.id, displayName: ctx.display });
  } catch (err) {
    pending.delete(token);
    console.error('[reportImport] apply failed:', err && err.message);
    logEvent('admin', 'report_import', { ...ixCtx(interaction), ok: false, stage: 'apply', err });
    return interaction.editReply({ content: TEXTS.applyFailed, components: [] });
  }
  pending.delete(token); // one apply per preview
  for (const d of done) logEvent('admin', 'report_change', { ...ixCtx(interaction), op: d.change.op, game: d.change.game, ...(d.change.war ? { war: d.change.war } : {}), ok: d.ok });
  const written = done.filter((d) => d.ok);
  const failed = [...items.filter((i) => !i.ok), ...done.filter((d) => !d.ok)];
  if (written.length) {
    invalidateGameNames(interaction.guildId);
    schedulePanelRefresh(interaction.client, interaction.guildId);
  }
  const head = `✅ Đã ghi **${written.length}** thay đổi${failed.length ? ` · ⚠️ **${failed.length}** không ghi` : ''} (từ \`${safe(p.fileName, 60)}\`).`;
  const lines = [...written.map((d) => `• ${safe(reportChanges.describe(d.change, ctx.name), 160)}`), ...(failed.length ? ['', '**Không ghi**', ...failed.map((f) => `• ${safe(reportChanges.describe(f.change, ctx.name), 120)}: ${safe(f.reason, 160)}`)] : [])];
  const foot = '-# Bấm 📊 Báo cáo để lấy bản mới có các thay đổi này.';
  return interaction.editReply({ content: `${head}\n${fit(lines, TEXT_BUDGET - head.length - foot.length - 4)}\n${foot}`, components: [], allowedMentions: { parse: [] } });
}

// adm:rimpno:<token>
function onCancel(interaction, token) {
  const p = pending.get(token);
  if (p && p.applying) return interaction.followUp({ content: TEXTS.busy, flags: MessageFlags.Ephemeral });
  if (p && (p.guildId !== interaction.guildId || p.userId !== interaction.user.id)) return interaction.followUp({ content: TEXTS.notYours, flags: MessageFlags.Ephemeral });
  pending.delete(token);
  return interaction.editReply({ content: TEXTS.cancelled, components: [] });
}

module.exports = { onOpen, onSubmit, onApply, onCancel, importModal, previewPayload, fit, TEXTS, _pending: pending };
