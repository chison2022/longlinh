// "Left the guild in game but still on Discord": the members linked to a game name that the latest in-game roster no longer
// has. findDeparted is pure; the rest touches the DB (linked members, the once-per-import claim on GuildConfig).
const db = require('../db');
const memberStore = require('./members');
const { rowToConfig } = require('./guildConfigService');
const gameRoster = require('./gameRosterService');
const { sameClass } = require('./registrationService');

const { nameKey, isCutName, cutStem } = gameRoster;

// Roster (member array or import doc) -> { keys: Set of nameKey, stems: [nameKey of every name the game cut] }.
function indexRoster(roster) {
  const members = Array.isArray(roster) ? roster : (roster && roster.members) || [];
  const keys = new Set();
  const stems = [];
  for (const g of members) {
    const raw = String(g && g.name !== undefined ? g.name : '');
    const cut = isCutName(raw);
    const key = nameKey(cut ? cutStem(raw) : raw);
    if (!key) continue;
    keys.add(key);
    if (cut) stems.push(key);
  }
  return { keys, stems };
}

// Is this linked name in the indexed roster? A roster name cut with "…" counts for every linked name that starts with its stem
// (so an ambiguous stem keeps all of them); a linked name that is itself cut is present while any roster name starts with its stem.
// A name with no key at all is never judged (counts as present).
function inRoster(idx, gameName) {
  const cut = isCutName(gameName);
  const key = nameKey(cut ? cutStem(gameName) : gameName);
  if (!key) return true;
  if (cut) {
    for (const k of idx.keys) if (k.startsWith(key)) return true;
    return false;
  }
  if (idx.keys.has(key)) return true;
  return idx.stems.some((s) => key.startsWith(s));
}

// linkedMembers: [{ discordId, gameName, source?, gameNameAt?, displayName?, bot? }]; roster: the member array of an import
// ([{ name }]) or the import doc; guildMemberIds: who is in the Discord server now - a Set / array of ids, or a Map(id -> { name?,
// bot? }) (a bot is skipped, a name replaces the stored displayName). -> [{ discordId, gameName, source, displayName, gameNameAt }] by name.
// opts: importedAt (when the roster was imported: a link made AFTER it is not judged, the roster cannot know that person yet) and
// previous (the member array of the import before it, or null): a "selfFree" name (typed by the member, unchecked) is judged only
// when it appeared in the previous roster, so a made-up name never turns into a "left the guild" flag.
// Conservative on purpose (a wrong flag costs a kick): names are compared with nameKey, a name with no key is never judged.
function findDeparted(linkedMembers, roster, guildMemberIds, { importedAt = null, previous = null } = {}) {
  const idx = indexRoster(roster);
  const prevIdx = previous ? indexRoster(previous) : null;
  const rosterAt = importedAt ? new Date(importedAt).getTime() : NaN;
  const inGuild = guildMemberIds instanceof Map ? guildMemberIds : new Map([...(guildMemberIds || [])].map((id) => [id, null]));
  const out = [];
  for (const l of linkedMembers || []) {
    const guildInfo = inGuild.get(l.discordId);
    if (!inGuild.has(l.discordId) || l.bot || (guildInfo && guildInfo.bot)) continue;
    const gameName = String(l.gameName || '');
    if (inRoster(idx, gameName)) continue;
    const source = l.source || 'admin';
    const linkedAt = l.gameNameAt ? new Date(l.gameNameAt).getTime() : NaN;
    if (!Number.isNaN(rosterAt) && !Number.isNaN(linkedAt) && linkedAt > rosterAt) continue; // linked after this roster was imported
    if (source === 'selfFree' && !(prevIdx && inRoster(prevIdx, gameName))) continue; // typed by the member and never seen in a roster
    out.push({ discordId: l.discordId, gameName, source, displayName: (guildInfo && guildInfo.name) || l.displayName || '', gameNameAt: l.gameNameAt || null });
  }
  return out.sort((a, b) => String(a.displayName || a.gameName).localeCompare(String(b.displayName || b.gameName), 'vi') || (a.discordId < b.discordId ? -1 : 1));
}

