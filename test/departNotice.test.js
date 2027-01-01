// "Left the guild in game but still on Discord": findDeparted (pure), the notice payload and its two admin buttons (DB / Discord stubbed).
const { describe, it, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Collection, ContainerComponent, MessageFlags, PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const gameRoster = require('../src/services/gameRosterService');
const departure = require('../src/services/departureService');
const guildConfigService = require('../src/services/guildConfigService');
const refresher = require('../src/bot/refresher');
const warService = require('../src/services/warService');
const regService = require('../src/services/registrationService');
const memberStore = require('../src/services/members');
const { clearMemberCache } = require('../src/bot/memberCache');
const { sid, vn } = require('./helpers');

let config;
guildConfigService.getConfigOrDefault = async () => config;
const panelRefreshed = [];
refresher.schedulePanelRefresh = (...a) => panelRefreshed.push(a);
const adminHandler = require('../src/bot/interactions/admin');
const { buildDepartNotice, MAX_LINES } = require('../src/bot/ui/departNotice');

const { findDeparted } = departure;
const link = (n, gameName, source = 'admin', extra = {}) => ({ discordId: sid(n), gameName, source, displayName: `D${n}`, ...extra });
const roster = (...names) => names.map((name) => ({ name }));
const here = (...ns) => new Set(ns.map(sid));
const ids = (list) => list.map((d) => d.discordId);

describe('findDeparted', () => {
  it('flags a linked name that the roster does not have, and keeps one that it has', () => {
    const out = findDeparted([link(1, 'Kelo'), link(2, 'Đã Rời', 'self')], roster('Kelo'), here(1, 2));
    assert.deepEqual(out, [{ discordId: sid(2), gameName: 'Đã Rời', source: 'self', displayName: 'D2', gameNameAt: null }]);
  });
  it('compares by nameKey: case, accents, spacing and lookalike letters are the same name', () => {
    const roster1 = roster('Hắc Phong', 'Kelo', 'A B');
    assert.deepEqual(findDeparted([link(1, 'hac phong'), link(2, 'Кelo'), link(3, 'ab')], roster1, here(1, 2, 3)), []);
  });
  it('a roster name cut with "…" counts as the name of every linked name that starts with its stem', () => {
    assert.deepEqual(findDeparted([link(1, 'Nguyen Van Anh Tuan')], roster('Nguyễn Văn An…'), here(1)), []);
    assert.deepEqual(ids(findDeparted([link(1, 'Tran Van Binh')], roster('Nguyễn Văn An…'), here(1))), [sid(1)], 'another stem: still flagged');
  });
  it('an ambiguous cut stem keeps ALL the people it could be (never flags wrongly)', () => {
    const out = findDeparted([link(1, 'Nguyen Van Anh'), link(2, 'Nguyen Van An Khang')], roster('Nguyen Van A…'), here(1, 2));
    assert.deepEqual(out, []);
  });
  it('a linked name that is itself cut ("Abc…") is present while any roster name starts with it', () => {
    assert.deepEqual(findDeparted([link(1, 'Long Linh Đại Hiệp…')], roster('Long Linh Đại Hiệp Số Một'), here(1)), []);
    assert.deepEqual(ids(findDeparted([link(1, 'Long Linh Đại Hiệp…')], roster('Kelo'), here(1))), [sid(1)]);
  });
  it('only people still in the server; bots are skipped (by link flag or by the server member info)', () => {
    const linked = [link(1, 'Gone1'), link(2, 'Gone2'), link(3, 'Gone3'), link(4, 'Gone4', 'admin', { bot: true })];
    const inGuild = new Map([[sid(1), { name: 'Một' }], [sid(3), { name: 'Ba', bot: true }], [sid(4), { name: 'Bốn' }]]);
    assert.deepEqual(findDeparted(linked, roster('Kelo'), inGuild).map((d) => [d.discordId, d.displayName]), [[sid(1), 'Một']]);
  });
  it('guildMemberIds may be a Set or an array; the roster may be the import doc', () => {
    const linked = [link(1, 'Gone')];
    assert.equal(findDeparted(linked, { members: roster('Kelo') }, [sid(1)]).length, 1);
    assert.equal(findDeparted(linked, roster('Kelo'), new Set()).length, 0);
  });
  it('a name without a key (symbols only) is never judged; a legacy link has the admin source', () => {
    assert.deepEqual(findDeparted([link(1, '★★★')], roster('Kelo'), here(1)), []);
    assert.equal(findDeparted([{ discordId: sid(1), gameName: 'Gone' }], roster('Kelo'), here(1))[0].source, 'admin');
  });
  it('a link made AFTER the roster was imported is not judged (the roster cannot know that person)', () => {
    const at = vn(2026, 10, 8, 12);
    const before = link(1, 'Gone1', 'admin', { gameNameAt: vn(2026, 10, 8, 11) });
    const after = link(2, 'Gone2', 'self', { gameNameAt: vn(2026, 10, 8, 13) });
    const legacy = link(3, 'Gone3', 'admin', { gameNameAt: null });
    assert.deepEqual(ids(findDeparted([before, after, legacy], roster('Kelo'), here(1, 2, 3), { importedAt: at })), [sid(1), sid(3)]);
    assert.equal(findDeparted([after], roster('Kelo'), here(2)).length, 1, 'no importedAt given: nothing to compare with');
  });
  it('a selfFree (typed) name is judged only when the previous roster had it; otherwise never flagged', () => {
    const typed = link(1, 'Tự Gõ', 'selfFree');
    assert.deepEqual(findDeparted([typed], roster('Kelo'), here(1), { previous: roster('Kelo') }), [], 'never in a roster');
    assert.deepEqual(findDeparted([typed], roster('Kelo'), here(1)), [], 'no previous roster at all');
    assert.deepEqual(ids(findDeparted([typed], roster('Kelo'), here(1), { previous: roster('Kelo', 'tu go') })), [sid(1)], 'was in the previous roster, gone now');
    assert.deepEqual(ids(findDeparted([link(2, 'Tự Gõ', 'self')], roster('Kelo'), here(2))), [sid(2)], 'a checked link is judged as before');
  });
  it('a roster name cut as "..." counts as cut', () => {
    assert.deepEqual(findDeparted([link(1, 'Nguyen Van Anh Tuan')], roster('Nguyễn Văn An...'), here(1)), []);
    assert.deepEqual(findDeparted([link(1, 'Long Linh Đại Hiệp...')], roster('Long Linh Đại Hiệp Số Một'), here(1)), []);
  });
  it('sorted by the name shown', () => {
    const out = findDeparted([link(1, 'X1', 'admin', { displayName: 'Zed' }), link(2, 'X2', 'admin', { displayName: 'Anh' })], roster('Kelo'), here(1, 2));
    assert.deepEqual(ids(out), [sid(2), sid(1)]);
  });
});

describe('buildDepartNotice', () => {
  const people = (n, name = (i) => `Tên ${i}`) => Array.from({ length: n }, (_, i) => ({ discordId: sid(i + 1), gameName: name(i), source: ['admin', 'self', 'selfFree'][i % 3] }));
  const build = (departed) => buildDepartNotice({ rosterId: 'abc123', importedAt: vn(2026, 10, 8, 12), departed });
  const json = (payload) => payload.components[0].toJSON();
  const allText = (payload) => JSON.stringify(json(payload));

  it('people who still say "join" for the current war are listed apart, with a 🗑️ Gỡ báo danh button; none -> no button', () => {
    const payload = buildDepartNotice({ rosterId: 'abc123', importedAt: vn(2026, 10, 8, 12), departed: people(3), joined: [sid(2)], warTitle: 'Bang chiến T7 (24/10)' });
    const text = allText(payload);
    assert.match(text, /Vẫn đang báo danh Tham gia\*\* trận Bang chiến T7 \(24\/10\) \(1\): <@100000000000000002>/);
    assert.ok(text.includes('adm:depreg:abc123'));
    assert.deepEqual(payload.allowedMentions, { parse: [] });
    assert.ok(!allText(build(people(3))).includes('adm:depreg'));
  });

  it('people the bot took out of the open wars are listed in their own section, without a button', () => {
    const payload = buildDepartNotice({ rosterId: 'abc123', importedAt: vn(2026, 10, 8, 12), departed: people(3), removed: [sid(1), sid(3)] });
    const text = allText(payload);
    assert.match(text, /Đã tự gỡ khỏi bang chiến đang mở\*\* \(2\): <@100000000000000001>, <@100000000000000003>/);
    assert.ok(!text.includes('adm:depreg'));
    assert.ok(!allText(build(people(3))).includes('Đã tự gỡ'));
  });

  it('V2 container, warning accent, no mentions allowed, the wanted texts and the two buttons', () => {
    const payload = build(people(3));
    assert.equal(payload.flags & MessageFlags.IsComponentsV2, MessageFlags.IsComponentsV2);
    assert.deepEqual(payload.allowedMentions, { parse: [] });
    const c = json(payload);
    assert.equal(c.accent_color, 0xe67e22);
    const text = allText(payload);
    assert.ok(text.includes('### 🚪 Đã rời bang trong game nhưng còn trong Discord'));
    assert.match(text, /Theo danh sách game cập nhật <t:\d+:R> \(3 người\)\./);
    assert.ok(text.includes(`• <@${sid(1)}> — tên game **Tên 0** (liên kết: admin)`));
    assert.ok(text.includes('(liên kết: tự chọn)') && text.includes('(liên kết: tự nhập)'));
    assert.ok(text.includes('-# Có thể chỉ đổi tên, kiểm tra trước khi kick.'));
    const row = c.components.find((x) => x.components && x.components[0] && x.components[0].custom_id);
    assert.deepEqual(row.components.map((b) => [b.custom_id, b.label]), [['adm:depok:abc123', '✅ Đã xử lý'], ['adm:depunlink:abc123', '🔗 Gỡ liên kết những người này']]);
  });
  it('at most 40 lines, then "… và K người nữa"; the subtitle still counts everybody', () => {
    const text = allText(build(people(55)));
    assert.equal((text.match(/• <@/g) || []).length, MAX_LINES);
    assert.ok(text.includes('… và 15 người nữa'));
    assert.ok(text.includes('(55 người)'));
  });
  it('long names: the lines are cut to the 4000-char text budget with a "… và K người nữa" tail, never silently', () => {
    const payload = build(people(40, (i) => `${'Ê'.repeat(28)}${i}`));
    const texts = json(payload).components.filter((x) => typeof x.content === 'string').map((x) => x.content);
    assert.ok(texts.join('').length <= 4000, `${texts.join('').length}`);
    const shown = (allText(payload).match(/• <@/g) || []).length;
    assert.ok(shown >= 25 && shown <= MAX_LINES);
    if (shown < 40) assert.ok(allText(payload).includes(`… và ${40 - shown} người nữa`));
  });
  it('a game name cannot inject a mention or markdown', () => {
    const text = allText(build([{ discordId: sid(1), gameName: '<@123456789012345678> @everyone **x**', source: 'admin' }]));
    assert.ok(!text.includes('<@123456789012345678>'));
    assert.ok(!text.includes('@everyone'));
  });
});

describe('adm:depok / adm:depunlink', () => {
  const GUILD = '800000000000000002';
  const MANAGE = new PermissionsBitField(PermissionFlagsBits.ManageGuild);
  const NOBODY = new PermissionsBitField(PermissionFlagsBits.SendMessages);
  const person = (n, bot = false) => ({ id: sid(n), displayName: `D${n}`, user: { username: `u${n}`, bot }, roles: { cache: new Collection() } });
  const R1 = { _id: 'a'.repeat(24), importedAt: vn(2026, 10, 8, 12), members: roster('Kelo') };
  const R2 = { _id: 'b'.repeat(24), importedAt: vn(2026, 10, 9, 12), members: roster('Kelo', 'Gone2') };
  let latest;
  let notice;
  let linked;
  let removed;
  let members;
  let fetchFails;

  beforeEach(() => {
    clearMemberCache();
    config = { ...guildConfigService.defaultConfig(GUILD) };
    panelRefreshed.length = 0;
    removed = [];
    latest = R2;
    fetchFails = false;
    linked = [link(1, 'Kelo'), link(2, 'Gone1'), link(3, 'Gone2'), link(4, 'Gone4'), link(5, 'Gone5')];
    members = new Collection([1, 2, 3, 5].map((n) => [sid(n), person(n)])); // 4 left the server too
    mock.method(gameRoster, 'latest', async () => latest);
    mock.method(gameRoster, 'removeMappings', async (g, list) => {
      removed.push([g, list]);
      return list.length;
    });
    notice = { rosterId: R1._id, ids: [sid(2), sid(3), sid(5)], more: 0, at: vn(2026, 10, 8, 12, 30) }; // the people notice R1 listed
    mock.method(departure, 'loadLinked', async () => linked);
    mock.method(departure, 'getNotice', async () => notice);
    mock.method(console, 'warn', () => {});
  });

  function interaction({ admin = true, message, values } = {}) {
    const log = [];
    const perms = admin ? MANAGE : NOBODY;
    const guild = { id: GUILD, memberCount: members.size, members: { cache: members, fetch: async () => { if (fetchFails) throw new Error('timeout'); return members; } } };
    const i = {
      guildId: GUILD,
      guild,
      client: {},
      user: { id: sid(900) },
      message,
      values,
      member: { roles: [], permissions: perms },
      memberPermissions: perms,
      deferReply: async () => log.push(['deferReply']),
      deferUpdate: async () => log.push(['deferUpdate']),
      editReply: async (o) => log.push(['editReply', o]),
      followUp: async (o) => log.push(['followUp', o]),
    };
    return { i, log };
  }
  const last = (log, kind) => log.filter((l) => l[0] === kind).pop()[1];
  const noticeMessage = () => ({ components: buildDepartNotice({ rosterId: R1._id, importedAt: R1.importedAt, departed: [{ discordId: sid(2), gameName: 'Gone1', source: 'admin' }] }).components.map((c) => new ContainerComponent(c.toJSON())) }); // real parsed components, as a received message has them

  it('adm:depok: only an admin; others get a private "no permission" and the notice is untouched', async () => {
    const { i, log } = interaction({ admin: false, message: noticeMessage() });
    await adminHandler.handle(i, ['adm', 'depok', R1._id]);
    assert.deepEqual(log.map((l) => l[0]), ['deferUpdate', 'followUp']);
    assert.match(last(log, 'followUp').content, /không có quyền/);
    assert.equal(last(log, 'followUp').flags & MessageFlags.Ephemeral, MessageFlags.Ephemeral);
  });
  it('adm:depok: the notice becomes green, loses its buttons and says who handled it', async () => {
    const { i, log } = interaction({ message: noticeMessage() });
    await adminHandler.handle(i, ['adm', 'depok', R1._id]);
    assert.deepEqual(log.map((l) => l[0]), ['deferUpdate', 'editReply']);
    const payload = last(log, 'editReply');
    assert.deepEqual(payload.allowedMentions, { parse: [] });
    const c = payload.components[0].toJSON();
    assert.equal(c.accent_color, 0x2ecc71);
    const text = JSON.stringify(c);
    assert.ok(text.includes('Gone1') && text.includes('kiểm tra trước khi kick'), 'the original texts are kept');
    assert.match(text, new RegExp(`✅ <@${sid(900)}> đã xử lý <t:\\d+:R>`));
    assert.ok(!text.includes('custom_id'), 'no buttons');
  });
  it('adm:depunlink: only an admin (nothing is removed for anybody else)', async () => {
    const { i, log } = interaction({ admin: false });
    await adminHandler.handle(i, ['adm', 'depunlink', R2._id]);
    assert.deepEqual(log.map((l) => l[0]), ['deferReply', 'editReply']);
    assert.match(last(log, 'editReply'), /không có quyền/);
    assert.equal(removed.length, 0);
  });
  it('adm:depunlink: unlinks the listed people who are STILL departed and still here; a re-link in between is kept', async () => {
    // notice of R1: Gone1, Gone2, Gone5 (Gone4 had left the server). R2 (latest) has Gone2 again -> kept.
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'depunlink', R1._id]);
    assert.deepEqual(removed, [[GUILD, [sid(2), sid(5)]]]);
    assert.match(last(log, 'editReply'), /Đã gỡ liên kết tên game của 2 người/);
    assert.equal(panelRefreshed.length, 1);
  });
  it('adm:depunlink: nobody left to unlink -> says so and changes nothing', async () => {
    linked = [link(1, 'Kelo')];
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'depunlink', R1._id]);
    assert.equal(removed.length, 0);
    assert.match(last(log, 'editReply'), /Không còn ai cần gỡ/);
  });
  it('adm:depunlink: a notice whose import no longer exists is refused', async () => {
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'depunlink', R2._id]); // the stored notice is R1's
    assert.equal(removed.length, 0);
    assert.match(last(log, 'editReply'), /đã cũ/);
  });
  it('adm:depunlink: a link made after the notice was posted is kept', async () => {
    linked = [link(1, 'Kelo'), link(2, 'Gone1'), link(3, 'Gone2'), link(5, 'Gone5', 'self', { gameNameAt: vn(2026, 10, 8, 13) })];
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'depunlink', R1._id]);
    assert.deepEqual(removed, [[GUILD, [sid(2)]]], 'sid(5) re-linked after the notice; sid(3) is back in R2');
    assert.match(last(log, 'editReply'), /1 người/);
  });
  it('adm:depunlink: people the notice never listed are not touched; the hidden count is reported', async () => {
    notice = { ...notice, ids: [sid(2)], more: 2 }; // sid(5) was behind "… và 2 người nữa"
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'depunlink', R1._id]);
    assert.deepEqual(removed, [[GUILD, [sid(2)]]]);
    assert.match(last(log, 'editReply'), /2 người nữa.*chưa bị đụng tới/);
  });
  it('adm:depunlink: a notice that is not the stored (last posted) one is refused', async () => {
    notice = null;
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'depunlink', R1._id]);
    assert.equal(removed.length, 0);
    assert.match(last(log, 'editReply'), /đã cũ/);
  });
  it('adm:depunlink: an incomplete member list only adds a warning (it can hide people, never add one)', async () => {
    fetchFails = true;
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'depunlink', R1._id]);
    assert.deepEqual(removed, [[GUILD, [sid(2), sid(5)]]]);
    assert.match(last(log, 'editReply'), /Không tải đủ danh sách/);
  });

  // ---- the notice follows its buttons ----
  const warId = 'd'.repeat(24);
  const joinedNotice = (joined) => {
    const built = buildDepartNotice({ rosterId: R1._id, importedAt: R1.importedAt, departed: [{ discordId: sid(2), gameName: 'Gone1', source: 'admin' }], joined, warTitle: 'Trận T7' });
    const message = { components: built.components.map((c) => new ContainerComponent(c.toJSON())), edits: [] };
    message.edit = async (payload) => message.edits.push(payload);
    return message;
  };
  const warSetup = (regs) => {
    let current = regs;
    mock.method(warService, 'getEvent', async () => ({ _id: warId, title: 'Trận T7' }));
    mock.method(warService, 'getCurrentEvent', async () => ({ _id: warId, title: 'Trận T7' }));
    mock.method(regService, 'listRegistrations', async () => current.map((discordId) => ({ discordId, status: 'join' })));
    mock.method(regService, 'removeRegistrations', async (id, list) => {
      current = current.filter((x) => !list.includes(x));
      return list;
    });
    mock.method(memberStore, 'listMembers', async () => []);
    notice = { ...notice, warId, joined: regs };
  };

  it('🗑️ Gỡ báo danh: the "still registered" section and its button go, ✅ and 🔗 stay, a line says who did it', async () => {
    warSetup([sid(2)]);
    const message = joinedNotice([sid(2)]);
    const { i } = interaction({ message });
    await adminHandler.handle(i, ['adm', 'depreg', R1._id]);
    const text = JSON.stringify(message.edits[0].components);
    assert.ok(!text.includes('Vẫn đang báo danh') && !text.includes('adm:depreg:'));
    assert.ok(text.includes('adm:depok:') && text.includes('adm:depunlink:') && text.includes('Gone1'));
    assert.match(text, new RegExp(`<@${sid(900)}> đã gỡ báo danh 1 người`));
    assert.deepEqual(message.edits[0].allowedMentions, { parse: [] });
    assert.equal(message.edits[0].flags, MessageFlags.IsComponentsV2);
  });

  it('🔗 Gỡ liên kết: its button goes; people still registered keep their section and 🗑️ button', async () => {
    warSetup([sid(2)]);
    const message = joinedNotice([sid(2)]);
    const { i } = interaction({ message });
    await adminHandler.handle(i, ['adm', 'depunlink', R1._id]);
    const text = JSON.stringify(message.edits[0].components);
    assert.ok(!text.includes('adm:depunlink:'));
    assert.ok(text.includes('Vẫn đang báo danh') && text.includes('adm:depreg:'));
    assert.match(text, /đã gỡ liên kết 2 người/);
  });

  it('an incomplete member list keeps 🔗, and a second press replaces its note', async () => {
    warSetup([sid(2)]);
    fetchFails = true;
    const message = joinedNotice([sid(2)]);
    await adminHandler.handle(interaction({ message }).i, ['adm', 'depunlink', R1._id]);
    message.components = message.edits[0].components.map((c) => new ContainerComponent(c));
    await adminHandler.handle(interaction({ message }).i, ['adm', 'depunlink', R1._id]);
    const text = JSON.stringify(message.edits[1].components);
    assert.ok(text.includes('adm:depunlink:'));
    assert.equal(text.split('đã gỡ liên kết').length - 1, 1);
  });

  it('a war that is over: the old section and its 🗑️ button go', async () => {
    warSetup([sid(2)]);
    mock.method(warService, 'getCurrentEvent', async () => null);
    const message = joinedNotice([sid(2)]);
    await adminHandler.handle(interaction({ message }).i, ['adm', 'depreg', R1._id]);
    const text = JSON.stringify(message.edits[0].components);
    assert.ok(!text.includes('Vẫn đang báo danh') && !text.includes('adm:depreg:'));
  });

  // ---- adm:depmerge ----
  const R3 = { _id: 'c'.repeat(24), importedAt: vn(2026, 10, 10, 12), members: [{ name: 'Kelo' }, { name: 'Bạch Phàm TD' }, { name: 'Teru', gameUid: '12628403502' }] };
  const BOTH = [sid(2), sid(3)];
  const mergeSetup = () => {
    latest = R3;
    linked = [link(1, 'Kelo'), link(2, 'Bạch Phàm', 'selfFree'), link(3, '12628403502', 'selfFree')];
    notice = { rosterId: R3._id, ids: [], more: 0, at: vn(2026, 10, 10, 12, 30), merge: [{ id: sid(2), from: 'Bạch Phàm', name: 'Bạch Phàm TD' }, { id: sid(3), from: '12628403502', name: 'Teru' }] };
    members = new Collection([1, 2, 3, 9].map((n) => [sid(n), person(n)]));
    mock.method(gameRoster, 'loadMappings', async () => new Map());
    const calls = { mappings: [], uids: [], released: [] };
    mock.method(gameRoster, 'setMappings', async (g, pairs) => calls.mappings.push(pairs));
    mock.method(gameRoster, 'setGameUid', async (g, name, uid) => {
      calls.uids.push([name, uid]);
      return { name, uid };
    });
    mock.method(departure, 'linkedUids', async () => new Map([[sid(2), { uid: '2007103503', characterId: 283 }], [sid(3), { uid: '777777', characterId: 284 }]]));
    mock.method(departure, 'releaseDepartedUid', async (g, id) => calls.released.push(id));
    return calls;
  };
  it('adm:depmerge: only an admin', async () => {
    const calls = mergeSetup();
    const { i, log } = interaction({ admin: false, values: BOTH });
    await adminHandler.handle(i, ['adm', 'depmerge', R3._id]);
    assert.deepEqual(calls.mappings, []);
    assert.match(last(log, 'editReply'), /không có quyền/);
  });
  it('adm:depmerge: links the listed people to the roster name; the ID they had moves along unless the roster character has one', async () => {
    const calls = mergeSetup();
    const { i, log } = interaction({ values: BOTH });
    await adminHandler.handle(i, ['adm', 'depmerge', R3._id]);
    assert.deepEqual(calls.released, [283], 'the name they left gives its ID back first');
    assert.deepEqual(calls.mappings, [[{ discordId: sid(2), gameName: 'Bạch Phàm TD' }, { discordId: sid(3), gameName: 'Teru' }]]);
    assert.deepEqual(calls.uids, [['Bạch Phàm TD', '2007103503']], 'Teru already has an ID: left alone');
    const reply = last(log, 'editReply');
    assert.match(reply.content, /Đã ghép 2 người/);
    assert.deepEqual(reply.allowedMentions, { parse: [] });
    assert.equal(panelRefreshed.length, 1);
  });
  it('adm:depmerge: a pair handled since (name taken by somebody, or the person holds another name now) is skipped', async () => {
    const calls = mergeSetup();
    linked = [link(1, 'Kelo'), link(2, 'Tên Khác'), link(3, '12628403502', 'selfFree'), link(9, 'Teru')];
    const { i, log } = interaction({ values: BOTH });
    await adminHandler.handle(i, ['adm', 'depmerge', R3._id]);
    assert.deepEqual(calls.mappings, []);
    assert.match(last(log, 'editReply'), /Không còn ai cần ghép/);
  });
  it('adm:depmerge: an ID that cannot move is reported, the link is still made; an old notice is refused', async () => {
    const calls = mergeSetup();
    mock.method(gameRoster, 'setGameUid', async () => ({ error: 'ID này thuộc nhân vật khác' }));
    const a = interaction({ values: BOTH });
    await adminHandler.handle(a.i, ['adm', 'depmerge', R3._id]);
    assert.equal(calls.mappings.length, 1);
    assert.match(last(a.log, 'editReply').content, /ID 2007103503 chưa chuyển sang \*\*Bạch Phàm TD\*\*: ID này thuộc nhân vật khác/);
    const b = interaction({ values: BOTH });
    await adminHandler.handle(b.i, ['adm', 'depmerge', R1._id]);
    assert.equal(calls.mappings.length, 1);
    assert.match(last(b.log, 'editReply'), /đã cũ/);
  });
  it('adm:depmerge: only the people PICKED in the menu are linked', async () => {
    const calls = mergeSetup();
    const { i, log } = interaction({ values: [sid(3)] });
    await adminHandler.handle(i, ['adm', 'depmerge', R3._id]);
    assert.deepEqual(calls.mappings, [[{ discordId: sid(3), gameName: 'Teru' }]]);
    assert.match(last(log, 'editReply').content, /Đã ghép 1 người/);
  });
  it('adm:depmerge: a name the automatic match gives to another member is not taken; an old name that is back in the roster is left alone', async () => {
    const calls = mergeSetup();
    members = new Collection([[sid(2), person(2)], [sid(3), person(3)], [sid(9), { ...person(9), displayName: 'Bạch Phàm TD' }]]);
    const a = interaction({ values: [sid(2)] });
    await adminHandler.handle(a.i, ['adm', 'depmerge', R3._id]);
    assert.deepEqual(calls.mappings, [], 'member 9 is matched to that name by their Discord name');
    members = new Collection([1, 2, 3].map((n) => [sid(n), person(n)]));
    latest = { ...R3, members: [...R3.members, { name: 'Bạch Phàm' }] };
    const b = interaction({ values: [sid(2)] });
    await adminHandler.handle(b.i, ['adm', 'depmerge', R3._id]);
    assert.deepEqual(calls.mappings, [], 'the name the notice called gone is in the roster again');
  });
  it('adm:depmerge: a newer import than the notice, or an incomplete member list, changes nothing', async () => {
    const calls = mergeSetup();
    latest = { ...R3, _id: 'd'.repeat(24) };
    const a = interaction({ values: BOTH });
    await adminHandler.handle(a.i, ['adm', 'depmerge', R3._id]);
    assert.match(last(a.log, 'editReply'), /đã cũ/);
    latest = R3;
    fetchFails = true;
    const b = interaction({ values: BOTH });
    await adminHandler.handle(b.i, ['adm', 'depmerge', R3._id]);
    assert.match(last(b.log, 'editReply'), /Không tải đủ danh sách/);
    assert.deepEqual(calls.mappings, []);
  });
});

