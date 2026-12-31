// The changes file of the "📊 Báo cáo" page (✏️ Sửa dữ liệu -> 📤 Xuất thay đổi, a .json) read back by the bot (📥 Nạp thay đổi):
// parse it, check every change against the data NOW (each change carries the value the page started from: a change whose data moved
// on since the report was made is skipped, never forced), then apply the ones that still hold.
// Changes (keyed by the game name of a character still in the guild):
//   link   { from, to }  Discord id | null   the character's Discord account (a hand pair; null = unlink)
//   cls    { from, to }  class name          the character's class (the next roster import writes the game's class again)
//   uid    { from, to }  digits | ''         the in-game ID
//   note   { from, to }  text | ''           the managers' note (game_characters.note)
//   attend { war, label, from, to }  bool    came to that war ("<war id>" or "<war id>#<round>") or not
const db = require('../db');
const gameRoster = require('./gameRosterService');
const memberStore = require('./members');
const { plainClass } = require('./lineupStyle');

const FILE_TYPE = 'longlinh-thay-doi';
const MAX_CHANGES = 500;
const NOTE_MAX = 300;
const ORDER = { link: 0, cls: 1, uid: 2, note: 3, attend: 4 };
const DISCORD_ID = /^\d{15,22}$/;
const WAR_KEY = /^([0-9a-f]{24})(?:#([1-9]))?$/;

const broken = (what) => new Error(`File bị hỏng: ${what}. Tải lại file bằng 📤 Xuất thay đổi trong báo cáo.`);
const str = (v, max) => typeof v === 'string' && v.length <= max;
const idOrNull = (v) => v === null || (typeof v === 'string' && DISCORD_ID.test(v));

// text of the file -> { reportAt, exportedAt, changes } | throws (Vietnamese sentence)
function parseChangesFile(text, guildId) {
  let f;
  try {
    f = JSON.parse(String(text).replace(/^﻿/, ''));
  } catch {
    throw new Error('File không phải JSON hợp lệ. Dùng đúng file tải bằng 📤 Xuất thay đổi trong báo cáo.');
  }
  if (!f || typeof f !== 'object' || f.type !== FILE_TYPE) throw new Error('Đây không phải file thay đổi của báo cáo (📤 Xuất thay đổi).');
  if (f.v !== 1) throw new Error('File thay đổi của phiên bản khác: tạo lại báo cáo bằng 📊 Báo cáo rồi sửa lại.');
  if (String(f.guildId) !== String(guildId)) throw new Error('File này là của server khác.');
  if (!Array.isArray(f.changes) || !f.changes.length) throw new Error('File không có thay đổi nào.');
  if (f.changes.length > MAX_CHANGES) throw new Error(`File có ${f.changes.length} thay đổi, tối đa ${MAX_CHANGES} một lần.`);
  const seen = new Set();
  const changes = [];
  for (const c of f.changes) {
    if (!c || typeof c !== 'object' || typeof c.op !== 'string' || !Object.hasOwn(ORDER, c.op) || !str(c.game, 64) || !c.game.trim()) throw broken('một thay đổi không đọc được');
    const game = c.game.trim();
    if (c.op === 'link' && !(idOrNull(c.from) && idOrNull(c.to))) throw broken(`Discord của ${game}`);
    if (c.op === 'cls' && !(str(c.from, 60) && str(c.to, 60) && c.to.trim())) throw broken(`phái của ${game}`);
    if (c.op === 'uid' && !(str(c.from, 20) && str(c.to, 20))) throw broken(`ID game của ${game}`);
    if (c.op === 'note' && !(str(c.from, NOTE_MAX + 50) && str(c.to, NOTE_MAX))) throw broken(`ghi chú của ${game}`);
    if (c.op === 'attend' && !(typeof c.from === 'boolean' && typeof c.to === 'boolean' && str(c.war, 30) && WAR_KEY.test(c.war))) throw broken(`chuyên cần của ${game}`);
    const key = `${c.op}|${gameRoster.storedKey(game)}|${c.war || ''}`;
    if (seen.has(key)) throw broken(`${game} bị sửa hai lần`);
    seen.add(key);
    const out = { op: c.op, game, from: c.from, to: c.op === 'note' || c.op === 'uid' || c.op === 'cls' ? c.to.trim() : c.to };
    if (c.op === 'attend') Object.assign(out, { war: c.war, label: str(c.label, 20) ? c.label : c.war.slice(-6) });
    changes.push(out);
  }
  changes.sort((a, b) => ORDER[a.op] - ORDER[b.op] || (a.op === 'link' ? (a.to ? 0 : 1) - (b.to ? 0 : 1) : 0)); // links first: new pairs, then unlinks
  return { reportAt: typeof f.reportAt === 'string' ? f.reportAt : null, exportedAt: typeof f.exportedAt === 'string' ? f.exportedAt : null, changes };
}

// The data the checks read, once. match = gameRosterService.matchGuild(...).match (the current links, automatic ones included).
async function loadState(guildId, match) {
  const chars = await db.q('select id, name, name_key, class_name, game_uid, note from game_characters where guild_id = $1 and left_at is null', [guildId]);
  const byKey = new Map(chars.map((c) => [c.name_key, c]));
  const linkOf = new Map(); // character name key -> { discordId, manual }
  for (const m of (match && match.matched) || []) linkOf.set(gameRoster.storedKey(m.game.name), { discordId: m.discordId, manual: Boolean(m.manual) });
  return { byKey, linkOf };
}

const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();

// changes + the guild's current data -> [{ change, ok, reason? }] (reason = why it is skipped, a Vietnamese sentence).
// people: Set of the Discord ids in the server; classes: config.classes; name(id) -> a Discord display name for the texts.
async function planChanges(guildId, changes, { match, people, classes = [], name = (id) => id }) {
  const { byKey, linkOf } = await loadState(guildId, match);
  const charName = (key) => [...byKey.values()].find((x) => gameRoster.storedKey(x.name) === key)?.name || key;
  const movedTo = new Set(changes.filter((c) => c.op === 'link' && c.to).map((c) => c.to)); // people this file pairs with a character
  const relinked = new Set(); // characters this file re-pairs (links come first in the sorted changes)
  const holderOf = new Map([...linkOf].map(([key, l]) => [l.discordId, key])); // Discord id -> the character it is linked to now
  const leaving = new Set(changes.filter((c) => c.op === 'link' && c.from).map((c) => `${c.from}|${gameRoster.storedKey(c.game)}`)); // pairs this file undoes
  const uidTo = new Map(changes.filter((c) => c.op === 'uid').map((c) => [gameRoster.storedKey(c.game), c.to])); // the ID each character gets in this file
  const plainClasses = new Set(classes.map((c) => plainClass(c) || c));
  const warIds = [...new Set(changes.filter((c) => c.op === 'attend').map((c) => WAR_KEY.exec(c.war)[1]))];
  const wars = warIds.length ? await db.q('select w.id, exists (select 1 from attendance_imports i where i.war_id = w.id) as imported from war_events w where w.guild_id = $1 and w.id = any($2)', [guildId, warIds]) : [];
  const warOf = new Map(wars.map((w) => [w.id, w]));
  const out = [];
  for (const c of changes) {
    const skip = (reason) => out.push({ change: c, ok: false, reason });
    const ch = byKey.get(gameRoster.storedKey(c.game));
    if (!ch) {
      skip('không còn trong danh sách game');
      continue;
    }
    const link = linkOf.get(gameRoster.storedKey(ch.name)) || null;
    const curLink = link ? link.discordId : null;
    if (c.op === 'link') {
      if (curLink !== c.from) skip(`Discord đã đổi thành ${curLink ? name(curLink) : 'không ghép'} sau lúc tạo báo cáo`);
      else if (c.to && !people.has(c.to)) skip(`${name(c.to)} không còn trong server`);
      else if (c.to && holderOf.has(c.to) && holderOf.get(c.to) !== gameRoster.storedKey(ch.name) && !leaving.has(`${c.to}|${holderOf.get(c.to)}`))
        skip(`${name(c.to)} đang ghép cho nhân vật khác (${charName(holderOf.get(c.to))}) sau lúc tạo báo cáo`);
      else if (!c.to && link && !link.manual && !movedTo.has(curLink)) skip(`${name(curLink)} đang tự khớp vì tên Discord giống tên game: ghép người đó sang tên khác, hoặc gỡ role thành viên của họ`);
      else {
        relinked.add(gameRoster.storedKey(ch.name));
        out.push({ change: c, ok: true });
      }
    } else if (c.op === 'cls') {
      const cur = plainClass(ch.class_name) || ch.class_name || '';
      if (!sameText(cur, c.from)) skip(`phái đã đổi thành ${cur || '—'} sau lúc tạo báo cáo`);
      else if (!plainClasses.has(c.to)) skip(`phái “${c.to}” không có trong danh sách phái của bang`);
      else out.push({ change: c, ok: true });
    } else if (c.op === 'uid') {
      const cleaned = gameRoster.cleanGameUid(c.to);
      if (!sameText(ch.game_uid, c.from)) skip(`ID game đã đổi thành ${ch.game_uid || '—'} sau lúc tạo báo cáo`);
      else if (cleaned.error) skip(cleaned.error);
      else {
        const holder = cleaned.uid ? await gameRoster.uidHolder(guildId, cleaned.uid, ch.id) : null;
        const freed = holder && !holder.left && uidTo.has(gameRoster.storedKey(holder.name)) && uidTo.get(gameRoster.storedKey(holder.name)) !== cleaned.uid; // this file gives the holder another ID
        if (holder && !freed) skip(holder.left ? `ID này thuộc nhân vật ${holder.name} (đã rời bang)` : `ID game này đang thuộc nhân vật ${holder.name}`);
        else out.push({ change: c, ok: true });
      }
    } else if (c.op === 'note') {
      if (!sameText(ch.note, c.from)) skip('ghi chú đã được sửa ở nơi khác sau lúc tạo báo cáo');
      else out.push({ change: c, ok: true });
    } else if (c.op === 'attend') {
      const [, warId, r] = WAR_KEY.exec(c.war);
      const war = warOf.get(warId);
      if (!war) skip('không tìm thấy trận này');
      else if (!war.imported) skip('trận này chưa có kết quả nhập từ video');
      else if (!curLink) skip('chưa ghép Discord nên không ghi được chuyên cần');
      else if (relinked.has(gameRoster.storedKey(ch.name))) skip('file này đổi cả Discord của nhân vật: nạp xong, tạo báo cáo mới rồi sửa chuyên cần sau');
      else {
        const came = Boolean(await db.one('select 1 as x from attendance_entries a join discord_members m on m.id = a.member_id where a.guild_id = $3 and a.war_id = $1 and a.round = $2 and m.discord_id = $4', [warId, Number(r || 1), guildId, curLink]));
        if (came !== c.from) skip(`chuyên cần trận này đã đổi sau lúc tạo báo cáo`);
        else out.push({ change: c, ok: true, discordId: curLink, warId, round: Number(r || 1), characterId: ch.id });
      }
    } else {
      skip('loại thay đổi không đọc được');
    }
  }
  return out;
}

// Applies the ok items of planChanges (in its order). by = the manager's Discord id. -> [{ change, ok, reason? }]
async function applyChanges(guildId, items, { by, displayName = () => undefined }) {
  const done = [];
  const uids = items.filter((x) => x.ok && x.change.op === 'uid');
  let uidResult = null; // the outcome of every ID change, written together
  if (uids.length) {
    try {
      await db.tx(async () => {
        await db.q('update game_characters set game_uid = null where guild_id = $1 and left_at is null and name_key = any($2)', [guildId, uids.map((x) => gameRoster.storedKey(x.change.game))]);
        for (const x of uids) {
          const r = await gameRoster.setGameUid(guildId, x.change.game, x.change.to);
          if (r.error) throw Object.assign(new Error(r.error.replace(/\*\*/g, '')), { uidChange: true });
        }
      });
      uidResult = { ok: true };
    } catch (err) {
      uidResult = { ok: false, reason: err.uidChange ? `${err.message} (không ghi ID game nào)` : `lỗi khi ghi ID game (${String(err.message).slice(0, 80)})` };
    }
  }
  for (const it of items.filter((x) => x.ok)) {
    const c = it.change;
    if (c.op === 'uid') {
      done.push({ change: c, ...uidResult });
      continue;
    }
    try {
      if (c.op === 'link' && c.to) {
        await gameRoster.setMappings(guildId, [{ discordId: c.to, gameName: c.game, displayName: displayName(c.to) }]);
      } else if (c.op === 'link') {
        const maps = await gameRoster.loadMappings(guildId);
        const key = gameRoster.storedKey(c.game);
        const holders = [...maps].filter(([, n]) => gameRoster.storedKey(n) === key).map(([id]) => id);
        if (holders.length) await gameRoster.removeMappings(guildId, holders);
      } else if (c.op === 'cls') {
        await db.q('update game_characters set class_name = $3, updated_at = now() where guild_id = $1 and name_key = $2 and left_at is null', [guildId, gameRoster.storedKey(c.game), c.to]);
        gameRoster.bump(guildId);
      } else if (c.op === 'note') {
        await db.q('update game_characters set note = $3, note_by = $4, note_at = now() where guild_id = $1 and name_key = $2 and left_at is null', [guildId, gameRoster.storedKey(c.game), c.to || null, by]);
      } else if (c.op === 'attend' && c.to) {
        const mid = await memberStore.memberId(guildId, it.discordId);
        const own = await db.one('select seen_name from attendance_entries where guild_id = $4 and war_id = $1 and round = $2 and character_id = $3 limit 1', [it.warId, it.round, it.characterId, guildId]);
        if (own) await db.q("update attendance_entries set member_id = $4, how = 'link' where war_id = $1 and round = $2 and seen_name = $3", [it.warId, it.round, own.seen_name, mid]);
        else await db.q(
          `insert into attendance_entries (guild_id, war_id, round, seen_name, character_id, member_id, how, stats) values ($7, $1, $2, $3, $4, $5, 'link', $6)
           on conflict (war_id, round, seen_name) do update set character_id = excluded.character_id, member_id = excluded.member_id, how = 'link'`,
          [it.warId, it.round, c.game, it.characterId, mid, JSON.stringify({ sua: by }), guildId]
        );
      } else if (c.op === 'attend') {
        await db.q('delete from attendance_entries a using discord_members m where m.id = a.member_id and a.guild_id = $3 and a.war_id = $1 and a.round = $2 and m.discord_id = $4', [it.warId, it.round, guildId, it.discordId]);
      }
      done.push({ change: c, ok: true });
    } catch (err) {
      done.push({ change: c, ok: false, reason: err.code === 'GAME_NAME_TAKEN' ? 'tên game vừa được ghép cho người khác' : `lỗi khi ghi (${String(err.message).slice(0, 80)})` });
    }
  }
  return done;
}

// The managers' notes of the characters still in the guild: { game name -> note }
async function notesOf(guildId) {
  const rows = await db.q("select name, note from game_characters where guild_id = $1 and left_at is null and note is not null and note <> ''", [guildId]);
  return Object.fromEntries(rows.map((r) => [r.name, r.note]));
}

// One line for a change. name(id) -> a Discord display name.
function describe(c, name = (id) => id) {
  const who = (id) => (id ? name(id) : 'không ghép');
  if (c.op === 'link') return `${c.game}: Discord ${who(c.from)} → ${who(c.to)}`;
  if (c.op === 'cls') return `${c.game}: phái ${c.from || '—'} → ${c.to}`;
  if (c.op === 'uid') return `${c.game}: ID game ${c.from || '—'} → ${c.to || '(xoá)'}`;
  if (c.op === 'note') return `${c.game}: ghi chú “${c.to ? c.to.slice(0, 60) : '(xoá)'}”`;
  return `${c.game} · ${c.label}: ${c.from ? 'đi' : 'không đi'} → ${c.to ? 'đi' : 'không đi'}`;
}

module.exports = { FILE_TYPE, MAX_CHANGES, parseChangesFile, planChanges, applyChanges, notesOf, describe };