const MERGE_MIN_PART = 0.6; // "probably the same person": one name is inside the other and is at least this much of it
const MERGE_MIN_LEN = 3;

// How much of the longer name the shorter one is, when the longer contains it (folded names); 0 otherwise. Two names that merely look
// alike ("Hắc Long" / "Hắc Lang") score 0: only "the same name with something added" counts.
function partOf(a, b) {
  const [short, long] = [...a].length <= [...b].length ? [a, b] : [b, a];
  const n = [...short].length;
  return n >= MERGE_MIN_LEN && long.includes(short) ? n / [...long].length : 0;
}

// Roster names the automatic match gives to a Discord member (no stored link, but the rest of the bot treats them as that person's).
// match: gameRoster.matchGuild(...).match -> Map(nameKey -> discordId)
function autoHeldOf(match) {
  return new Map(((match && match.matched) || []).filter((m) => !m.manual && m.game && m.game.name).map((m) => [nameKey(String(m.game.name)), m.discordId]));
}

// People of `departed` whose name is very close to a roster character nobody else holds: most likely the same person under the
// name the game really shows ("Bạch Phàm" typed at the gate, "Bạch Phàm TD" in the roster), or who typed their in-game ID as a name.
// Pure. roster: the member array (or import doc) with { name, gameUid? }; linked: loadLinked() (the names somebody is linked to);
// autoHeld: autoHeldOf() (names matched automatically to somebody: only that person may get them).
// "Very close" = one name inside the other and most of it (partOf; names folded like everywhere else in the bot), never a mere
// look-alike. One character per person and one person per character, the closest pairs first.
// -> Map(discordId -> { from, name })
function mergeHints(departed, roster, linked, autoHeld = new Map()) {
  const members = Array.isArray(roster) ? roster : (roster && roster.members) || [];
  const holder = new Map(autoHeld);
  for (const l of linked || []) if (nameKey(String(l.gameName || ''))) holder.set(nameKey(String(l.gameName)), l.discordId);
  const named = members.filter((g) => g && g.name && nameKey(String(g.name)));
  const folded = (name) => gameRoster.fold(cutStem(String(name)));
  const pairs = [];
  for (const d of departed || []) {
    const typed = String(d.gameName || '').trim();
    for (const g of named) {
      const heldBy = holder.get(nameKey(String(g.name)));
      if (heldBy && heldBy !== d.discordId) continue;
      const sameId = /^\d{5,20}$/.test(typed) && String(g.gameUid || '') === typed;
      const score = sameId ? 2 : partOf(folded(typed), folded(g.name));
      if (score > MERGE_MIN_PART) pairs.push({ d, g, score });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const hints = new Map();
  const taken = new Set();
  for (const { d, g } of pairs) {
    if (hints.has(d.discordId) || taken.has(g.name)) continue;
    hints.set(d.discordId, { from: d.gameName, name: g.name });
    taken.add(g.name);
  }
  return hints;
}

const RENAME_DAY_SLACK = 2; // the rosters are not always imported the day they were filmed: two days either way

// The median of a list of numbers (null for an empty list).
function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

// A rename the game shows only through the numbers: the departed person's old character (in the previous roster) and exactly one
// newcomer of this roster (a name the previous roster did not have, held by nobody else) have the same class, and the newcomer's
// days in the guild continue the old count. The old count is the departed character's own row (it is not updated once the character
// is gone). elapsedDays = the days between the two imports; without it they are read from the characters both member arrays list
// under the same name (the median of their day differences), which only works when `previous` holds real older numbers
// (gameRoster.previous() returns today's rows, so the bot passes elapsedDays).
// Pure and conservative: no class or no days on either side, or two candidates either way, gives no hint.
// departed: findDeparted(); roster / previous: member arrays [{ name, className, daysInGuild }]; linked / autoHeld: as mergeHints.
// -> Map(discordId -> { from, name })
function renameHints(departed, roster, previous, linked = [], autoHeld = new Map(), { elapsedDays = null } = {}) {
  const now = Array.isArray(roster) ? roster : (roster && roster.members) || [];
  const before = Array.isArray(previous) ? previous : (previous && previous.members) || [];
  if (!now.length || !before.length) return new Map();
  const days = (g) => (g && Number.isFinite(Number(g.daysInGuild)) && g.daysInGuild !== '' && g.daysInGuild !== null ? Number(g.daysInGuild) : null);
  const prevByKey = new Map(before.filter((g) => g && nameKey(String(g.name || ''))).map((g) => [nameKey(String(g.name)), g]));
  const elapsed = Number.isFinite(elapsedDays) ? Math.round(elapsedDays) : median(now.map((g) => { const p = prevByKey.get(nameKey(String(g.name || ''))); return p && days(p) !== null && days(g) !== null ? days(g) - days(p) : null; }).filter((x) => x !== null && x >= 0));
  if (elapsed === null) return new Map();
  const holder = new Map(autoHeld);
  for (const l of linked || []) if (nameKey(String(l.gameName || ''))) holder.set(nameKey(String(l.gameName)), l.discordId);
  const newcomers = now.filter((g) => g && nameKey(String(g.name || '')) && !prevByKey.has(nameKey(String(g.name))) && g.className && days(g) !== null);
  const pick = new Map(); // discordId -> the one newcomer
  const claims = new Map(); // newcomer name -> how many departed people point at it
  for (const d of departed || []) {
    const p = prevByKey.get(nameKey(String(d.gameName || '')));
    if (!p || !p.className || days(p) === null) continue;
    const want = days(p) + elapsed;
    const cands = newcomers.filter((g) => {
      const heldBy = holder.get(nameKey(String(g.name)));
      return (!heldBy || heldBy === d.discordId) && sameClass(g.className, p.className) && Math.abs(days(g) - want) <= RENAME_DAY_SLACK;
    });
    if (cands.length !== 1) continue;
    pick.set(d.discordId, { d, g: cands[0] });
    claims.set(cands[0].name, (claims.get(cands[0].name) || 0) + 1);
  }
  const hints = new Map();
  for (const [id, { d, g }] of pick) if (claims.get(g.name) === 1) hints.set(id, { from: d.gameName, name: g.name });
  return hints;
}

// The in-game ID on the character each of these people is linked to now -> Map(discordId -> { uid, characterId }). People without one are left out.
async function linkedUids(guildId, discordIds) {
  if (!discordIds || !discordIds.length) return new Map();
  const rows = await db.q(
    `select m.discord_id, g.id, g.game_uid from discord_members m join character_links l on l.member_id = m.id join game_characters g on g.id = l.character_id
     where m.guild_id = $1 and m.discord_id = any($2) and g.game_uid is not null`,
    [guildId, discordIds]
  );
  return new Map(rows.map((r) => [r.discord_id, { uid: r.game_uid, characterId: r.id }]));
}

// A character that left the guild gives its in-game ID back (the person now plays under another name and takes the ID along).
// Only a character that is gone and that nobody is linked to: an ID in use is never taken. -> true when an ID was cleared
async function releaseDepartedUid(guildId, characterId) {
  const rows = await db.q(
    `update game_characters g set game_uid = null, game_uid_by = null
     where g.guild_id = $1 and g.id = $2 and g.left_at is not null and not exists (select 1 from character_links l where l.character_id = g.id) returning g.id`,
    [guildId, characterId]
  );
  return rows.length === 1;
}

// Everybody of the guild with a game name (any source) -> [{ discordId, gameName, source, displayName, gameNameAt }].
async function loadLinked(guildId) {
  const rows = await memberStore.listMembers(guildId, `gc.name is not null and gc.name <> ''`);
  return rows.map((r) => ({ discordId: r.discordId, gameName: r.gameName, source: r.gameNameSource || 'admin', displayName: r.displayName || '', gameNameAt: r.gameNameAt || null }));
}

// The import before the latest, for findDeparted's `previous`; only read when somebody in `linked` typed their own name.
// -> the member array, [] when there is no earlier import (then no selfFree name is judged), null when not needed.
async function previousMembers(guildId, linked) {
  if (!(linked || []).some((l) => l.source === 'selfFree')) return null;
  const prev = await gameRoster.previous(guildId);
  return (prev && prev.members) || [];
}

// A once-per-import claim kept in the guild settings: moves `idKey` to `rosterId` for the one caller that changes it. With `importedAt`
// the claim only moves forward (`atKey` is null or older than it). `extra` = more settings written with the claim.
async function claimImport(guildId, rosterId, importedAt, idKey, atKey, extra = {}) {
  const id = String(rosterId);
  const patch = { [idKey]: id, ...extra };
  const params = [guildId, id];
  let forward = '';
  if (importedAt) {
    patch[atKey] = new Date(importedAt);
    params.push(new Date(importedAt));
    forward = ` and (settings->>'${atKey}' is null or (settings->>'${atKey}')::timestamptz < $3)`;
  }
  params.push(JSON.stringify(patch));
  const rows = await db.q(
    `update guilds set settings = settings || $${params.length}::jsonb
     where id = $1 and (settings->>'${idKey}' is distinct from $2)${forward} returning id`,
    params
  );
  return rows.length === 1;
}

// Marks this import as handled. true only for the one caller that moved departNoticeRosterId to it, so two ticks / processes
// (or the upload and the tick) never post twice. With `importedAt` the claim only moves forward: an older import can never be
// claimed after a newer one (departNoticeImportedAt is null or older than it).
function claimNotice(guildId, rosterId, importedAt = null) {
  return claimImport(guildId, rosterId, importedAt, 'departNoticeRosterId', 'departNoticeImportedAt', { departNoticeIds: [], departNoticeMore: 0, departNoticeMerge: [] });
}

// Marks a game import as handled by the off notice. true only for the one caller that moved offNoticeRosterId to it; the claim only moves
// forward by importedAt (an older import can never be claimed after a newer one).
function claimOffNotice(guildId, rosterId, importedAt = null) {
  return claimImport(guildId, rosterId, importedAt, 'offNoticeRosterId', 'offNoticeImportedAt');
}

const MAX_NOTICE_IDS = 60;

// The people the posted notice really listed (the lines shown, not the "… và K người nữa"), for the unlink button. Only written
// while the import is still the claimed one. `more` = how many were left out of the lines.
// `joined` / `warId`: the people listed as still registered for that war (the 🗑️ Gỡ báo danh button acts on them only).
// `merge`: [{ id, from, name }] the "probably just another name" pairs the notice listed (the 🔀 Ghép tên mới button acts on them only).
async function saveNoticeIds(guildId, rosterId, ids, { more = 0, at = new Date(), joined = [], warId = null, merge = [] } = {}) {
  const patch = {
    departNoticeIds: [...ids].slice(0, MAX_NOTICE_IDS),
    departNoticeMore: more,
    departNoticeAt: at,
    departNoticeJoined: [...joined].slice(0, 200),
    departNoticeWarId: warId ? String(warId) : null,
    departNoticeMerge: [...merge].slice(0, MAX_NOTICE_IDS),
  };
  const rows = await db.q(`update guilds set settings = settings || $3::jsonb where id = $1 and settings->>'departNoticeRosterId' = $2 returning id`, [guildId, String(rosterId), JSON.stringify(patch)]);
  return rows.length; // 0 when the notice moved on to another import
}

// -> { rosterId, ids, more, at, joined, warId, merge } of the last posted notice, or null. Read from the DB (not the config cache).
async function getNotice(guildId) {
  const row = await db.one('select settings from guilds where id = $1', [guildId]);
  const c = row && row.settings;
  if (!c || !c.departNoticeRosterId) return null;
  return { rosterId: String(c.departNoticeRosterId), ids: c.departNoticeIds || [], more: c.departNoticeMore || 0, at: c.departNoticeAt ? new Date(c.departNoticeAt) : null, joined: c.departNoticeJoined || [], warId: c.departNoticeWarId || null, merge: c.departNoticeMerge || [] };
}

// Guilds that have somewhere to post the notice.
async function listNoticeConfigs() {
  return (await db.q(`select id, settings, created_at, updated_at from guilds where settings->>'adminChannelId' is not null`)).map(rowToConfig);
}

module.exports = { findDeparted, mergeHints, renameHints, autoHeldOf, linkedUids, releaseDepartedUid, loadLinked, previousMembers, claimNotice, claimOffNotice, saveNoticeIds, getNotice, listNoticeConfigs, MAX_NOTICE_IDS };
