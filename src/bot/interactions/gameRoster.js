// Admin view of the in-game member list: adm:game (summary), adm:gamepage (the editable HTML page), adm:gameup (modal),
// adm:gameupModal; adm:gmap* (pairing a game name with a Discord member by hand) lives in ./gameMap.
const { AttachmentBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown } = require('discord.js');
const gameRoster = require('../../services/gameRosterService');
const departure = require('../../services/departureService');
const departNotice = require('../departNotice');
const offNotice = require('../offNotice');
const rosterPage = require('../../services/rosterPage');
const { classesOf } = require('./regExport');
const { memberInfo, isStranger } = require('../../services/rosterService');
const { formatLocalDateTime, discordTs } = require('../../utils/time');
const { stylesOf, styleOf } = require('../classStyle');
const { ensureMembers, MEMBERS_WARNING } = require('../memberCache');
const { buildGameUploadModal, buildGameAddModal, buildGameUidModal } = require('../ui/settingsModal');
const { invalidateGameNames } = require('../gameNames');
const { schedulePanelRefresh } = require('../refresher');
const { logEvent, ixCtx } = require('../../eventLog');

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 15000;
const NAMES_SHOWN = 12;
const NO_ROSTER = 'Chưa có danh sách thành viên game. Bấm **📤 Cập nhật danh sách** để tải file .json lên (file xuất từ 📥 Bảng thành viên, hoặc dựng từ video).';
const PAGE_FAILED = 'Không tạo được file bảng thành viên, hãy thử lại sau.';
const PAGE_HOW_TO = 'Mở bằng Chrome hoặc Edge. Sửa xong bấm **📤 Xuất danh sách** trong trang rồi gửi file đó lên bằng **📤 Cập nhật danh sách**. Gửi xong, muốn sửa tiếp thì tải lại 📥 Bảng thành viên (file cũ hơn danh sách bot đang có sẽ bị từ chối).';

// Two rows (a row holds 5 buttons at most).
const buttons = () => [
  new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('adm:gamepage').setLabel('📥 Bảng thành viên').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('adm:gmap').setLabel('🔗 Ghép tên').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('adm:gren').setLabel('✏️ Đổi tên').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('adm:gameadd').setLabel('➕ Thêm tên game').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('adm:gameup').setLabel('📤 Cập nhật danh sách').setStyle(ButtonStyle.Primary)
  ),
  new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('adm:gameuid').setLabel('🆔 ID game').setStyle(ButtonStyle.Secondary)),
];

const esc = (s) => escapeMarkdown(String(s));
// Up to `max` items joined with ", " and a "… +k" tail; the whole text is cut to `limit` chars (embed field cap).
function list(items, max = NAMES_SHOWN, limit = 1000) {
  let text = items.slice(0, max).join(', ');
  if (items.length > max) text += `, … +${items.length - max}`;
  return text.length > limit ? `${text.slice(0, limit - 2).trimEnd()} …` : text;
}
// "Ban quản lý A · Bang Chúng B · Học việc C": any rank other than Bang Chúng / Học Việc counts as the management.
function rankLine(byRank) {
  const count = { staff: 0, member: 0, trainee: 0 };
  for (const [rank, n] of byRank) {
    const key = gameRoster.fold(rank);
    if (key === 'bangchung') count.member += n;
    else if (key === 'hocviec') count.trainee += n;
    else count.staff += n;
  }
  return `Ban quản lý ${count.staff} · Bang Chúng ${count.member} · Học việc ${count.trainee}`;
}
const clip = (text, limit = 1024) => (text.length > limit ? `${text.slice(0, limit - 2).trimEnd()} …` : text);

