// "Nhất Tuyến Khiên" links (persistent per guild member). Links mirror in-game affinity (>= 3000), which is symmetric:
// ONE declaration is enough - A.links has B OR B.links has A means A-B are linked. Connected components of the links are
// "nhóm Tuyến Khiên" (only a group inside one PT benefits in game). Pure helpers first, then db.
const db = require('../db');
const memberStore = require('./members');

const defaults = require('../../config/defaults');

const MAX_LINKS = 5; // declared links kept per member = picks per panel action (a whole PT of 6 = 5 partners)
const MAX_GROUP = defaults.partySize; // a Tuyến Khiên group never exceeds one PT

const linksOf = (m) => (m && Array.isArray(m.links) ? m.links : []);

// members: [{ discordId, links }] -> [[id]] groups of >= 2 people joined by (undirected) links. `only` (Set/array of ids,
// optional) limits the people considered: a chain A-B-C without B is no group A+C. Ids are sorted inside a group and
// groups by first id, so the result never depends on input order.
function buildGroups(members, only = null) {
  const allowed = only ? new Set(only) : null;
  const adj = new Map();
  const edge = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a).add(b);
  };
  for (const m of members || []) {
    for (const b of linksOf(m)) {
      if (b === m.discordId || (allowed && !(allowed.has(m.discordId) && allowed.has(b)))) continue;
      edge(m.discordId, b);
      edge(b, m.discordId);
    }
  }
  const seen = new Set();
  const groups = [];
  for (const start of [...adj.keys()].sort()) {
    if (seen.has(start)) continue;
    const comp = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const id = stack.pop();
      comp.push(id);
      for (const n of adj.get(id) || []) {
        if (seen.has(n)) continue;
        seen.add(n);
        stack.push(n);
      }
    }
    groups.push(comp.sort());
  }
  return groups.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

// Everybody directly linked to `id` (declared by id or declaring id), sorted.
function neighborsOf(members, id) {
  const out = new Set(linksOf((members || []).find((m) => m.discordId === id)));
  for (const m of members || []) if (m.discordId !== id && linksOf(m).includes(id)) out.add(m.discordId);
  out.delete(id);
  return [...out].sort();
}

// People who declared `id` but whom `id` has not declared back ("A đã khai bạn"), sorted.
function declaredBy(members, id) {
  const mine = new Set(linksOf((members || []).find((m) => m.discordId === id)));
  return (members || [])
    .filter((m) => m.discordId !== id && linksOf(m).includes(id) && !mine.has(m.discordId))
    .map((m) => m.discordId)
    .sort();
}

// The group containing `id` (array of ids) or null.
const groupOf = (groups, id) => (groups || []).find((g) => g.includes(id)) || null;

// { groups, carriers } for the people registered join in `regs`: what the board, image and exports need.
function contextFor(members, regs) {
  const people = (regs || []).filter((r) => r.status === 'join').map((r) => r.discordId);
  const here = new Set(people);
  return {
    groups: buildGroups(members, here),
    edges: edgesOf(members, here),
    carriers: new Set((members || []).filter((m) => m.tuyenKhien && here.has(m.discordId)).map((m) => m.discordId)),
  };
}

// Undirected links [[a, b]] (a < b, unique) between people of `only` (Set).
function edgesOf(members, only) {
  const seen = new Set();
  const out = [];
  for (const m of members || []) {
    for (const b of linksOf(m)) {
      if (b === m.discordId || !only.has(m.discordId) || !only.has(b)) continue;
      const [x, y] = m.discordId < b ? [m.discordId, b] : [b, m.discordId];
      if (seen.has(`${x}|${y}`)) continue;
      seen.add(`${x}|${y}`);
      out.push([x, y]);
    }
  }
  return out;
}

// The people the panel menu shows as selected: my declared links first, then those who declared me, max MAX_LINKS.
function menuIds(members, id) {
  const mine = linksOf((members || []).find((m) => m.discordId === id)).filter((x) => x !== id);
  return [...new Set([...mine, ...declaredBy(members, id)])].slice(0, MAX_LINKS);
}

