// adm:regexp - "📋 Dữ liệu đăng ký" on the dashboard: sends the clicking manager (ephemeral) one HTML file, the offline lineup board
// filled with the current war's joiners (see services/regExport.js). Allowed while registration is open (a draft, with a warning).
const { AttachmentBuilder } = require('discord.js');
const { loadImage } = require('@napi-rs/canvas');
const warService = require('../../services/warService');
const joinerList = require('../../services/joiners');
const { buildExportData, buildHtml, fileNameOf } = require('../../services/regExport');
const { layoutOf } = require('../../services/teamService');
const { plainClass, chipColor } = require('../../services/lineupStyle');
const { classPalette } = require('../../services/iconColor');
const { iconTonesOf } = require('../ui/canvasKit');
const { stylesOf, styleOf, classCodes } = require('../classStyle');
const defaults = require('../../../config/defaults');
const { discordTs } = require('../../utils/time');
const { logEvent, ixCtx } = require('../../eventLog');
const { setBounded } = require('../../utils/boundedMap');

const TEXTS = {
  noEvent: 'Chưa có bang chiến nào để lấy dữ liệu.',
  nobody: 'Chưa ai bấm ✅ Tham gia bang chiến này, chưa có ai để xếp.',
  notLocked: '⚠️ Chưa chốt báo danh: danh sách còn có thể đổi.',
  howTo: 'Tải file, mở bằng Chrome hoặc Edge. Kéo tên vào PT, xếp xong bấm **Sao chép đội hình** rồi dán vào Discord.',
  failed: 'Không tạo được file, hãy thử lại sau.',
};

// The reply text above the file.
function replyText({ event, joiners, classCount, now }) {
  const lines = [`📋 **Dữ liệu đăng ký · ${event.title}**`];
  if (event.status === 'open') lines.push(TEXTS.notLocked);
  lines.push(`${joiners} người Tham gia (không gồm người vắng) · ${classCount} phái`, TEXTS.howTo);
  lines.push(`-# Danh sách lấy lúc ${discordTs(now, 't')}. Ai đổi Tham gia / Vắng sau đó thì bấm lại nút để lấy bản mới.`);
  return lines.join('\n');
}

// ---- class icons: the server emoji as a data: URL, cached per emoji id for the process (a failure is retried after a minute)
const EMOJI_URL = (id) => `https://cdn.discordapp.com/emojis/${id}.png?size=64`;
const FETCH_TIMEOUT_MS = 3000;
const MAX_EMOJI_BYTES = 262144;
const FAIL_TTL_MS = 60 * 1000;
const MAX_ICONS = 200; // a guild has a handful of class emojis: the cap only matters if many guilds share the process
const iconCache = new Map(); // id -> { bytes|null, at }

async function emojiBytes(id, fetchFn) {
  if (!/^\d{17,20}$/.test(String(id))) return null;
  const hit = iconCache.get(id);
  if (hit && (hit.bytes || Date.now() - hit.at < FAIL_TTL_MS)) return hit.bytes;
  let bytes = null;
  try {
    const res = await fetchFn(EMOJI_URL(id), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length <= MAX_EMOJI_BYTES) bytes = buf;
    }
  } catch {
    bytes = null; // no icon: the board shows the class code instead
  }
  setBounded(iconCache, id, { bytes, at: Date.now() }, MAX_ICONS);
  return bytes;
}

// The guild's classes for the board: [{ name, tag, color, icon }]. The colour comes from the icon (the same collision-aware palette as
// the lineup image), else from the class role, else the fixed palette.
async function classesOf(guild, config, fetchFn = globalThis.fetch) {
  const labels = config.classes || [];
  const styles = guild ? stylesOf(guild, config) : null;
  const codes = classCodes(labels);
  const rows = await Promise.all(
    labels.map(async (label, i) => {
      const name = plainClass(label);
      const style = styles ? styleOf(styles, label) : null;
      const id = style && style.emoji ? style.emoji.id : null;
      const bytes = id && typeof fetchFn === 'function' ? await emojiBytes(id, fetchFn) : null;
      let tones = [];
      if (bytes) {
        try {
          tones = iconTonesOf(id, await loadImage(bytes));
        } catch {
          tones = [];
        }
      }
      const roleColor = style && style.color ? `#${style.color.toString(16).padStart(6, '0')}` : null;
      return { name, tag: codes.get(name) || '', icon: bytes ? `data:image/png;base64,${bytes.toString('base64')}` : null, tones, fallback: roleColor || chipColor(i) };
    })
  );
  const palette = classPalette(rows.filter((r) => r.tones.length).map((r) => [r.name, r.tones]), '#faf6ec');
  return rows.map((r) => ({ name: r.name, tag: r.tag, icon: r.icon, color: palette.has(r.name) ? palette.get(r.name).fill : r.fallback }));
}

async function onExport(interaction, config, { fetchFn = globalThis.fetch, now = new Date() } = {}) {
  const event = await warService.getCurrentEvent(interaction.guildId);
  if (!event) return interaction.editReply(TEXTS.noEvent);
  const joiners = await joinerList.listJoiners(event._id);
  if (!joiners.length) return interaction.editReply(TEXTS.nobody);
  try {
    const classes = await classesOf(interaction.guild, config, fetchFn);
    const data = buildExportData({ war: event, joiners, classes, layout: layoutOf(config), needs: [defaults.healerClass, defaults.tankClass], linkGroups: joinerList.linkGroupsOf(joiners), guildName: config.gateGuildName || (interaction.guild && interaction.guild.name) || '' });
    const html = buildHtml(data);
    const file = new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: fileNameOf(event) });
    logEvent('admin', 'reg_export', { ...ixCtx(interaction), eid: String(event._id), joiners: joiners.length, status: event.status });
    return interaction.editReply({ content: replyText({ event, joiners: joiners.length, classCount: Object.keys(data.classes).length, now }), files: [file] });
  } catch (err) {
    console.error('[regexp] export failed:', err && err.message);
    logEvent('admin', 'reg_export_error', { ...ixCtx(interaction), eid: String(event._id), err });
    return interaction.editReply(TEXTS.failed);
  }
}

module.exports = { onExport, classesOf, replyText, TEXTS };
