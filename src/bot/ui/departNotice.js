// The admin-channel notice "left the guild in game but still on Discord" (pure: no Discord client, no DB). customIds (admin-gated):
// adm:depok:<rosterId> (✅ Đã xử lý, edits the notice) | adm:depunlink:<rosterId> (🔗 Gỡ liên kết những người này)
// | adm:depreg:<rosterId> (🗑️ Gỡ báo danh: only when some of them still say "join" for the current war)
// | adm:depmerge:<rosterId> (a select: 🔀 the people to link to the roster name next to them, picked one by one).
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, StringSelectMenuBuilder } = require('discord.js');
const { truncate, textDisplay, separator, v2Payload, V2_TEXT_LIMIT, safeText } = require('./common');
const { discordTs } = require('../../utils/time');

const MAX_LINES = 40;
const NAME_MAX = 30;
const TEXT_BUDGET = V2_TEXT_LIMIT - 500; // the whole message is one 4000-char text budget: lines past it become "… và K người nữa"
const ORANGE = 0xe67e22;
const GREEN = 0x2ecc71;

const TITLE = '### 🚪 Đã rời bang trong game nhưng còn trong Discord';
const NOTE = '-# Có thể chỉ đổi tên, kiểm tra trước khi kick.';
const SOURCE_TEXT = { admin: 'admin', self: 'tự chọn', selfFree: 'tự nhập' };

// A game name is user text: no markdown, and nothing that looks like a mention.
const safeName = (s) => safeText(s, NAME_MAX);

const lineOf = (p) => `• <@${p.discordId}> — tên game **${safeName(p.gameName)}** (liên kết: ${SOURCE_TEXT[p.source] || SOURCE_TEXT.admin})`;

const MAX_MERGE = 15;
const MERGE_HELP = '-# Chọn ở menu 🔀 những ai ĐÚNG là cùng người (liên kết và ID game chuyển sang tên mới).';

// maybe: [{ id, from, name }] people whose linked name is gone but a roster name nobody holds is very close to it.
// -> the text of that section ('' without anybody).
function mergeText(maybe) {
  if (!maybe || !maybe.length) return '';
  const lines = maybe.slice(0, MAX_MERGE).map((p) => `• <@${p.id}> — **${safeName(p.from)}** → **${safeName(p.name)}**`);
  if (maybe.length > MAX_MERGE) lines.push(`… và ${maybe.length - MAX_MERGE} người nữa`);
  return [`🔀 **Có thể chỉ khác tên** (${maybe.length}) — tên gần giống, chưa ai nhận:`, ...lines, MERGE_HELP].join('\n');
}

// The "still registered" section of `joined` ids ('' without anybody).
function joinedText(joined, warTitle) {
  if (!joined || !joined.length) return '';
  const shown = joined.slice(0, MAX_LINES).map((id) => `<@${id}>`).join(', ');
  const rest = joined.length > MAX_LINES ? ` … +${joined.length - MAX_LINES}` : '';
  return `${JOINED_HEAD}${warTitle ? ` trận ${safeName(warTitle)}` : ''} (${joined.length}): ${shown}${rest}\n-# Đã rời bang thật thì bấm 🗑️ Gỡ báo danh.`;
}

// The "registrations removed automatically" section of `removed` ids ('' without anybody).
function removedText(removed) {
  if (!removed || !removed.length) return '';
  const shown = removed.slice(0, MAX_LINES).map((id) => `<@${id}>`).join(', ');
  const rest = removed.length > MAX_LINES ? ` … +${removed.length - MAX_LINES}` : '';
  return `🗑️ **Đã tự gỡ khỏi bang chiến đang mở** (${removed.length}): ${shown}${rest}\n-# Nếu chỉ đổi tên: ghép tên mới rồi họ báo danh lại.`;
}

// departed: [{ discordId, gameName, source }]; importedAt: when the roster was imported; maybe: see mergeText; joined / warTitle: see
// joinedText. Every section shares the one text budget of the message.
// -> { subtitle, lines, more }: `lines` = what fits (at most MAX_LINES and the text budget), `more` = how many are left out.
function noticeParts(departed, importedAt, maybe = [], joined = [], warTitle = '', removed = []) {
  const subtitle = `Theo danh sách game cập nhật ${discordTs(new Date(importedAt), 'R')} (${departed.length + maybe.length} người).`;
  let used = TITLE.length + subtitle.length + NOTE.length + 80 + mergeText(maybe).length + joinedText(joined, warTitle).length + removedText(removed).length;
  const lines = [];
  for (const p of departed) {
    const line = lineOf(p);
    if (lines.length >= MAX_LINES || used + line.length + 1 > TEXT_BUDGET) break;
    lines.push(line);
    used += line.length + 1;
  }
  return { subtitle, lines, more: departed.length - lines.length };
}

const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

