// The in-game "Trạng thái" column (when a member was last seen), read two ways (pure, no DB):
// parseOffDays -> whole days offline, used for the "off lâu" warning; lastSeen -> the moment itself, shown as a date.
const { HOUR, DAY } = require('../../utils/time');

const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

const UNIT = { giay: 1000, phut: 60 * 1000, gio: HOUR, ngay: DAY, tuan: 7 * DAY, thang: 30 * DAY, nam: 365 * DAY };
const AGO = /^(\d+) (giay|phut|gio|ngay|tuan|thang|nam) truoc$/;
const ONLINE = (t) => t === 'online' || t === 'dang online' || t === 'truc tuyen' || /^trong \d+ (gio|phut)$/.test(t);

// The in-game text -> whole days offline, or null when it is not a text we know.
//   "Online", "Trong 1 giờ", "5 giờ trước", "20 phút trước" -> 0   ·   "3 ngày trước" -> 3   ·   "2 tuần trước" -> 14   ·   "1 tháng trước" -> 30   ·   "1 năm trước" -> 365
// Case, accents and spacing do not matter. Anything else (empty, "Offline", "Trong 3 ngày"...) is unknown: a wrong number would only cause a false warning.
function parseOffDays(text) {
  const t = fold(text);
  if (!t) return null;
  if (ONLINE(t)) return 0;
  const ago = AGO.exec(t);
  if (!ago) return null;
  const n = Number(ago[1]);
  return { giay: 0, phut: 0, gio: 0, ngay: n, tuan: 7 * n, thang: 30 * n, nam: 365 * n }[ago[2]];
}

// Days offline of a stored roster member: the number saved at import (parseOffDays of its status), or null = unknown. An import made before
// this was saved has no number: it is never warned about (the status text of an old import is not worked out afterwards).
function offDaysOf(member) {
  return member && typeof member.offDays === 'number' && Number.isFinite(member.offDays) ? member.offDays : null;
}

// The same text read at `at` -> { date, withTime } (when last seen), or null when the text is not one we know.
// "Online" / "Trong 1 giờ" -> at; "5 giờ trước" -> at - 5h (with the hour); "3 ngày trước" -> at - 3 days (date only).
function lastSeen(status, at) {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) return null;
  const t = fold(status);
  if (!t) return null;
  if (ONLINE(t)) return { date: at, withTime: true };
  const ago = AGO.exec(t);
  if (!ago) return null;
  return { date: new Date(at.getTime() - Number(ago[1]) * UNIT[ago[2]]), withTime: UNIT[ago[2]] < DAY };
}

module.exports = { fold, parseOffDays, offDaysOf, lastSeen };
