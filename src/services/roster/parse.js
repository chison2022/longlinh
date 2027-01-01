// The in-game member list as a .json file (written by the 📥 Bảng thành viên page or by scripts/roster-video.js):
// parsing and its guards (pure, no DB). The status column is read in roster/status.js.
const { canonicalClass } = require('../registrationService');
const { normalizeCut } = require('./names');
const { parseOffDays, offDaysOf } = require('./status');
const { formatLocalDateTime } = require('../../utils/time');

const MAX_ROWS = 500;
const UNKNOWN_CLASS = 'Chưa rõ';
const FILE_TYPE = 'longlinh-danh-sach';
const FILE_V = 1;
const NAME_MAX = 64; // the game's own cap is well below this
const TEXT_MAX = 60; // rank / class / status

const echo = (text) => (text.length > 50 ? `${text.slice(0, 50)}…` : text); // raw text shown in an error message

// ---------- the .json file ----------
// A field of one member: a string or a number only (an object or an array is a mistake, not something to stringify).
function fieldText(value, label, row, max) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error(`Dòng ${row}: "${label}" phải là chữ hoặc số.`);
  const text = String(value).trim();
  if (text.length > max) throw new Error(`Dòng ${row}: "${label}" quá dài (tối đa ${max} ký tự).`);
  return text;
}

// "daysInGuild" of one member: a number, or text with thousand separators ("1.234"). Empty -> 0; a missing key is an error,
// so a typo in the key cannot silently turn every member into a day-0 newcomer.
function dayCount(member, row) {
  if (!('daysInGuild' in member)) throw new Error(`Dòng ${row}: thiếu "daysInGuild".`);
  const v = member.daysInGuild;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0) throw new Error(`Dòng ${row}: "daysInGuild" phải là số không âm (đang là "${echo(String(v))}").`);
    return Math.round(v);
  }
  if (v === null || v === undefined || v === '') return 0;
  if (typeof v !== 'string') throw new Error(`Dòng ${row}: "daysInGuild" phải là số.`);
  const raw = v.trim();
  if (raw === '') return 0;
  const n = /\d/.test(raw) ? Number(raw.replace(/[\s.,]/g, '')) : NaN;
  if (!Number.isFinite(n) || n < 0) throw new Error(`Dòng ${row}: "daysInGuild" phải là số (đang là "${echo(raw)}").`);
  return n;
}

// The .json of the roster page (📤 Xuất danh sách) or of scripts/roster-video.js -> { takenAt, guildId, members }, with
// members [{ name, rank, className, daysInGuild, status, offDays }].
// Only the five known keys of each member are read, so nothing in the file can reach an object's prototype. Throws an
// Error with a Vietnamese message when the file is not this kind of list, is too long, or a row is wrong.
function parseRosterJson(text, classes = []) {
  const raw = String(text === null || text === undefined ? '' : text).replace(/^\uFEFF/, '').trim();
  if (!raw) throw new Error('File rỗng.');
  let file;
  try {
    file = JSON.parse(raw);
  } catch {
    throw new Error('Không đọc được file. Hãy gửi file .json tải từ trang danh sách.');
  }
  if (!file || typeof file !== 'object' || Array.isArray(file)) throw new Error('File không phải file danh sách thành viên.');
  if (file.type !== FILE_TYPE) throw new Error(`File này không phải danh sách thành viên (cần "type": "${FILE_TYPE}").`);
  if (file.v !== FILE_V) throw new Error(`Phiên bản file không đúng (cần ${FILE_V}, file ghi "${echo(String(file.v))}").`);
  if (!Array.isArray(file.members)) throw new Error('File không có danh sách "members".');
  if (file.members.length > MAX_ROWS) throw new Error(`Quá nhiều dòng (tối đa ${MAX_ROWS}).`);

  const members = [];
  file.members.forEach((entry, i) => {
    const row = i + 1;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error(`Dòng ${row}: không đọc được.`);
    const name = normalizeCut(fieldText(entry.name, 'name', row, NAME_MAX));
    if (!name) return; // an empty row, like an empty row of the old sheet
    const className = fieldText(entry.className, 'className', row, TEXT_MAX);
    const status = fieldText(entry.status, 'status', row, TEXT_MAX);
    members.push({
      name,
      rank: fieldText(entry.rank, 'rank', row, TEXT_MAX),
      className: className ? canonicalClass(className, classes) : UNKNOWN_CLASS,
      daysInGuild: dayCount(entry, row),
      status,
      offDays: parseOffDays(status),
    });
  });
  if (!members.length) throw new Error('File không có thành viên nào.');
  const takenAt = typeof file.takenAt === 'string' && !Number.isNaN(Date.parse(file.takenAt)) ? file.takenAt : null;
  const guildId = typeof file.guildId === 'string' && /^\d{5,25}$/.test(file.guildId) ? file.guildId : null;
  return { takenAt, guildId, members };
}

// Why a parsed list must not replace the guild's current one -> { reason, message } | null. The import marks everyone missing
// from the file as having left, so a file of another server, or one built from an older list than the latest import (a page
// downloaded before a newer import landed), would wrongly mark people as gone. takenAt of the page = the import it shows.
function rosterFileProblem({ guildId, takenAt }, targetGuildId, latestImportedAt) {
  if (guildId && guildId !== String(targetGuildId)) {
    return { reason: 'other_guild', message: 'File này là danh sách của một server khác. Mở 📥 Bảng thành viên ngay trong server này rồi xuất lại.' };
  }
  const fileAt = takenAt ? Date.parse(takenAt) : NaN;
  const latestAt = latestImportedAt ? new Date(latestImportedAt).getTime() : NaN;
  if (fileAt < latestAt) {
    return {
      reason: 'stale',
      message: `File này dựng từ danh sách lúc ${formatLocalDateTime(new Date(fileAt))}, nhưng bot đã có bản mới hơn (${formatLocalDateTime(new Date(latestAt))}). Bấm 📥 Bảng thành viên lấy bản mới rồi sửa lại, để không ai bị tính nhầm là đã rời bang.`,
    };
  }
  return null;
}

module.exports = { MAX_ROWS, FILE_TYPE, FILE_V, NAME_MAX, TEXT_MAX, parseOffDays, offDaysOf, parseRosterJson, rosterFileProblem };