describe('mergeHints: a "departed" name next to an unclaimed roster name', () => {
  const { mergeHints } = departure;
  const gone = (n, gameName) => ({ discordId: sid(n), gameName, source: 'selfFree' });
  it('a typed name the roster shows with a suffix, and a longer spelling of it', () => {
    const linkedNow = [link(1, 'Kelo'), link(2, 'Bạch Phàm'), link(3, 'Hugo Vlad')];
    const hints = mergeHints([gone(2, 'Bạch Phàm'), gone(3, 'Hugo Vlad')], roster('Kelo', 'Bạch Phàm TD', 'Hugo Vladimir'), linkedNow);
    assert.deepEqual([...hints], [[sid(2), { from: 'Bạch Phàm', name: 'Bạch Phàm TD' }], [sid(3), { from: 'Hugo Vlad', name: 'Hugo Vladimir' }]]);
  });
  it('an in-game ID typed as the name finds the character with that ID', () => {
    const hints = mergeHints([gone(2, '12628403502')], [{ name: 'Teru', gameUid: '12628403502' }, { name: 'Khác', gameUid: '999999' }], [link(2, '12628403502')]);
    assert.deepEqual(hints.get(sid(2)), { from: '12628403502', name: 'Teru' });
  });
  it('a roster name somebody is linked to is never offered; a different name gives no hint', () => {
    assert.equal(mergeHints([gone(2, 'Bạch Phàm')], roster('Bạch Phàm TD'), [link(2, 'Bạch Phàm'), link(7, 'bach pham td')]).size, 0);
    assert.equal(mergeHints([gone(2, 'Đã Rời Hẳn')], roster('Kelo', 'Người Mới'), [link(2, 'Đã Rời Hẳn')]).size, 0);
    assert.equal(mergeHints([gone(2, 'Lan')], roster('Thanh Lan Hương'), [link(2, 'Lan')]).size, 0, 'a short name inside a long one is not enough');
    assert.equal(mergeHints([gone(2, 'Ken')], roster('Kenzo1'), [link(2, 'Ken')]).size, 0, 'half of a longer name is not enough either');
    assert.equal(mergeHints([gone(2, 'Hắc Long')], roster('Hắc Lang'), [link(2, 'Hắc Long')]).size, 0, 'a look-alike is not the same name with something added');
  });
  it('a roster name the automatic match gives to somebody else is not offered; to the person themself it is', () => {
    const auto = new Map([[gameRoster.nameKey('Bạch Phàm TD'), sid(9)]]);
    assert.equal(mergeHints([gone(2, 'Bạch Phàm')], roster('Bạch Phàm TD'), [link(2, 'Bạch Phàm')], auto).size, 0);
    const own = new Map([[gameRoster.nameKey('Bạch Phàm TD'), sid(2)]]);
    assert.equal(mergeHints([gone(2, 'Bạch Phàm')], roster('Bạch Phàm TD'), [link(2, 'Bạch Phàm')], own).size, 1);
  });
  it('one roster name goes to one person only: the closest', () => {
    const hints = mergeHints([gone(2, 'Bạch Phà'), gone(3, 'Bạch Phàm T')], roster('Bạch Phàm TD'), [link(2, 'Bạch Phà'), link(3, 'Bạch Phàm T')]);
    assert.deepEqual([...hints.keys()], [sid(3)]);
  });
});