// Everything the views need: the latest import with the Discord match flag per member, the diff to the import before it.
async function load(interaction, config) {
  const roster = await gameRoster.latest(interaction.guildId);
  if (!roster) return null;
  const linkedIds = new Set((await gameRoster.loadMappings(interaction.guildId)).keys());
  const mappingsHas = (id) => linkedIds.has(id);
  const prev = await gameRoster.previous(interaction.guildId);
  const { complete } = await ensureMembers(interaction.guild);
  // "Kẻ lạ mặt" holders are not members yet: they are not offered as Discord-only people (their existing links still count)
  const infos = [...interaction.guild.members.cache.values()].map(memberInfo).filter((m) => !isStranger(m, config) || mappingsHas(m.id)).map((m) => ({ id: m.id, name: m.name, bot: m.bot, roleIds: m.roleIds }));
  const { match, mappings } = await gameRoster.matchGuild(interaction.guildId, infos, roster);
  const matchedNames = new Set(match.matched.map((m) => m.game));
  const infoName = new Map(infos.map((p) => [p.id, p.name]));
  const discordOf = new Map(match.matched.map((m) => [m.game, infoName.get(m.discordId)]));
  const members = roster.members.map((m) => ({ ...m, inDiscord: matchedNames.has(m), discordName: discordOf.get(m) || '' }));
  // linked to a game name that the roster no longer has, and still here: from data already loaded (no extra Discord call)
  const linked = [...mappings].map(([discordId, gameName]) => ({ discordId, gameName, source: mappings.sources && mappings.sources.get(discordId) }));
  const departed = departure.findDeparted(linked, roster.members, new Map(infos.map((p) => [p.id, { name: p.name, bot: p.bot }])));
  return { roster, prev, members, match, complete, departed, diff: prev ? gameRoster.diff(prev.members, roster.members) : null };
}

function buildEmbed(data, config, styles) {
  const { roster, prev, match, diff } = data;
  const sum = gameRoster.summarize(roster.members, config.classes);
  const embed = new EmbedBuilder()
    .setTitle('🎮 Thành viên trong game')
    .setColor(0x1e3a8a)
    .setDescription(
      [
        `Cập nhật ${discordTs(new Date(roster.importedAt), 'f')} (${discordTs(new Date(roster.importedAt), 'R')})`,
        `Nguồn: ${esc(clip(String(roster.source || '—'), 100))}${roster.importedBy && roster.importedBy !== 'script' ? ` · bởi <@${roster.importedBy}>` : ''}`,
        `**${sum.total}** thành viên · ${rankLine(sum.byRank)}`,
      ].join('\n')
    );
  embed.addFields({
    name: 'Theo phái',
    value: clip(sum.byClass.map(([c, n]) => `${styleOf(styles, c).emojiText} ${esc(styleOf(styles, c).plain)}: **${n}**`).join('\n')),
  });

  if (diff) {
    const lines = [];
    if (diff.added.length) lines.push(`➕ Mới vào (${diff.added.length}): ${list(diff.added.map((m) => esc(m.name)), 8, 300)}`);
    if (diff.removed.length) lines.push(`➖ Rời (${diff.removed.length}): ${list(diff.removed.map((m) => esc(m.name)), 8, 300)}`);
    if (diff.renamed.length) lines.push(`✏️ Có thể đổi tên (đoán, ${diff.renamed.length}): ${list(diff.renamed.map((r) => `${esc(r.from.name)} → ${esc(r.to.name)}`), 5, 300)} — bấm **✏️ Đổi tên** để xác nhận`);
    const back = roster.members.filter((m) => m.returnedAt && new Date(m.returnedAt) >= new Date(prev.importedAt));
    if (back.length) lines.push(`🔁 Quay lại bang (${back.length}): ${list(back.map((m) => esc(m.name)), 8, 300)}`);
    if (diff.rankChanged.length) lines.push(`🎖️ Đổi chức vụ (${diff.rankChanged.length}): ${list(diff.rankChanged.map((r) => `${esc(r.name)} (${esc(r.from)} → ${esc(r.to)})`), 5, 300)}`);
    embed.addFields({
      name: `So với lần trước (${formatLocalDateTime(new Date(prev.importedAt)).split(' ')[0]})`,
      value: lines.length ? clip(lines.join('\n')) : 'Không có thay đổi.',
    });
  }

  const counts = gameRoster.linkCounts(match);
  const lines = [`✅ Khớp tên Discord: **${match.matched.length}/${sum.total}** (trong đó ${counts.admin} ghép tay · ${counts.self} tự liên kết · ${counts.free} tên tự nhập)`];
  const unlisted = match.unlisted || [];
  if (unlisted.length) lines.push(`✍️ Tên tự nhập, không có trong danh sách game (${unlisted.length}): ${list(unlisted.map((s) => `${esc(s.gameName)} ⇄ <@${s.discordId}>`), 5, 400)}`);
  if (match.gameOnly.length) lines.push(`🔤 Tên Discord khác tên game (${match.gameOnly.length}): ${list(match.gameOnly.map((m) => esc(m.name)), 10, 600)}`);
  lines.push(`💬 Trên Discord nhưng không khớp ai trong game: **${match.discordOnly.length}**`);
  if (data.departed && data.departed.length) lines.push(`🚪 Đã rời game nhưng còn trong Discord: **${data.departed.length}** — ${list(data.departed.map((d) => `${esc(d.gameName)} ⇄ <@${d.discordId}>`), 5, 400)}`);
  if (match.stale.length) lines.push(`⚠️ Ghép tên cũ, game không còn tên này (${match.stale.length}): ${list(match.stale.map((s) => `${esc(s.gameName)} ⇄ <@${s.discordId}>`), 5, 400)}`);
  if (match.uncached.length) lines.push(`⏳ Đã ghép nhưng chưa thấy trong cache (${match.uncached.length}): ${list(match.uncached.map((s) => `${esc(s.gameName)} ⇄ <@${s.discordId}>`), 5, 400)}`);
  if (match.gameOnly.length || match.discordOnly.length) lines.push('-# Bấm 🔗 Ghép tên để ghép tay những người đổi tên khác nhau.');
  embed.addFields({ name: 'Đối chiếu Discord', value: clip(lines.join('\n')) });
  return embed;
}

