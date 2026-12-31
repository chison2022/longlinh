// Everything the guild's tables are built from (reportFeed.buildSheet): read once here for the
// "📊 Báo cáo" HTML file. `infos` = the guild's Discord members (rosterService.memberInfo of a COMPLETE member cache).
const { isOn } = require('./features');
const warService = require('./warService');
const eventService = require('./eventService');
const { listRegistrations } = require('./registrationService');
const gameRosterService = require('./gameRosterService');
const linkService = require('./linkService');
const attendanceService = require('./attendanceService');
const { isStranger } = require('./rosterService');
const feed = require('./reportFeed');

// The day a roster shows: the date in its file name (thanh-vien-bang-YYYY-MM-DD.xlsx = the video date), else when it was imported.
function rosterDay(roster) {
  const m = /(\d{4})-(\d{2})-(\d{2})/.exec(roster.source || '');
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 5)) : roster.importedAt;
}

// -> the `data` argument of feed.buildSheet.
async function loadFeedData({ guildId, config, infos }) {
  const linked = await gameRosterService.loadMappings(guildId);
  const matchable = infos.filter((i) => !isStranger(i, config) || linked.has(i.id)); // a "Kẻ lạ mặt" is never auto-matched to a character
  const found = await gameRosterService.matchGuild(guildId, matchable.map((i) => ({ id: i.id, name: i.name, bot: i.bot, roleIds: i.roleIds })), undefined, linked);
  const [dbMembers, departed] = await Promise.all([linkService.loadMembers(guildId), gameRosterService.departedOf(guildId)]);

  // this week's war (between wars the most recent one stays instead of wiping the tab); history = the finished wars of the month
  const weekWar = (await warService.getCurrentEvent(guildId)) || (await warService.getLatestEvent(guildId));
  const done = (await warService.listSince(guildId, feed.monthStart())).filter((w) => w.status === 'done' && !(weekWar && String(w._id) === String(weekWar._id)));
  // the attendance matrix: the last finished wars whatever the month (the registrations of a war are read once for both tabs)
  const lastDone = await warService.listLastDone(guildId, feed.MATRIX_WARS);
  const regsOf = new Map();
  const withRegs = (war) => {
    const key = String(war._id);
    if (!regsOf.has(key)) regsOf.set(key, listRegistrations(war._id));
    return regsOf.get(key).then((regs) => ({ war, regs }));
  };
  const [week, history, matrix, attendance] = await Promise.all([
    weekWar ? withRegs(weekWar) : null,
    Promise.all(done.map(withRegs)),
    Promise.all(lastDone.map(withRegs)),
    attendanceService.history(guildId),
  ]);
  let events = null; // a switched-off feature or a guild that never had an event: no SuKien tab
  if (isOn(config, 'events')) {
    const { items, any } = await eventService.listForSheet(guildId);
    if (any) events = items;
  }
  return { config, infos, roster: found ? found.roster.members : [], rosterAt: found ? rosterDay(found.roster) : null, rosterImportedAt: found ? found.roster.importedAt : null, match: found ? found.match : null, dbMembers, departed, week, history, matrix, attendance, events };
}

module.exports = { loadFeedData, rosterDay };