describe('buildDepartNotice with "có thể chỉ khác tên"', () => {
  const maybe = [{ id: sid(7), from: 'Bạch Phàm', name: 'Bạch Phàm TD' }];
  const json = (p) => JSON.stringify(p.components.map((c) => c.toJSON()));
  it('lists the pair in its own section with a 🔀 button; the people are not among the departed lines', () => {
    const text = json(buildDepartNotice({ rosterId: 'abc123', importedAt: vn(2026, 10, 8, 12), departed: [{ discordId: sid(2), gameName: 'Gone1', source: 'admin' }], maybe }));
    assert.ok(text.includes('Có thể chỉ khác tên') && text.includes('Bạch Phàm TD'));
    assert.ok(text.includes('adm:depmerge:abc123') && text.includes('adm:depunlink:abc123'));
    assert.ok(text.includes('Bạch Phàm → Bạch Phàm TD') && text.includes(sid(7)), 'a select option per person, the Discord id as its value');
    assert.ok(text.includes('(2 người)'));
  });
  it('only such people: no empty list, no unlink button', () => {
    const text = json(buildDepartNotice({ rosterId: 'abc123', importedAt: vn(2026, 10, 8, 12), departed: [], maybe }));
    assert.ok(text.includes('adm:depmerge:abc123') && text.includes('adm:depok:abc123'));
    assert.ok(!text.includes('adm:depunlink'));
  });
  it('nobody of that kind: the notice is the one it always was', () => {
    assert.ok(!json(buildDepartNotice({ rosterId: 'abc123', importedAt: vn(2026, 10, 8, 12), departed: [{ discordId: sid(2), gameName: 'Gone1', source: 'admin' }] })).includes('depmerge'));
  });
});