// The summary reply (also used after an upload, with `note` on top).
async function buildView(interaction, config, note) {
  const data = await load(interaction, config);
  if (!data) {
    logEvent('roster', 'view', { ...ixCtx(interaction), hasRoster: false });
    return { content: [note, NO_ROSTER].filter(Boolean).join('\n'), components: buttons() };
  }
  const styles = stylesOf(interaction.guild, config);
  logEvent('roster', 'view', { ...ixCtx(interaction), hasRoster: true, members: data.members.length, matched: data.match.matched.length, complete: data.complete });
  const content = [note, data.complete ? null : MEMBERS_WARNING].filter(Boolean).join('\n');
  return { content: content || undefined, embeds: [buildEmbed(data, config, styles)], components: buttons(), allowedMentions: { parse: [] } };
}

// adm:game
async function onView(interaction, config) {
  return interaction.editReply(await buildView(interaction, config));
}

// adm:gmap:g (↩ Về Thành viên game, from the pairing step view): the same summary drawn fresh over that message
async function onBack(interaction, config) {
  const view = await buildView(interaction, config);
  return interaction.editReply({ ...view, content: view.content || '' });
}

// adm:gamepage - the whole list as one HTML page the manager edits in a browser and exports as .json (services/rosterPage.js)
async function onPage(interaction, config, fetchFn = globalThis.fetch) {
  const data = await load(interaction, config);
  if (!data) return interaction.editReply({ content: NO_ROSTER, components: buttons() });
  let html;
  try {
    const classes = await classesOf(interaction.guild, config, fetchFn);
    html = rosterPage.buildRosterHtml(rosterPage.buildRosterData(data.members, {
      classes,
      importedAt: data.roster.importedAt,
      guildId: interaction.guildId,
      guildName: interaction.guild ? interaction.guild.name : '',
    }));
  } catch (err) {
    console.error('[gameRoster] cannot build the roster page:', err);
    logEvent('roster', 'page', { ...ixCtx(interaction), ok: false, err });
    return interaction.editReply({ content: PAGE_FAILED });
  }
  logEvent('roster', 'page', { ...ixCtx(interaction), ok: true, members: data.members.length });
  const file = new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: rosterPage.fileNameOf(data.roster.importedAt) });
  return interaction.editReply({
    content: [`📥 **Bảng thành viên** — ${data.members.length} người`, PAGE_HOW_TO, data.complete ? null : MEMBERS_WARNING].filter(Boolean).join('\n'),
    files: [file],
  });
}