// Sanitized pick list: strings, unique, never self, at most MAX_LINKS.
const cleanIds = (ids, self) => [...new Set((ids || []).map(String))].filter((id) => id && id !== self).slice(0, MAX_LINKS);

// What a pick from the panel does. `shown` = the ids the menu really showed as selected (unknown: only MY OWN declared links, so an unseen declarer is never unlinked); one of
// them not picked any more is REMOVED (from my list and, via `unlink`, from the other person's list); picks are added.
// A pick that would make my group bigger than one PT (MAX_GROUP) is rejected (stays out of `links`).
// -> { links: new declared list of `me`, accepted: the picks taken that I had not declared before, unlink: ids whose list must drop `me`, rejected: [id] }
function planLinks(members, me, picks, shown = null) {
  const ids = cleanIds(picks, me);
  const removed = (shown ? [...new Set(shown.map(String))] : linksOf((members || []).find((m) => m.discordId === me))).filter((id) => id !== me && !ids.includes(id));
  const mine = linksOf((members || []).find((m) => m.discordId === me));
  const kept = mine.filter((id) => !removed.includes(id) && !ids.includes(id));
  // declared lists as they would be without this action's additions
  const base = (members || []).filter((m) => m.discordId !== me).map((m) => ({ discordId: m.discordId, links: linksOf(m).filter((x) => x !== me || !removed.includes(m.discordId)) }));
  const sizeWith = (mine) => (groupOf(buildGroups([...base, { discordId: me, links: mine }]), me) || [me]).length;
  const linked = new Set(neighborsOf([...base, { discordId: me, links: kept }], me));
  const accepted = [];
  const rejected = [];
  let current = [...kept];
  for (const id of [...ids.filter((x) => linked.has(x)), ...ids.filter((x) => !linked.has(x))]) {
    const next = [...current, id];
    const before = sizeWith(current);
    if (linked.has(id) || sizeWith(next) <= Math.max(MAX_GROUP, before)) {
      current = next;
      accepted.push(id);
    } else rejected.push(id);
  }
  return { links: [...ids.filter((id) => accepted.includes(id)), ...kept].slice(0, MAX_LINKS), accepted: ids.filter((id) => accepted.includes(id) && !mine.includes(id) && !linked.has(id)), unlink: removed, rejected };
}

// ---------- db ----------

// Members of the guild that carry the passive, declared somebody or stated a mission wish (all that group building and the
// mission split need; the wishes are read with missions.prefsOf). `links` = declared partners' Discord ids in list order.
function loadMembers(guildId) {
  return db.q(
    `select m.discord_id as "discordId", m.display_name as "displayName", m.tuyen_khien as "tuyenKhien", ${memberStore.LINKS_OF_M} as links, m.mission_pref as "missionPref"
     from discord_members m where m.guild_id = $1 and (m.tuyen_khien or m.mission_pref <> 'any' or exists (select 1 from tk_links t where t.member_id = m.id))`,
    [guildId]
  );
}

// The declared partners of row `mid`, Discord ids in list order.
async function storedLinks(mid) {
  const rows = await db.q('select p.discord_id as id from tk_links t join discord_members p on p.id = t.partner_id where t.member_id = $1 order by t.position', [mid]);
  return rows.map((r) => r.id);
}

// Locking rule: a member's list (its tk_links rows) is only changed while that member's discord_members row is locked. setLinks
// locks its own row and rewrites its list from the stored rows; removing me from someone else's list first locks THAT member's
// row, so it waits for (or is waited on by) that member's own setLinks and the removal is never undone by a stale rewrite.
// The locks are `for no key update`: they block each other but not the key-share lock the tk_links foreign key check takes on a
// partner's row, so two members linking each other at the same moment do not deadlock.

// Two people changing links that involve each other at the same moment lock the same rows in opposite order; PostgreSQL aborts one
// (40P01, nothing written). Run it once more: by then the other has committed. Inside an outer transaction the failed attempt is a
// rolled-back savepoint (see db.tx), so the retry runs too, but it only helps when the deadlock involved locks taken inside it.
async function onceMoreOnDeadlock(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err && err.code === '40P01') return fn();
    throw err;
  }
}

