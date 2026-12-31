// 📊 Báo cáo (adm:report): file name / time stamps of the report, and the name match that only pairs guild members by name.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { fileNameOf, stamps, targetsOf } = require('../src/bot/interactions/report');
const { matchDiscord } = require('../src/services/roster/match');
const gameRoster = require('../src/services/gameRosterService');

describe('📊 Báo cáo file', () => {
  it('names the file and the stamps in Vietnam time', () => {
    const now = new Date('2026-11-27T17:05:00Z'); // 00:05 on 28/11 in Vietnam
    assert.equal(fileNameOf(now), 'bao-cao-28-11-2026.html');
    assert.deepEqual(stamps(now), { when: 'Thứ 7 28/11/2026 00:05', today: '28/11/2026' });
  });

  it('aims at the guild\'s own headcount target, like the dashboard', () => {
    assert.equal(targetsOf({ rosterTarget: 42 }).official, 42);
    assert.equal(targetsOf({}).official, 50); // no saved target -> the default
    assert.equal(targetsOf({ rosterTarget: 99 }).official, 50); // above the cap -> the default
    assert.deepEqual([targetsOf({}).officialCap, targetsOf({}).apprenticeCap], [60, 20]);
    assert.equal(targetsOf({ offWarnDays: 9 }).offDays, 9);
  });
});

describe('name match only for guild members', () => {
  const members = [{ name: 'Cô Cô', className: 'Huyết Hà' }, { name: 'Alpha', className: 'Tố Vấn' }];
  it('a namesake marked auto:false is not paired by name, but stays listed', () => {
    const m = matchDiscord(members, [{ id: 'u1', name: 'Cô Cô', auto: false }, { id: 'u2', name: 'Alpha' }]);
    assert.deepEqual(m.matched.map((x) => [x.game.name, x.discordId]), [['Alpha', 'u2']]);
    assert.deepEqual(m.discordOnly.map((p) => p.id), ['u1']);
    assert.deepEqual(m.gameOnly.map((g) => g.name), ['Cô Cô']);
  });
  it('a hand pair still links someone without the role', () => {
    const m = matchDiscord(members, [{ id: 'u1', name: 'x', auto: false }], new Map([['u1', 'Cô Cô']]));
    assert.deepEqual(m.matched.map((x) => [x.game.name, x.discordId, x.how]), [['Cô Cô', 'u1', 'manual']]);
  });
  it('matchGuild marks people without the member role; without roleIds or without a role set nothing changes', async () => {
    const saved = { latest: gameRoster.latest, loadMappings: gameRoster.loadMappings, memberRoleOf: gameRoster.memberRoleOf };
    try {
      gameRoster.latest = async () => ({ members });
      gameRoster.loadMappings = async () => new Map();
      gameRoster.memberRoleOf = async () => 'R';
      const infos = [{ id: 'u1', name: 'Cô Cô', roleIds: ['other'] }, { id: 'u2', name: 'Alpha', roleIds: ['R'] }];
      let found = await gameRoster.matchGuild('g', infos);
      assert.deepEqual(found.match.matched.map((x) => x.discordId), ['u2']);
      found = await gameRoster.matchGuild('g', [{ id: 'u1', name: 'Cô Cô' }]);
      assert.deepEqual(found.match.matched.map((x) => x.discordId), ['u1'], 'no roleIds known: matched as before');
      found = await gameRoster.matchGuild('g', [{ id: 'u1', name: 'Cô Cô', roleIds: [] }, { id: 'u2', name: 'Alpha', roleIds: ['x'] }]);
      assert.equal(found.match.matched.length, 2, 'a role held by nobody (stale id) is ignored');
      gameRoster.memberRoleOf = async () => null;
      found = await gameRoster.matchGuild('g', infos);
      assert.equal(found.match.matched.length, 2, 'no member role configured: everybody by name');
    } finally {
      Object.assign(gameRoster, saved);
    }
  });
});
