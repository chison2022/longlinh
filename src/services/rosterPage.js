// "📥 Bảng thành viên": the in-game member list as ONE self-contained HTML page a manager opens in a browser (no network,
// no login), edits, and saves back as the .json the bot imports. Pure: no Discord, no DB.
// The days in the guild and the last-seen text are only true at the moment of the import, so they are also shown as dates
// ("Vào bang từ", "Online lần cuối"); those, the Discord pairing and the in-game ID are worked out by the bot and are read-only
// on the page (roster/parse.js reads only the five in-game fields back).
const { lastSeen } = require('./roster/status');
const { templateOf, inlineTemplate } = require('./htmlPage');
const { FILE_TYPE, FILE_V } = require('./roster/parse');
const { DAY, toLocalParts, formatLocalDateTime } = require('../utils/time');

const PAGE = 'danh-sach';
const VAR = 'DANH_SACH_DATA';

const pad = (n) => String(n).padStart(2, '0');
// a Date -> "2026-11-18" in Vietnam time
const dayText = (date) => {
  const p = toLocalParts(date);
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)}`;
};
// ... and "2026-11-18T12:52" when the game told us the hour
const minuteText = (date) => {
  const p = toLocalParts(date);
  return `${dayText(date)}T${pad(p.hour)}:${pad(p.minute)}`;
};

// members: [{ name, rank, className, daysInGuild, status, inDiscord, discordName, gameUid }] in the game's order;
// classes: [{ name, tag, color, icon }] in the guild's order (regExport.classesOf, the same colours and icons as the lineup
// board and the report); importedAt: when the list was read in game (without it the two date columns stay empty).
// -> the window.DANH_SACH_DATA object. A class the guild no longer lists still gets an entry (grey).
function buildRosterData(members = [], { classes = [], importedAt = null, guildId = null, guildName = '' } = {}) {
  const at = importedAt ? new Date(importedAt) : null;
  const atValid = !!at && !Number.isNaN(at.getTime());
  const classMap = {};
  const put = (name, c = {}) => {
    if (!name || classMap[name]) return;
    classMap[name] = { tag: c.tag || name.slice(0, 2).toUpperCase(), color: c.color || '#9a9a9a', icon: c.icon || null };
  };
  for (const c of classes) put(c.name, c);
  for (const m of members) put(m.className);
  const rows = members.map((m) => {
    const days = Number(m.daysInGuild) || 0;
    // the game counts the join day as day 1 (people missing from the 17/11 list showed "1 ngày" on 18/11)
    const since = atValid ? dayText(new Date(at.getTime() - Math.max(days - 1, 0) * DAY)) : '';
    const seen = atValid ? lastSeen(m.status, at) : null;
    return {
      name: String(m.name == null ? '' : m.name),
      rank: m.rank || '',
      className: m.className || '',
      daysInGuild: days,
      status: m.status || '',
      since,
      seen: seen ? (seen.withTime ? minuteText(seen.date) : dayText(seen.date)) : '',
      inDiscord: !!m.inDiscord,
      discord: m.inDiscord && m.discordName ? String(m.discordName) : '',
      uid: m.gameUid ? String(m.gameUid) : '',
    };
  });
  return {
    type: FILE_TYPE,
    v: FILE_V,
    guild: { id: guildId ? String(guildId) : null, name: guildName || '' },
    takenAt: atValid ? at.toISOString() : null,
    when: atValid ? formatLocalDateTime(at) : '',
    fileBase: `thanh-vien-bang-${atValid ? dayText(at) : 'moi'}`, // the .json the page downloads; the bot reads the day out of it
    classes: classMap,
    members: rows,
  };
}

// The .json the page's "📤 Xuất danh sách" writes, worked out here as well so a test can read it back with parseRosterJson
// without a browser. Every row, whatever the page is filtering: the bot marks anyone missing from the file as having left.
function exportFileOf(data) {
  const file = {
    type: data.type,
    v: data.v,
    takenAt: data.takenAt,
    members: (data.members || []).map((m) => ({ name: m.name, rank: m.rank, className: m.className, daysInGuild: m.daysInGuild, status: m.status })),
  };
  if (data.guild && data.guild.id) file.guildId = String(data.guild.id);
  return file;
}

const buildRosterHtml = (data, tpl = templateOf(PAGE)) => inlineTemplate(tpl, { varName: VAR, data });

// "thanh-vien-game-18-11.html" (the import's day in Vietnam time).
function fileNameOf(importedAt) {
  const at = importedAt ? new Date(importedAt) : null;
  if (!at || Number.isNaN(at.getTime())) return 'thanh-vien-game.html';
  const p = toLocalParts(at);
  return `thanh-vien-game-${pad(p.day)}-${pad(p.month + 1)}.html`;
}

module.exports = { buildRosterData, buildRosterHtml, exportFileOf, fileNameOf, PAGE, VAR };
