// "📥 Bảng thành viên": the roster page's data, its HTML, its template contract and the .json round-trip back into the bot.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { buildRosterData, buildRosterHtml, exportFileOf, fileNameOf, PAGE, VAR } = require('../src/services/rosterPage');
const { templateOf } = require('../src/services/htmlPage');
const gameRoster = require('../src/services/gameRosterService');
const defaults = require('../config/defaults');

const AT = new Date('2026-11-18T12:52:00Z'); // 19:52 Vietnam time
const CLASSES = [
  { name: 'Tố Vấn', tag: 'TV', color: '#4ea1ff', icon: 'data:image/png;base64,AAA' },
  { name: 'Thiết Y', tag: 'TY', color: '#e0623c', icon: null },
];
const m = (name, over = {}) => ({ name, rank: 'Bang Chúng', className: 'Thiết Y', daysInGuild: 10, status: 'Online', ...over });
const dataOf = (html) => {
  const found = new RegExp(`<script>window\\.${VAR} = ([\\s\\S]*?);</script>`).exec(html);
  assert.ok(found, 'data script present');
  const sandbox = { window: {} };
  vm.runInNewContext(`window.${VAR} = ${found[1]};`, sandbox);
  return JSON.parse(JSON.stringify(sandbox.window[VAR])); // out of the vm realm (other prototypes)
};

describe('rosterPage data', () => {
  it('turns the two counts into dates: the join day is day 1, the hour is kept only when the game gave one', () => {
    const data = buildRosterData(
      [m('A', { daysInGuild: 23, status: '7 giờ trước' }), m('B', { daysInGuild: 1, status: '1 ngày trước' }), m('C', { status: 'Offline' })],
      { classes: CLASSES, importedAt: AT },
    );
    assert.deepEqual(data.members.map((x) => x.since), ['2026-10-27', '2026-11-18', '2026-11-09']);
    assert.equal(data.members[0].seen, '2026-11-18T12:52'); // minute precision
    assert.equal(data.members[1].seen, '2026-11-17'); // day only
    assert.equal(data.members[2].seen, ''); // "Offline" is not a text we can read
  });

  it('without an import time the date columns stay empty', () => {
    const data = buildRosterData([m('A')], { classes: CLASSES });
    assert.deepEqual([data.members[0].since, data.members[0].seen, data.takenAt], ['', '', null]);
    assert.equal(data.fileBase, 'thanh-vien-bang-moi');
  });

  it('the file name the page downloads carries the import day, so the bot can read it back', () => {
    assert.equal(buildRosterData([m('A')], { importedAt: AT }).fileBase, 'thanh-vien-bang-2026-11-18');
    assert.equal(fileNameOf(AT), 'thanh-vien-game-18-11.html');
    assert.equal(fileNameOf(null), 'thanh-vien-game.html');
  });

  it('class colours come from the guild; a class it no longer lists is grey but still listed', () => {
    const data = buildRosterData([m('A', { className: 'Tố Vấn' }), m('B', { className: 'Phái Cũ' })], { classes: CLASSES, importedAt: AT });
    assert.equal(data.classes['Tố Vấn'].color, '#4ea1ff');
    assert.deepEqual(data.classes['Phái Cũ'], { tag: 'PH', color: '#9a9a9a', icon: null });
    assert.deepEqual(Object.keys(data.classes), ['Tố Vấn', 'Thiết Y', 'Phái Cũ']); // the guild's order first
  });

  it('the Discord pairing and the in-game ID ride along as text (leading zeros kept)', () => {
    const data = buildRosterData(
      [m('A', { inDiscord: true, discordName: 'banh', gameUid: '01234567890123456789' }), m('B', { inDiscord: false, discordName: 'x' })],
      { classes: CLASSES, importedAt: AT },
    );
    assert.deepEqual([data.members[0].inDiscord, data.members[0].discord, data.members[0].uid], [true, 'banh', '01234567890123456789']);
    assert.deepEqual([data.members[1].inDiscord, data.members[1].discord, data.members[1].uid], [false, '', '']);
  });

  it('a formula-looking name stays a plain string', () => {
    assert.equal(buildRosterData([m('=SUM(1)')], { importedAt: AT }).members[0].name, '=SUM(1)');
  });
});

