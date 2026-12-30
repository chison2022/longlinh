// Who signed up for a war, and the Tuyến Khiên groups among them. Read-only on the main database; the 📋 Dữ liệu đăng ký
// file (bot/interactions/regExport) is the only caller.
const db = require('../db');
const linkService = require('./linkService');
const { LINKS_OF_M } = require('./members');

// THE joiner list of a war (everything the board shows about a person): the 'join' registrations in sign-up order ->
// [{ id (Discord id), name (in-game name when linked, else Discord name), discordName, linked, gameClass, className (class chosen at
// registration), rolePref, links (declared Tuyến Khiên partners), createdAt }].
async function listJoiners(warId) {
  if (!db.isId(String(warId))) return [];
  const rows = await db.q(
    `select m.discord_id as id, m.display_name as "discordName", r.class_name as "className", m.mission_pref as "rolePref", r.created_at as "createdAt",
            ${LINKS_OF_M} as links, g.name as "gameName", g.class_name as "gameClass"
       from registrations r join discord_members m on m.id = r.member_id
       left join character_links l on l.member_id = m.id
       left join game_characters g on g.id = l.character_id
      where r.war_id = $1 and r.status = 'join' order by r.created_at, m.discord_id`,
    [String(warId)]
  );
  return rows.map((r) => ({ ...r, name: r.gameName || r.discordName || r.id, discordName: r.discordName || '', linked: Boolean(r.gameName), links: r.links || [] }));
}

// Tuyến Khiên groups among these joiners: [[id]] of people linked (either one declared the link), 2 or more each.
const linkGroupsOf = (joiners) => linkService.buildGroups(joiners.map((j) => ({ discordId: j.id, links: j.links })), joiners.map((j) => j.id));

module.exports = { listJoiners, linkGroupsOf };