// Member row ids of these Discord ids in the guild, created when missing, without locking existing rows. -> Map discordId -> id
async function memberIdsOf(guildId, discordIds) {
  if (!discordIds.length) return new Map();
  await db.q(`insert into discord_members (guild_id, discord_id) select $1, unnest($2::text[]) on conflict (guild_id, discord_id) do nothing`, [guildId, discordIds]);
  const rows = await db.q('select id, discord_id from discord_members where guild_id = $1 and discord_id = any($2)', [guildId, discordIds]);
  return new Map(rows.map((r) => [r.discord_id, r.id]));
}

// Apply a panel pick (see planLinks; `shown` = ids the menu displayed). Returns { links, rejected }. Runs in one transaction that
// locks my row first, and my list is rebuilt from the stored one (removed ones out, new picks first, capped); the people whose list
// drops me are locked before their rows are deleted (rule above), so a concurrent change is never overwritten. A partner with no
// member row yet (picked from the Discord member menu) gets one.
async function setLinks(guildId, discordId, picks, shown = null) {
  return onceMoreOnDeadlock(() => db.tx(async () => {
    const mid = await memberStore.memberId(guildId, discordId);
    await db.one('select id from discord_members where id = $1 for no key update', [mid]);
    const stored = await storedLinks(mid);
    const plan = planLinks(await loadMembers(guildId), discordId, picks, shown);
    if (plan.unlink.length) {
      await db.q('select id from discord_members where guild_id = $1 and discord_id = any($2) order by id for no key update', [guildId, plan.unlink]);
      await db.q(
        'delete from tk_links t using discord_members p where t.member_id = p.id and t.partner_id = $3 and p.guild_id = $1 and p.discord_id = any($2)',
        [guildId, plan.unlink, mid]
      );
    }
    // only the NEW picks are added; links kept from before come from the stored rows, so a concurrent removal sticks
    const add = plan.accepted.filter((id) => !plan.unlink.includes(id));
    const keep = stored.filter((id) => !plan.unlink.includes(id) && !add.includes(id));
    const links = [...add, ...keep].slice(0, MAX_LINKS);
    const ids = await memberIdsOf(guildId, links);
    const partners = links.map((id) => {
      if (!ids.has(id)) throw new Error(`Tuyến Khiên: no member row for ${id}`);
      return ids.get(id);
    });
    // the list is written again as a whole: delete first, so (member_id, position) never sees two rows at once
    await db.q('delete from tk_links where member_id = $1', [mid]);
    if (partners.length) {
      await db.q(
        'insert into tk_links (guild_id, member_id, partner_id, position) select $1, $2, p.id, p.ord - 1 from unnest($3::bigint[]) with ordinality as p (id, ord)',
        [guildId, mid, partners]
      );
    }
    return { links, rejected: plan.rejected };
  }));
}

// Remove every link of `discordId` in both directions. Locks that member and everyone who declared them first (rule above).
async function clearLinks(guildId, discordId) {
  await onceMoreOnDeadlock(() => db.tx(async () => {
    const me = await db.one('select id from discord_members where guild_id = $1 and discord_id = $2', [guildId, discordId]);
    if (!me) return;
    await db.q('select id from discord_members where id = $1 or id in (select member_id from tk_links where partner_id = $1) order by id for no key update', [me.id]);
    await db.q('delete from tk_links where member_id = $1 or partner_id = $1', [me.id]);
  }));
}

// Flip the passive flag atomically (no read of other members); returns the new value.
async function toggleCarries(guildId, discordId) {
  return db.tx(async () => {
    const mid = await memberStore.memberId(guildId, discordId);
    return (await db.one('update discord_members set tuyen_khien = not tuyen_khien where id = $1 returning tuyen_khien', [mid])).tuyen_khien;
  });
}

module.exports = { MAX_LINKS, MAX_GROUP, buildGroups, menuIds, neighborsOf, declaredBy, groupOf, contextFor, planLinks, loadMembers, setLinks, clearLinks,  toggleCarries };
