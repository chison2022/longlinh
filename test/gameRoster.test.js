// In-game member roster: diff, Discord matching and the admin handlers (DB / Discord stubbed). The .json reader has its
// own file (rosterJson.test.js), the HTML page too (rosterPage.test.js).
const { describe, it, beforeEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const { Collection, PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const gameRoster = require('../src/services/gameRosterService');
const guildConfigService = require('../src/services/guildConfigService');
const defaults = require('../config/defaults');
const { clearMemberCache } = require('../src/bot/memberCache');
const { clearClassStyles } = require('../src/bot/classStyle');
const { assertEmbed } = require('./discordLimits');
const { sid, vn } = require('./helpers');

let config;
guildConfigService.getConfigOrDefault = async () => config;
const refresher = require('../src/bot/refresher');
const panelRefreshed = []; // schedulePanelRefresh calls (stubbed before the handlers capture it)
refresher.schedulePanelRefresh = (...a) => panelRefreshed.push(a);
const departNotice = require('../src/bot/departNotice');
const offNotice = require('../src/bot/offNotice');
const adminHandler = require('../src/bot/interactions/admin');
const gameRosterHandler = require('../src/bot/interactions/gameRoster');
const { buildPanel } = require('../src/bot/ui/panel');
const { buildGameUploadModal } = require('../src/bot/ui/settingsModal');
const rosterPage = require('../src/services/rosterPage');

const CLASSES = defaults.classes;

const m = (name, extra = {}) => ({ name, rank: 'Bang Chúng', className: 'Thiết Y', daysInGuild: 10, status: 'Online', ...extra });

describe('matchDiscord', () => {
  const game = [m('Nhất Kiếm Thử'), m('Hắc Phong L…'), m('Cabät'), m('Kelo'), m('Chỉ Game')];
  const info = (id, name, bot = false) => ({ id, name, bot });

  it('exact match after NFKC / lower-case / punctuation + spaces stripped', () => {
    const r = gameRoster.matchDiscord(game, [info('1', 'NHẤT  kiếm_thử'), info('2', '𝓚𝓮𝓵𝓸')]);
    assert.deepEqual(r.matched.map((x) => [x.game.name, x.discordId]), [['Nhất Kiếm Thử', '1'], ['Kelo', '2']]);
  });
  it('then accent-folded, then prefix for a game name cut with "…"', () => {
    const r = gameRoster.matchDiscord(game, [info('1', 'Cabat'), info('2', 'Hắc Phong Lan Anh')]);
    assert.deepEqual(r.matched.map((x) => [x.game.name, x.discordId]), [['Cabät', '1'], ['Hắc Phong L…', '2']]);
    const two = gameRoster.matchDiscord(game, [info('2', 'Hắc Phong Lan Anh'), info('3', 'hac phong l')]);
    assert.deepEqual(two.matched, [], 'a cut name that two people start with is ambiguous: nobody gets it');
    assert.deepEqual(two.discordOnly.map((x) => x.id), ['2', '3']);
  });
  it('a cut game name needs the prefix, it is not matched exactly; an empty stem matches nobody', () => {
    assert.equal(gameRoster.matchDiscord([m('A…')], [info('1', 'B')]).matched.length, 0);
    assert.equal(gameRoster.matchDiscord([m('…')], [info('1', 'Bất kỳ')]).matched.length, 0);
  });
  it('gameOnly = unmatched game members, discordOnly = unmatched humans (bots excluded)', () => {
    const r = gameRoster.matchDiscord(game, [info('1', 'Kelo'), info('2', 'Người lạ'), info('3', 'Bot', true)]);
    assert.deepEqual(r.gameOnly.map((x) => x.name), ['Nhất Kiếm Thử', 'Hắc Phong L…', 'Cabät', 'Chỉ Game']);
    assert.deepEqual(r.discordOnly.map((x) => x.id), ['2']);
  });
  it('two Discord members with the same name: ambiguous, nobody is matched automatically', () => {
    const r = gameRoster.matchDiscord([m('Kelo')], [info('1', 'Kelo'), info('2', 'kelo')]);
    assert.deepEqual(r.matched, []);
    assert.deepEqual(r.discordOnly.map((x) => x.id), ['1', '2']);
    assert.deepEqual(r.gameOnly.map((x) => x.name), ['Kelo']);
  });
  it('tiers are full passes: an exact name beats an accent-folded look-alike regardless of order', () => {
    const r = gameRoster.matchDiscord([m('An')], [info('1', 'Ân'), info('2', 'An')]);
    assert.deepEqual(r.matched.map((x) => [x.game.name, x.discordId, x.how]), [['An', '2', 'norm']]);
    assert.deepEqual(r.discordOnly.map((x) => x.id), ['1']);
    const folded = gameRoster.matchDiscord([m('An'), m('Ân')], [info('1', 'Ân'), info('2', 'an')]);
    assert.deepEqual(folded.matched.map((x) => [x.game.name, x.discordId]).sort(), [['An', '2'], ['Ân', '1']]);
  });
});

describe('panel and upload modal', () => {
  it('the panel has the adm:game button in row 2', () => {
    const v2 = require('./discordLimits').assertV2Message(buildPanel());
    assert.ok(v2.buttons.some((c) => c.custom_id === 'adm:game' && /Thành viên game/.test(c.label)));
  });
  it('the upload modal has one required FileUpload (1 file) inside a label', () => {
    const modal = buildGameUploadModal().toJSON();
    assert.ok(modal.title.length <= 45);
    assert.ok(modal.components[0].label.length <= 45 && modal.components[0].description.length <= 100);
    assert.equal(modal.custom_id, 'adm:gameupModal');
    const comp = modal.components[0].component;
    assert.equal(comp.type, 19);
    assert.equal(comp.custom_id, 'file');
    assert.equal(comp.min_values, 1);
    assert.equal(comp.max_values, 1);
    assert.notEqual(comp.required, false);
  });
});

describe('adm:game handlers', () => {
  const GUILD = '800000000000000001';
  const MANAGE = new PermissionsBitField(PermissionFlagsBits.ManageGuild);
  const NOBODY = new PermissionsBitField(PermissionFlagsBits.SendMessages);
  const person = (n, name, bot = false) => ({ id: sid(n), displayName: name, user: { username: `u${n}`, bot }, roles: { cache: new Collection() }, guild: { id: GUILD }, joinedAt: null });
  let saved;
  let latest;
  let mappings;
  let prev;
  let noticed;
  let offNoticed;

  const guild = { id: GUILD, name: 'Bang Thử', memberCount: 4, roles: { cache: new Collection() }, emojis: { cache: new Collection() }, members: { cache: new Collection(), fetch: async () => {} } };

  beforeEach(() => {
    clearMemberCache();
    clearClassStyles();
    config = { ...guildConfigService.defaultConfig(GUILD), classes: CLASSES };
    saved = [];
    mappings = new Map();
    panelRefreshed.length = 0;
    latest = { _id: 'r2', importedAt: vn(2026, 10, 8, 12), importedBy: 'script', source: 'thanh-vien-bang-2026-10-08.json', members: [m('Kelo', { className: 'Tố Vấn' }), m('Mới Vào', { className: 'Cửu Linh' }), m('Chỉ Game')] };
    prev = { _id: 'r1', importedAt: vn(2026, 10, 7, 12), members: [m('Kelo', { className: 'Tố Vấn', rank: 'Học Việc' }), m('Đã Rời'), m('Chỉ Game')] };
    guild.members.cache = new Collection([person(1, 'Kelo'), person(2, 'Người lạ'), person(3, 'Bot', true)].map((x) => [x.id, x]));
    mock.method(gameRoster, 'latest', async () => latest);
    mock.method(gameRoster, 'previous', async () => prev);
    mock.method(gameRoster, 'loadMappings', async () => mappings);
    noticed = [];
    offNoticed = [];
    mock.method(departNotice, 'noticeGuild', async (...a) => noticed.push(a));
    mock.method(offNotice, 'noticeGuild', async (...a) => offNoticed.push(a));
    mock.method(gameRoster, 'saveImport', async (doc) => {
      saved.push(doc);
      return { _id: 'r3', ...doc };
    });
    mock.method(console, 'error', () => {});
    mock.method(console, 'warn', () => {});
  });

  function interaction(extra = {}) {
    const log = [];
    const i = {
      guildId: GUILD,
      guild,
      user: { id: sid(900) },
      member: { roles: [], permissions: MANAGE },
      memberPermissions: MANAGE,
      deferReply: async () => log.push(['deferReply']),
      deferUpdate: async () => log.push(['deferUpdate']),
      editReply: async (o) => log.push(['editReply', o]),
      reply: async (o) => log.push(['reply', o]),
      showModal: async (md) => log.push(['showModal', md]),
      ...extra,
    };
    return { i, log };
  }
  const reply = (log) => log.filter((l) => l[0] === 'editReply').pop()[1];
  const text = (e) => JSON.stringify(e.toJSON());

  it('adm:game: embed with totals, classes, diff and Discord match + the two buttons', async () => {
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'game']);
    assert.deepEqual(log[0], ['deferReply']);
    const r = reply(log);
    const embed = assertEmbed(r.embeds[0]);
    const all = text(r.embeds[0]);
    assert.match(all, /\*\*3\*\* thành viên/);
    assert.match(all, /Cửu Linh/);
    assert.match(all, /➕ Mới vào \(1\): Mới Vào/);
    assert.match(all, /➖ Rời \(1\): Đã Rời/);
    assert.match(all, /🎖️ Đổi chức vụ \(1\): Kelo \(Học Việc → Bang Chúng\)/);
    assert.match(all, /Khớp tên Discord: \*\*1\/3\*\*/);
    assert.match(all, /Chỉ Game/);
    assert.match(all, /\(trong đó 0 ghép tay · 0 tự liên kết · 0 tên tự nhập\)/);
    assert.match(all, /Tên Discord khác tên game \(2\)/);
    assert.match(all, /Trên Discord nhưng không khớp ai trong game: \*\*1\*\*/);
    assert.match(all, /Ban quản lý 0 · Bang Chúng 3 · Học việc 0/);
    assert.ok(embed.fields.length >= 3);
    assert.equal(r.files, undefined, 'the summary is the embed alone; the full list is one click away');
    assert.deepEqual(r.components[0].toJSON().components.map((c) => c.custom_id), ['adm:gamepage', 'adm:gmap', 'adm:gren', 'adm:gameadd', 'adm:gameup']);
  });
  it('adm:game: linked people whose game name left the roster but who are still on Discord get a 🚪 line (no extra Discord call)', async () => {
    mappings = new Map([[sid(1), 'Kelo'], [sid(2), 'Đã Rời'], [sid(77), 'Người Đi'], [sid(3), 'Bot Cũ']]); // 77 is not in the server, 3 is a bot
    mappings.sources = new Map([[sid(2), 'self']]);
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'game']);
    const all = text(reply(log).embeds[0]);
    assert.match(all, /🚪 Đã rời game nhưng còn trong Discord: \*\*1\*\* — Đã Rời ⇄ <@100000000000000002>/);
    const line = all.split('\\n').find((l) => l.includes('🚪')); // (JSON text: a newline is the two characters \n) the other names show up in the 'old pairs' line as usual
    assert.doesNotMatch(line, /Người Đi|Bot Cũ/);
  });
  it('adm:game: no 🚪 line when nobody departed', async () => {
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'game']);
    assert.doesNotMatch(text(reply(log).embeds[0]), /🚪/);
  });
  it('adm:game: a 64-member list with long names stays within the embed limits', async () => {
    latest.members = Array.from({ length: 64 }, (_, k) => m(`Tên rất dài số ${k} `.repeat(3).slice(0, 40), { className: CLASSES[k % 7], rank: `Chức ${k % 16}` }));
    prev.members = Array.from({ length: 64 }, (_, k) => m(`Tên cũ rất dài số ${k}`.repeat(2).slice(0, 40), { className: CLASSES[k % 7] }));
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'game']);
    const r = reply(log);
    assertEmbed(r.embeds[0]);
  });
  it('adm:game without an import: hint + upload button', async () => {
    latest = null;
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'game']);
    const r = reply(log);
    assert.match(r.content, /Cập nhật danh sách/);
    assert.equal(r.embeds, undefined);
  });
  it('adm:gamepage: attaches the editable HTML page with the Discord column filled in', async () => {
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'gamepage']);
    const r = reply(log);
    assert.equal(r.files[0].name, 'thanh-vien-game-08-10.html');
    const html = r.files[0].attachment.toString('utf8');
    assert.ok(!html.includes('href="style.css"') && !html.includes('src="app.js"'), 'one self-contained file');
    const found = /<script>window\.DANH_SACH_DATA = ([\s\S]*?);<\/script>/.exec(html);
    const data = JSON.parse(found[1].replace(/\\u003c/g, '<'));
    assert.deepEqual(data.members.map((x) => [x.name, x.inDiscord, x.discord]), [['Kelo', true, 'Kelo'], ['Mới Vào', false, ''], ['Chỉ Game', false, '']]);
    assert.equal(data.guild.id, GUILD);
    assert.equal(data.fileBase, 'thanh-vien-bang-2026-10-08', 'the .json the page writes carries the import day');
    assert.match(r.content, /Bảng thành viên/);
  });
  it('adm:gamepage: a template error is reported, not thrown at the manager', async () => {
    mock.method(rosterPage, 'buildRosterHtml', () => {
      throw new Error('page template: broken');
    });
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'gamepage']);
    assert.match(reply(log).content, /Không tạo được file/);
  });
  it('adm:gamepage without an import: the hint and the buttons', async () => {
    latest = null;
    const { i, log } = interaction();
    await adminHandler.handle(i, ['adm', 'gamepage']);
    assert.match(reply(log).content, /Cập nhật danh sách/);
  });
  it('adm:gameup opens the modal without deferring; denied for non-admins', async () => {
    const ok = interaction();
    await adminHandler.handle(ok.i, ['adm', 'gameup']);
    assert.deepEqual(ok.log.map((l) => l[0]), ['showModal']);
    const denied = interaction({ member: { roles: [], permissions: NOBODY }, memberPermissions: NOBODY });
    await adminHandler.handle(denied.i, ['adm', 'gameup']);
    assert.equal(denied.log[0][0], 'reply');
    assert.match(denied.log[0][1].content, /không có quyền/);
  });
  it('adm:game / adm:gamepage are admin-only', async () => {
    for (const action of ['game', 'gamepage', 'gameupModal']) {
      const { i, log } = interaction({ member: { roles: [], permissions: NOBODY }, memberPermissions: NOBODY });
      await adminHandler.handle(i, ['adm', action]);
      assert.match(reply(log), /không có quyền/);
    }
    assert.equal(saved.length, 0);
  });

  describe('➕ adm:gameadd / adm:gameaddModal', () => {
    it('opens a form with the name, the guild classes and the rank (Học Việc preselected); admin-only', async () => {
      const { i, log } = interaction();
      await adminHandler.handle(i, ['adm', 'gameadd']);
      const modal = log.find((l) => l[0] === 'showModal')[1].toJSON();
      assert.equal(modal.custom_id, 'adm:gameaddModal');
      const [name, cls, rank] = modal.components.map((c) => c.component);
      assert.equal(name.custom_id, 'name');
      assert.equal(cls.options.length, CLASSES.length);
      assert.deepEqual(rank.options.filter((o) => o.default).map((o) => o.value), ['Học Việc']);
      const denied = interaction({ member: { roles: [], permissions: NOBODY }, memberPermissions: NOBODY });
      await adminHandler.handle(denied.i, ['adm', 'gameadd']);
      assert.equal(denied.log[0][0], 'reply');
    });
    it('adds the character (class from the form index), refreshes the dashboard, re-draws the summary; no notice and no new import', async () => {
      const added = [];
      mock.method(gameRoster, 'addManualMember', async (g, data) => (added.push([g, data]), { member: { name: data.name, className: data.className, rank: data.rank } }));
      const fields = { getTextInputValue: () => 'Người Mới', getStringSelectValues: (id) => (id === 'cls' ? ['1'] : ['Bang Chúng']) };
      const { i, log } = interaction({ fields });
      await adminHandler.handle(i, ['adm', 'gameaddModal']);
      assert.deepEqual(added, [[GUILD, { name: 'Người Mới', className: CLASSES[1], rank: 'Bang Chúng' }]]);
      assert.match(reply(log).content, /Đã thêm \*\*Người Mới\*\*/);
      assert.deepEqual(panelRefreshed.map((a) => a[1]), [GUILD]);
      assert.equal(saved.length, 0);
      assert.equal(noticed.length + offNoticed.length, 0);
    });
    it('a refused name is reported and nothing is refreshed', async () => {
      mock.method(gameRoster, 'addManualMember', async () => ({ error: 'Tên **Kelo** đã có trong danh sách game.' }));
      const fields = { getTextInputValue: () => 'kelo', getStringSelectValues: (id) => (id === 'cls' ? ['0'] : ['Học Việc']) };
      const { i, log } = interaction({ fields });
      await adminHandler.handle(i, ['adm', 'gameaddModal']);
      assert.match(String(reply(log).content || reply(log)), /❌ Tên \*\*Kelo\*\* đã có/);
      assert.equal(panelRefreshed.length, 0);
    });
  });

  describe('🆔 adm:gameuid / adm:gameuidModal', () => {
    it('a second row of buttons carries 🆔 ID game; the first row is unchanged', async () => {
      const { i, log } = interaction();
      await adminHandler.handle(i, ['adm', 'game']);
      const rows = reply(log).components.map((r) => r.toJSON().components.map((c) => c.custom_id));
      assert.deepEqual(rows, [['adm:gamepage', 'adm:gmap', 'adm:gren', 'adm:gameadd', 'adm:gameup'], ['adm:gameuid']]);
    });
    it('opens a form: name (required) + ID (optional, 20 max); admin-only', async () => {
      const { i, log } = interaction();
      await adminHandler.handle(i, ['adm', 'gameuid']);
      const modal = log.find((l) => l[0] === 'showModal')[1].toJSON();
      assert.equal(modal.custom_id, 'adm:gameuidModal');
      const [name, uid] = modal.components.map((c) => c.component);
      assert.deepEqual([name.custom_id, name.required !== false, uid.custom_id, uid.required, uid.max_length], ['name', true, 'uid', false, 20]);
      const denied = interaction({ member: { roles: [], permissions: NOBODY }, memberPermissions: NOBODY });
      await adminHandler.handle(denied.i, ['adm', 'gameuid']);
      assert.equal(denied.log[0][0], 'reply');
    });
    it('sets the ID, re-draws the summary and refreshes the sheet; an empty ID removes it', async () => {
      const calls = [];
      mock.method(gameRoster, 'setGameUid', async (g, name, uid) => (calls.push([g, name, uid]), { name: 'Kelo', uid: uid || null }));
      let fields = { name: ' kelo ', uid: '12345678' };
      const get = { getTextInputValue: (k) => fields[k] };
      const set = interaction({ fields: get });
      await adminHandler.handle(set.i, ['adm', 'gameuidModal']);
      assert.match(reply(set.log).content, /Đã lưu ID game \*\*12345678\*\* cho \*\*Kelo\*\*/);
      fields = { name: 'Kelo', uid: '' };
      const clear = interaction({ fields: get });
      await adminHandler.handle(clear.i, ['adm', 'gameuidModal']);
      assert.match(reply(clear.log).content, /Đã xoá ID game của \*\*Kelo\*\*/);
      assert.deepEqual(calls, [[GUILD, ' kelo ', '12345678'], [GUILD, 'Kelo', '']]);
    });
    it('a refusal (unknown name, bad format, taken) is shown as ❌ and nothing else happens', async () => {
      mock.method(gameRoster, 'setGameUid', async () => ({ error: 'ID này thuộc nhân vật **X** (đã rời bang) — có thể là cùng người đổi tên: dùng ✏️ Đổi tên.' }));
      const { i, log } = interaction({ fields: { getTextInputValue: () => 'x' } });
      await adminHandler.handle(i, ['adm', 'gameuidModal']);
      assert.match(String(reply(log)), /❌ ID này thuộc nhân vật \*\*X\*\* \(đã rời bang\)/);
    });
    it('the modal submit is admin-gated too', async () => {
      const called = [];
      mock.method(gameRoster, 'setGameUid', async () => (called.push(1), { name: 'Kelo', uid: '12345' }));
      const denied = interaction({ member: { roles: [], permissions: NOBODY }, memberPermissions: NOBODY, fields: { getTextInputValue: () => 'x' } });
      await adminHandler.handle(denied.i, ['adm', 'gameuidModal']);
      assert.equal(called.length, 0);
    });
  });

  describe('adm:gameupModal', () => {
    const URL_OK = 'https://cdn.discordapp.com/attachments/1/2/thanh-vien-bang-2026-10-09.json';
    const attachment = (extra = {}, size) => ({ name: 'thanh-vien-bang-2026-10-09.json', url: URL_OK, size, ...extra });
    const listFile = (members) => Buffer.from(JSON.stringify({ type: 'longlinh-danh-sach', v: 1, members }), 'utf8');
    const submit = (att) => interaction({ fields: { getUploadedFiles: () => new Collection([['1', att]]) } });
    let fetched;
    let fetchInit;
    const serve = (buf, status = 200) => {
      fetched = [];
      mock.method(globalThis, 'fetch', async (url, init) => {
        fetched.push(String(url));
        fetchInit = init;
        return new Response(status === 200 ? buf : null, { status });
      });
    };

    it('downloads, parses, saves with the uploader and source, and replies with the new summary', async () => {
      const buf = listFile([
        { name: 'Kelo', rank: 'Bang Chúng', className: 'tố vấn', daysInGuild: 3, status: 'Online' },
        { name: 'B', rank: 'Học Việc', className: 'Cửu Linh', daysInGuild: 1, status: 'Online' },
      ]);
      serve(buf);
      const { i, log } = submit(attachment({}, buf.length));
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.deepEqual(fetched, [URL_OK]);
      assert.equal(saved.length, 1);
      assert.equal(saved[0].guildId, GUILD);
      assert.equal(saved[0].importedBy, sid(900));
      assert.equal(saved[0].source, 'thanh-vien-bang-2026-10-09.json');
      assert.equal(saved[0].members[0].className, 'Tố Vấn');
      assert.deepEqual(panelRefreshed.map((a) => a[1]), [GUILD], 'the dashboard (roster size + date) is scheduled to refresh after the import');
      assert.equal(noticed.length, 1, 'the "left the game" notice is tried right after the import');
      assert.equal(noticed[0][1], GUILD);
      assert.equal(offNoticed.length, 1, 'the "off too long" notice is tried right after the import too');
      assert.equal(offNoticed[0][1], GUILD);
      const r = reply(log);
      assert.match(r.content, /Đã cập nhật danh sách: \*\*2\*\*/);
      assert.ok(r.embeds.length === 1);
    });
    it('rejects a non-.json name (the old .xlsx included), an oversized file and a foreign host before fetching', async () => {
      serve(Buffer.alloc(1));
      for (const [att, re] of [
        [attachment({ name: 'a.csv' }, 10), /\.json/],
        [attachment({ name: 'thanh-vien.xlsx' }, 10), /\.json/],
        [attachment({}, gameRosterHandler.MAX_FILE_BYTES + 1), /2 MB/],
        [attachment({ url: 'https://evil.example/a.json' }, 10), /từ Discord/],
        [attachment({ url: 'http://cdn.discordapp.com/a.json' }, 10), /từ Discord/],
        [attachment({ url: 'https://cdn.discordapp.com.evil.example/a.json' }, 10), /từ Discord/],
      ]) {
        const { i, log } = submit(att);
        await adminHandler.handle(i, ['adm', 'gameupModal']);
        assert.match(reply(log), re);
      }
      assert.deepEqual(fetched, []);
      assert.equal(saved.length, 0);
    });
    it('L6: redirects are refused, a big Content-Length or a body past 2 MB (small declared size) is cut off', async () => {
      const buf = listFile([{ name: 'Kelo', rank: 'Bang Chúng', className: 'tố vấn', daysInGuild: 3, status: 'Online' }]);
      serve(buf);
      let { i } = submit(attachment({}, buf.length));
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.equal(fetchInit.redirect, 'error');

      let pulled = 0;
      mock.method(globalThis, 'fetch', async () => {
        const stream = new ReadableStream({
          pull(controller) {
            pulled += 1;
            controller.enqueue(new Uint8Array(512 * 1024));
            if (pulled > 50) controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      });
      let log;
      ({ i, log } = submit(attachment({}, 10))); // declared small, really endless
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.match(reply(log), /2 MB/);
      assert.ok(pulled < 10, `stopped reading early (${pulled} chunks)`);

      mock.method(globalThis, 'fetch', async () => new Response(Buffer.alloc(8), { status: 200, headers: { 'content-length': String(gameRosterHandler.MAX_FILE_BYTES + 1) } }));
      ({ i, log } = submit(attachment({}, 10)));
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.match(reply(log), /2 MB/);
      mock.method(globalThis, 'fetch', async () => {
        throw new TypeError('redirect');
      });
      ({ i, log } = submit(attachment({}, 10)));
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.match(reply(log), /Không tải được/);
      assert.equal(saved.length, 1, 'only the first, valid upload was saved');
    });
    it('a file of another server, or one built from an older list than the latest import, is refused and nothing is saved', async () => {
      const rows = [{ name: 'Kelo', rank: 'Bang Chúng', className: 'tố vấn', daysInGuild: 3, status: 'Online' }];
      const fileOf = (extra) => Buffer.from(JSON.stringify({ type: 'longlinh-danh-sach', v: 1, members: rows, ...extra }), 'utf8');
      const tryUpload = async (buf) => {
        serve(buf);
        const { i, log } = submit(attachment({}, buf.length));
        await adminHandler.handle(i, ['adm', 'gameupModal']);
        return String(reply(log).content || reply(log));
      };
      assert.match(await tryUpload(fileOf({ guildId: '999999999999999999' })), /❌ File này là danh sách của một server khác/);
      const older = new Date(latest.importedAt.getTime() - 60000).toISOString();
      assert.match(await tryUpload(fileOf({ guildId: GUILD, takenAt: older })), /❌ File này dựng từ danh sách lúc .*bản mới hơn/);
      assert.equal(saved.length, 0);
      assert.equal(noticed.length, 0, 'no "left the game" notice for a refused file');

      await tryUpload(fileOf({ guildId: GUILD, takenAt: latest.importedAt.toISOString() })); // the page of the latest import itself
      await tryUpload(fileOf({ takenAt: new Date(latest.importedAt.getTime() + 60000).toISOString() })); // a newer video build (no guildId)
      await tryUpload(fileOf({})); // no takenAt, no guildId: nothing to compare
      assert.equal(saved.length, 3);

      mock.method(gameRoster, 'latest', async () => {
        throw new Error('db down');
      });
      assert.match(await tryUpload(fileOf({ guildId: GUILD, takenAt: older })), /❌ Không đọc được danh sách hiện có/);
      assert.equal(saved.length, 3, 'the freshness check fails closed: nothing saved when the current list cannot be read');
    });
    it('L6: only cdn.discordapp.com / media.discordapp.net are accepted', async () => {
      serve(Buffer.alloc(1));
      for (const host of ['discord.com', 'cdn.discordapp.com.evil.example', 'images-ext-1.discordapp.net']) {
        const { i, log } = submit(attachment({ url: `https://${host}/a.json` }, 10));
        await adminHandler.handle(i, ['adm', 'gameupModal']);
        assert.match(reply(log), /từ Discord/);
      }
      assert.deepEqual(fetched, []);
    });
    it('a download failure or a file that is not a roster is reported and nothing is saved', async () => {
      serve(Buffer.alloc(1), 404);
      let { i, log } = submit(attachment({}, 10));
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.match(reply(log), /HTTP 404/);

      const bad = Buffer.from(JSON.stringify({ type: 'longlinh-thay-doi', v: 1, members: [] }), 'utf8');
      serve(bad);
      ({ i, log } = submit(attachment({}, bad.length)));
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.match(reply(log), /không phải danh sách thành viên/);

      serve(Buffer.from('{ not json', 'utf8'));
      ({ i, log } = submit(attachment({}, 10)));
      await adminHandler.handle(i, ['adm', 'gameupModal']);
      assert.match(reply(log), /Không đọc được file/);
      assert.equal(saved.length, 0);
    });
  });
});