// adm:gameup (opens the upload modal)
function onUpload(interaction) {
  return interaction.showModal(buildGameUploadModal());
}

const CDN_HOST = /^(cdn\.discordapp\.com|media\.discordapp\.net)$/;

// A file a manager uploaded in a modal, read from Discord's CDN with a size cap. ext / kind: the accepted extension and its name.
async function download(att, { ext = /\.json$/i, kind = '.json', max = MAX_FILE_BYTES } = {}) {
  if (!ext.test(att.name || '')) throw new Error(`Chỉ nhận file ${kind}.`);
  const TOO_BIG = `File quá lớn (tối đa ${max >= 1024 * 1024 ? `${Math.round(max / 1024 / 1024)} MB` : `${Math.round(max / 1024)} KB`}).`;
  if (att.size > max) throw new Error(TOO_BIG);
  let url;
  try {
    url = new URL(att.url);
  } catch {
    throw new Error('Đường dẫn file không hợp lệ.');
  }
  if (url.protocol !== 'https:' || !CDN_HOST.test(url.hostname)) throw new Error('File phải được tải lên từ Discord.');
  let res;
  try {
    res = await globalThis.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch {
    throw new Error('Không tải được file từ Discord, thử lại sau.');
  }
  if (!res.ok) throw new Error(`Không tải được file từ Discord (HTTP ${res.status}).`);
  if (Number(res.headers && res.headers.get('content-length')) > max) throw new Error(TOO_BIG);
  if (!res.body || typeof res.body.getReader !== 'function') throw new Error('Không tải được file từ Discord, thử lại sau.');
  const chunks = [];
  let received = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      if (received > max) {
        await reader.cancel().catch(() => {});
        throw new Error(TOO_BIG);
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err.message === TOO_BIG) throw err;
    throw new Error('Không tải được file từ Discord, thử lại sau.');
  }
  return Buffer.concat(chunks);
}

// roster.import line: rows and the diff to the previous import. Never throws.
function logImport(interaction, members, prev) {
  try {
    const d = prev ? gameRoster.diff(prev.members, members) : null;
    logEvent('roster', 'import', { ...ixCtx(interaction), source: 'upload', ok: true, rows: members.length, added: d ? d.added.length : members.length, removed: d ? d.removed.length : 0, renamed: d ? d.renamed.length : 0, first: !prev });
  } catch (err) {
    logEvent('roster', 'import', { ...ixCtx(interaction), source: 'upload', ok: true, rows: members.length, err });
  }
}