describe('rosterPage html', () => {
  it('one file: the stylesheet, the data and the script inlined, no external reference left', () => {
    const html = buildRosterHtml(buildRosterData([m('A')], { classes: CLASSES, importedAt: AT, guildName: 'Thiên Các' }));
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(!html.includes('href="style.css"') && !html.includes('src="app.js"') && !html.includes('src="data.js"'));
    assert.ok(html.includes(templateOf(PAGE).css.slice(0, 80)));
    assert.equal(dataOf(html).members.length, 1);
  });

  it('a name cannot close the script tag', () => {
    const html = buildRosterHtml(buildRosterData([m('</script><script>alert(1)</script>')], { importedAt: AT }));
    assert.equal((html.match(/<\/script>/g) || []).length, 2, 'only the data and app scripts close');
    assert.equal(dataOf(html).members[0].name, '</script><script>alert(1)</script>');
  });

  it('refuses a template without the expected references', () => {
    assert.throws(() => buildRosterHtml({}, { html: '<html></html>', css: '', js: '' }), /template/);
  });

  it('the page template: every element the script looks up exists, the script compiles, every menu action is in the page', () => {
    const { html, js } = templateOf(PAGE);
    const ids = new Set([...js.matchAll(/\$\('([\w-]+)'\)/g)].map((x) => x[1]));
    assert.ok(ids.size > 12, 'the script looks elements up by id');
    for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), `index.html has #${id}`);
    assert.doesNotThrow(() => new vm.Script(js));
    for (const act of ['add', 'open', 'copy', 'reset']) assert.match(html, new RegExp(`data-act="${act}"`));
  });

  it('the page reads the file kind from the injected data instead of hardcoding it twice', () => {
    const { js } = templateOf(PAGE);
    assert.ok(js.includes("'longlinh-danh-sach'"), 'the export writes the kind the bot expects');
    assert.equal(gameRoster.FILE_TYPE, 'longlinh-danh-sach');
  });

  it('the page folder is listed in the packaged assets, so the exe can read it', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    for (const dir of fs.readdirSync(path.join(__dirname, '..', 'assets'))) {
      assert.ok(pkg.pkg.assets.includes(`assets/${dir}/*`), `pkg.assets lists assets/${dir}/*`);
    }
  });
});

describe('rosterPage round trip', () => {
  it('the .json the page writes is read back by the bot with the five fields unchanged', () => {
    const list = [
      m('A', { daysInGuild: 23, status: '7 giờ trước', rank: 'Bang Chủ', className: 'Tố Vấn' }),
      m('B', { daysInGuild: 1, status: '1 ngày trước' }),
      m('C', { daysInGuild: 0, status: 'Offline', rank: '' }),
    ];
    const data = buildRosterData(list, { classes: CLASSES, importedAt: AT, guildId: '1563996837457952853', guildName: 'Thiên Các' });
    const file = exportFileOf(data);
    assert.equal(file.guildId, '1563996837457952853');
    const back = gameRoster.parseRosterJson(JSON.stringify(file), defaults.classes);
    assert.equal(back.guildId, '1563996837457952853');
    assert.equal(back.takenAt, AT.toISOString());
    assert.deepEqual(
      back.members.map((x) => [x.name, x.rank, x.className, x.daysInGuild, x.status, x.offDays]),
      [['A', 'Bang Chủ', 'Tố Vấn', 23, '7 giờ trước', 0], ['B', 'Bang Chúng', 'Thiết Y', 1, '1 ngày trước', 1], ['C', '', 'Thiết Y', 0, 'Offline', null]],
    );
  });

  it('the exported file carries no Discord column: those are never imported back', () => {
    const data = buildRosterData([m('A', { inDiscord: true, discordName: 'banh', gameUid: '123' })], { classes: CLASSES, importedAt: AT });
    const file = exportFileOf(data);
    assert.deepEqual(Object.keys(file.members[0]), ['name', 'rank', 'className', 'daysInGuild', 'status']);
    assert.ok(!JSON.stringify(file).includes('banh'));
  });

  it('no guild id (a list built from a video) still imports', () => {
    const file = exportFileOf(buildRosterData([m('A')], { importedAt: AT }));
    assert.equal(file.guildId, undefined);
    assert.equal(gameRoster.parseRosterJson(JSON.stringify(file), defaults.classes).members.length, 1);
  });
});