describe('renameHints: a wholly new name found from the numbers of the previous roster', () => {
  const { renameHints } = departure;
  const gone = (n, gameName) => ({ discordId: sid(n), gameName, source: 'admin' });
  const m = (name, className, daysInGuild) => ({ name, className, daysInGuild });
  // the 20/11 -> 25/11 import of Thiên Các: four people renamed in game, Phượng Hậu really left
  const before = [m('Teru', 'Toái Mộng', 20), m('Dạ Tiểu Mộng', 'Toái Mộng', 25), m('Bánh Ngọt', 'Tố Vấn', 25), m('Bạch Ly Vũ', 'Tố Vấn', 21), m('BoaBoo', 'Huyết Hà', 25), m('ZALO', 'Thiết Y', 18), m('Phượng Hậu', 'Tố Vấn', 12), m('Thiên Khảii', 'Tố Vấn', 22)];
  const after = [m('Teru', 'Toái Mộng', 25), m('Dạ Tiểu Mộng', 'Toái Mộng', 30), m('Tomás', 'Tố Vấn', 30), m('BNAT', 'Tố Vấn', 26), m('Boaás', 'Huyết Hà', 30), m('Felkin', 'Thiết Y', 23), m('Thiên Khảii', 'Tố Vấn', 27), m('Vân Nhược Ly', 'Tố Vấn', 3)];
  const departed = [gone(1, 'Bánh Ngọt'), gone(2, 'Bạch Ly Vũ'), gone(3, 'BoaBoo'), gone(4, 'ZALO'), gone(5, 'Phượng Hậu')];
  it('pairs each renamed person with the newcomer whose class and days continue the old count; a real departure gets nothing', () => {
    const hints = renameHints(departed, after, before, [link(9, 'Teru')]);
    assert.deepEqual(Object.fromEntries([...hints].map(([id, h]) => [id, h.name])), { [sid(1)]: 'Tomás', [sid(2)]: 'BNAT', [sid(3)]: 'Boaás', [sid(4)]: 'Felkin' });
    assert.equal(hints.has(sid(5)), false);
  });
  it('two candidates of the same class and days give no hint (never a guess between two people)', () => {
    const hints = renameHints([gone(1, 'Bánh Ngọt')], [...after, m('Tomás 2', 'Tố Vấn', 31)], before);
    assert.equal(hints.has(sid(1)), false);
  });
  it('a newcomer somebody else is linked to is not offered; no previous roster or no days gives nothing', () => {
    assert.equal(renameHints([gone(1, 'Bánh Ngọt')], after, before, [link(7, 'Tomás')]).has(sid(1)), false);
    assert.equal(renameHints(departed, after, null).size, 0);
    assert.equal(renameHints([gone(1, 'Bánh Ngọt')], after.map((g) => ({ ...g, daysInGuild: null })), before).size, 0);
  });
  it('two departed people pointing at the same newcomer: neither gets it', () => {
    const hints = renameHints([gone(1, 'Bánh Ngọt'), gone(6, 'Song Sinh')], after, [...before, m('Song Sinh', 'Tố Vấn', 25)]);
    assert.equal(hints.size, 0);
  });
});


describe('renameHints with the bot data: the previous roster rows carry today numbers', () => {
  const { renameHints } = departure;
  const m = (name, className, daysInGuild) => ({ name, className, daysInGuild });
  it('the days between the imports come from elapsedDays (6 days of import gap, the game counted 5)', () => {
    // gameRoster.previous() returns the current rows: the people still here show today's days, only the departed row keeps its old count
    const prevRows = [m('Teru', 'Toái Mộng', 25), m('Bánh Ngọt', 'Tố Vấn', 25)];
    const now = [m('Teru', 'Toái Mộng', 25), m('Tomás', 'Tố Vấn', 30)];
    const gone = [{ discordId: sid(1), gameName: 'Bánh Ngọt', source: 'admin' }];
    assert.equal(renameHints(gone, now, prevRows).size, 0, 'the median of today-vs-today is 0: no hint without elapsedDays');
    assert.equal(renameHints(gone, now, prevRows, [], new Map(), { elapsedDays: 6 }).get(sid(1)).name, 'Tomás');
  });
});