// adm:gameupModal
async function onUploadSubmit(interaction, config) {
  const files = interaction.fields.getUploadedFiles('file', true);
  const att = files.first();
  let file;
  try {
    file = gameRoster.parseRosterJson((await download(att)).toString('utf8'), config.classes);
  } catch (err) {
    logEvent('roster', 'import', { ...ixCtx(interaction), source: 'upload', ok: false, err });
    return interaction.editReply(`❌ ${err.message}`);
  }
  const { members } = file;
  let prev; // the freshness check below + the added / removed counts of the log line
  try {
    prev = await gameRoster.latest(interaction.guildId);
  } catch (err) {
    logEvent('roster', 'import', { ...ixCtx(interaction), source: 'upload', ok: false, reason: 'latest_failed', err });
    return interaction.editReply('❌ Không đọc được danh sách hiện có để so, chưa lưu gì. Thử lại sau.'); // without it the freshness check cannot run
  }
  const problem = gameRoster.rosterFileProblem(file, interaction.guildId, prev && prev.importedAt);
  if (problem) {
    logEvent('roster', 'import', { ...ixCtx(interaction), source: 'upload', ok: false, reason: problem.reason });
    return interaction.editReply(`❌ ${problem.message}`);
  }
  await gameRoster.saveImport({ guildId: interaction.guildId, importedBy: interaction.user.id, source: att.name, members });
  logImport(interaction, members, prev);
  schedulePanelRefresh(interaction.client, interaction.guildId); // the dashboard shows the roster's size and date
  departNotice.noticeGuild(interaction.client, interaction.guildId, { guild: interaction.guild, config }); // managers hear who left the game right away (never throws; the claim stops a double post with the tick)
  offNotice.noticeGuild(interaction.client, interaction.guildId, { guild: interaction.guild, config }); // ... and who has been off too long without asking (same claim pattern)
  return interaction.editReply(await buildView(interaction, config, `✅ Đã cập nhật danh sách: **${members.length}** thành viên.`));
}

// adm:gameadd (opens the form) / adm:gameaddModal: a character who joined in game after the last import. Appended to that import
// (see gameRosterService.addManualMember): he can then pick the name in 🎮 / at the gate (auto-approved there) right away.
function onAdd(interaction, config) {
  return interaction.showModal(buildGameAddModal(config.classes));
}

async function onAddSubmit(interaction, config) {
  const name = interaction.fields.getTextInputValue('name');
  const index = Number((interaction.fields.getStringSelectValues('cls') || [])[0]);
  const rank = (interaction.fields.getStringSelectValues('rank') || [])[0] || 'Học Việc';
  const className = config.classes[index];
  if (!className) return interaction.editReply('⚠️ Danh sách phái vừa đổi, mở lại form.');
  const r = await gameRoster.addManualMember(interaction.guildId, { name, className, rank });
  if (r.error) {
    logEvent('roster', 'manual_add', { ...ixCtx(interaction), ok: false, reason: r.error.slice(0, 60) });
    return interaction.editReply(`❌ ${r.error}`);
  }
  logEvent('roster', 'manual_add', { ...ixCtx(interaction), ok: true });
  invalidateGameNames(interaction.guildId);
  schedulePanelRefresh(interaction.client, interaction.guildId);
  return interaction.editReply(await buildView(interaction, config, `✅ Đã thêm **${esc(r.member.name)}** (${esc(r.member.className)} · ${esc(r.member.rank)}) vào danh sách game. Người này chọn được tên ở bảng 🎮 và ở cổng vào ngay; lần cập nhật danh sách sau sẽ thay bằng dữ liệu thật.`));
}

// adm:gameuid (opens the form) / adm:gameuidModal: a manager sets or removes the in-game ID of a character (see gameRosterService.setGameUid).
function onUid(interaction) {
  return interaction.showModal(buildGameUidModal());
}

async function onUidSubmit(interaction, config) {
  const name = interaction.fields.getTextInputValue('name');
  const r = await gameRoster.setGameUid(interaction.guildId, name, interaction.fields.getTextInputValue('uid'));
  if (r.error) {
    logEvent('roster', 'game_uid', { ...ixCtx(interaction), ok: false, reason: r.error.slice(0, 60) });
    return interaction.editReply(`❌ ${r.error}`);
  }
  logEvent('roster', 'game_uid', { ...ixCtx(interaction), ok: true, cleared: !r.uid });
  return interaction.editReply(await buildView(interaction, config, r.uid ? `✅ Đã lưu ID game **${r.uid}** cho **${esc(r.name)}**.` : `✅ Đã xoá ID game của **${esc(r.name)}**.`));
}

module.exports = { download, onUid, onUidSubmit, onView, onBack, onPage, onUpload, onUploadSubmit, onAdd, onAddSubmit, MAX_FILE_BYTES, buildEmbedForTest: buildEmbed };
