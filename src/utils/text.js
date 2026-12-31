// Vietnamese accents off ("Đại Hiệp" -> "Dai Hiep"): marks dropped, đ/Đ -> d/D. Case and spacing are left to the caller.
// Every mark goes, emoji variation selectors and keycaps too. Not for character-name keys: those are roster/names.js fold / nameKey
// (stored in the DB, never change them).
const stripAccents = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');

module.exports = { stripAccents };