// joined: Discord ids of `departed` who still say "join" for the current war (`warTitle`): listed apart, with a 🗑️ Gỡ báo danh button.
// maybe: the people who probably only have another name (see mergeText): listed apart with a 🔀 select (one option per person, the
// manager picks who really is the same person), and never among `departed`.
// removed: Discord ids of `departed` whose registrations the bot took out of the open wars (a text section, no button).
function buildDepartNotice({ rosterId, importedAt, departed, joined = [], warTitle = '', maybe = [], removed = [] }) {
  const { subtitle, lines, more } = noticeParts(departed, importedAt, maybe, joined, warTitle, removed);
  const list = more > 0 ? [...lines, `… và ${more} người nữa`] : lines;
  const container = new ContainerBuilder().setAccentColor(ORANGE).addTextDisplayComponents(textDisplay(`${TITLE}\n${subtitle}`));
  const row = new ActionRowBuilder().addComponents(button(`adm:depok:${rosterId}`, '✅ Đã xử lý', ButtonStyle.Success));
  if (list.length) {
    container.addSeparatorComponents(separator()).addTextDisplayComponents(textDisplay(list.join('\n')));
    row.addComponents(button(`adm:depunlink:${rosterId}`, '🔗 Gỡ liên kết những người này'));
  }
  if (maybe.length) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`adm:depmerge:${rosterId}`)
      .setPlaceholder('🔀 Chọn người cần ghép sang tên mới…')
      .setMinValues(1)
      .setMaxValues(Math.min(maybe.length, MAX_MERGE))
      .addOptions(maybe.slice(0, MAX_MERGE).map((p) => ({ label: truncate(`${p.from} → ${p.name}`, 100), value: String(p.id) })));
    container.addSeparatorComponents(separator()).addTextDisplayComponents(textDisplay(mergeText(maybe))).addActionRowComponents(new ActionRowBuilder().addComponents(select));
  }
  if (removed.length) container.addSeparatorComponents(separator()).addTextDisplayComponents(textDisplay(removedText(removed)));
  if (joined.length) {
    container.addSeparatorComponents(separator()).addTextDisplayComponents(textDisplay(joinedText(joined, warTitle)));
    row.addComponents(button(`adm:depreg:${rosterId}`, '🗑️ Gỡ báo danh', ButtonStyle.Danger));
  }
  container.addSeparatorComponents(separator()).addTextDisplayComponents(textDisplay(NOTE)).addActionRowComponents(row);
  return v2Payload([container]);
}

// The notice after "✅ Đã xử lý": same texts (read back from the clicked message), green, no buttons, plus who handled it and when.
function buildDepartDone({ texts, adminId, at = new Date() }) {
  const container = new ContainerBuilder().setAccentColor(GREEN);
  texts.forEach((t, i) => {
    if (i) container.addSeparatorComponents(separator());
    container.addTextDisplayComponents(textDisplay(t));
  });
  container.addSeparatorComponents(separator()).addTextDisplayComponents(textDisplay(`✅ <@${adminId}> đã xử lý ${discordTs(at, 'R')}`));
  return v2Payload([container]);
}

const JOINED_HEAD = '⚠️ **Vẫn đang báo danh Tham gia**';

// The notice after 🗑️ Gỡ báo danh / 🔗 Gỡ liên kết: the button that was used goes, `note` says what it did and the "still
// registered" section is redrawn for `joined` (who still is; none -> the section and its 🗑️ button go too).
// container: the notice's container as JSON (message.components[0].toJSON()). An earlier note of the same button is replaced.
// -> the edit payload.
function buildDepartAfter({ container, used, note, joined, warTitle = '' }) {
  const TEXT = 10;
  const SEPARATOR = 14;
  const ROW = 1;
  const drop = new Set([used, ...(joined.length ? [] : ['adm:depreg:'])]);
  const out = [];
  let row = null;
  const head = note.slice(0, note.indexOf(' ', 3)); // "-# 🔗"
  for (const c of container.components) {
    if (c.type === TEXT && c.content.startsWith(head)) continue;
    if (c.type === TEXT && c.content.startsWith(JOINED_HEAD)) {
      if (joined.length) out.push({ ...c, content: joinedText(joined, warTitle) });
      else if (out.length && out[out.length - 1].type === SEPARATOR) out.pop();
    } else if (c.type === ROW && c.components.some((b) => String(b.custom_id).startsWith('adm:depok:'))) {
      row = { ...c, components: c.components.filter((b) => ![...drop].some((id) => String(b.custom_id).startsWith(id))) };
      out.push(row);
    } else out.push(c);
  }
  out.splice(row ? out.indexOf(row) : out.length, 0, { type: TEXT, content: note });
  return v2Payload([{ ...container, components: out }]);
}

// Text of every Text Display of a message (Container -> children), in order; buttons and rows have no `content`.
function messageTexts(message) {
  const out = [];
  const walk = (c) => {
    if (!c) return;
    if (typeof c.content === 'string' && c.content) out.push(c.content);
    for (const child of c.components || []) walk(child);
  };
  for (const c of (message && message.components) || []) walk(c);
  return out;
}

module.exports = { buildDepartNotice, buildDepartDone, buildDepartAfter, messageTexts, noticeParts, MAX_LINES, MAX_MERGE, TITLE };
