// "📋 Dữ liệu đăng ký": the offline lineup board as one HTML file (services/regExport.js) and the dashboard button's handler.
const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { setupDb, resetDb } = require('./pgdb');
const warService = require('../src/services/warService');
const reg = require('../src/services/registrationService');
const { buildExportData, buildHtml, fileNameOf, loadTemplate, NO_GAME_NAME } = require('../src/services/regExport');
const { onExport, replyText, TEXTS } = require('../src/bot/interactions/regExport');
const { seedWar, G } = require('./lineupFixture');
const { sid } = require('./helpers');

const LAYOUT = { groupCount: 2, partiesPerGroup: 5, partySize: 6 };
const WAR = { _id: 'w1', title: 'Bang chiến T7 20:00 (21/11)', startAt: new Date('2026-11-21T13:00:00Z') };
const CLASSES = [
  { name: 'Thiết Y', tag: 'TY', color: '#f6bb51', icon: 'data:image/png;base64,AAAA' },
  { name: 'Tố Vấn', tag: 'TV', color: '#f19dce', icon: null },
  { name: 'Huyết Hà', tag: 'HH', color: '#f66251', icon: null },
];
const joiner = (over) => ({ id: '1', name: 'Bánh Ngọt', discordName: 'banh', linked: true, className: '💉 Tố Vấn', gameClass: null, rolePref: 'cong', ...over });

// The window.XEP_DOI_DATA a generated file sets, read by running its inline data script.
function dataOf(html) {
  const m = /<script>window\.XEP_DOI_DATA = ([\s\S]*?);<\/script>/.exec(html);
  assert.ok(m, 'data script present');
  const sandbox = { window: {} };
  vm.runInNewContext(`window.XEP_DOI_DATA = ${m[1]};`, sandbox);
  return JSON.parse(JSON.stringify(sandbox.window.XEP_DOI_DATA)); // out of the vm realm (other prototypes)
}

describe('regExport data', () => {
  it('maps joiners: plain class, role label ("any" = empty), note for people without a game name, sign-up order', () => {
    const data = buildExportData({
      war: WAR,
      joiners: [joiner(), joiner({ id: '2', name: 'discord_only', linked: false, className: 'Thiết Y', rolePref: 'any' }), joiner({ id: '3', name: 'Cũ', className: null, gameClass: 'Huyết Hà', rolePref: 'mid' })],
      classes: CLASSES,
      layout: LAYOUT,
      needs: ['Tố Vấn', 'Thiết Y'],
    });
    assert.deepEqual(data.war, { id: 'w1', title: WAR.title, when: 'Thứ 7 21/11 · 20:00' });
    assert.deepEqual(data.layout, { groups: 2, parties: 5, size: 6, needs: ['Tố Vấn', 'Thiết Y'] });
    assert.deepEqual(data.members, [
      { id: '1', name: 'Bánh Ngọt', cls: 'Tố Vấn', role: 'Công' },
      { id: '2', name: 'discord_only', cls: 'Thiết Y', role: '', note: NO_GAME_NAME },
      { id: '3', name: 'Cũ', cls: 'Huyết Hà', role: 'Công' }, // legacy "mid" reads as Công; no class at registration -> the game class
    ]);
    assert.deepEqual(Object.keys(data.classes), ['Thiết Y', 'Tố Vấn', 'Huyết Hà']);
    assert.equal(data.classes['Thiết Y'].icon, 'data:image/png;base64,AAAA');
  });

  it('keeps only played classes and gives an unknown class a grey entry', () => {
    const data = buildExportData({ war: WAR, joiners: [joiner({ className: 'Long Ngâm' })], classes: CLASSES, layout: LAYOUT });
    assert.deepEqual(data.classes, { 'Long Ngâm': { tag: 'LO', color: '#999999', icon: null } });
  });

  it('file name is the war day in Vietnam time', () => {
    assert.equal(fileNameOf(WAR), 'xep-doi-21-11.html');
    assert.equal(fileNameOf({ startAt: new Date('2026-12-31T18:00:00Z') }), 'xep-doi-01-01.html');
  });
});

describe('regExport html', () => {
  it('inlines the stylesheet, data and script of the board: no external file left', () => {
    const data = buildExportData({ war: WAR, joiners: [joiner()], classes: CLASSES, layout: LAYOUT });
    const html = buildHtml(data);
    assert.ok(!/href="style\.css"|src="data\.js"|src="app\.js"/.test(html));
    assert.ok(html.includes(loadTemplate().css.slice(0, 80)));
    assert.ok(html.includes('window.XEP_DOI_DATA'));
    assert.deepEqual(dataOf(html), data);
  });

  it('a name cannot close the script tag', () => {
    const data = buildExportData({ war: WAR, joiners: [joiner({ name: '</script><script>alert(1)</script>' })], classes: CLASSES, layout: LAYOUT });
    const html = buildHtml(data);
    assert.equal((html.match(/<\/script>/g) || []).length, 2, 'only the data and app scripts close');
    assert.equal(dataOf(html).members[0].name, '</script><script>alert(1)</script>');
  });

  it('refuses a template without the expected references', () => {
    assert.throws(() => buildHtml({}, { html: '<html></html>', css: '', js: '' }), /template/);
  });
});

describe('regExport reply text', () => {
  it('locked: count, how-to, time; open: the warning line', () => {
    const now = new Date('2026-11-21T06:05:00Z');
    const locked = replyText({ event: { title: WAR.title, status: 'locked' }, joiners: 38, classCount: 8, now });
    assert.equal(
      locked,
      `📋 **Dữ liệu đăng ký · ${WAR.title}**\n38 người Tham gia (không gồm người vắng) · 8 phái\n${TEXTS.howTo}\n-# Danh sách lấy lúc <t:${Math.floor(now / 1000)}:t>. Ai đổi Tham gia / Vắng sau đó thì bấm lại nút để lấy bản mới.`
    );
    assert.ok(!locked.includes(TEXTS.notLocked));
    const open = replyText({ event: { title: WAR.title, status: 'open' }, joiners: 31, classCount: 8, now });
    assert.equal(open.split('\n')[1], TEXTS.notLocked);
  });
});

describe('adm:regexp handler', () => {
  before(setupDb);
  beforeEach(resetDb);

  const interactionFor = (guildId = G) => {
    const replies = [];
    return { replies, guildId, guild: null, user: { id: sid(99) }, editReply: async (p) => replies.push(p) };
  };
  const CONFIG = { classes: ['🛡️ Thiết Y', '💉 Tố Vấn'] };

  it('no war: says so', async () => {
    const ix = interactionFor('800000000000000077');
    await onExport(ix, CONFIG);
    assert.deepEqual(ix.replies, [TEXTS.noEvent]);
  });

  it('nobody joined: says so, no file', async () => {
    await seedWar({ classes: [] });
    const ix = interactionFor();
    await onExport(ix, CONFIG);
    assert.deepEqual(ix.replies, [TEXTS.nobody]);
  });

  it('sends one HTML file with the joiners (absent people left out), the open-war warning, no emoji fetch without a guild', async () => {
    const { warId } = await seedWar({ classes: ['🛡️ Thiết Y', '💉 Tố Vấn'] });
    await reg.upsertRegistration({ eventId: warId, guildId: G, discordId: sid(50), displayName: 'Vắng', status: 'absent', className: '💉 Tố Vấn' });
    const ix = interactionFor();
    let fetched = 0;
    await onExport(ix, CONFIG, { fetchFn: async () => fetched++ });
    assert.equal(fetched, 0);
    assert.equal(ix.replies.length, 1);
    const { content, files } = ix.replies[0];
    assert.match(content, /📋 \*\*Dữ liệu đăng ký · Bang chiến T7\*\*/);
    assert.match(content, /⚠️ Chưa chốt báo danh/);
    assert.match(content, /2 người Tham gia \(không gồm người vắng\) · 2 phái/);
    assert.equal(files.length, 1);
    const war = await warService.getEvent(warId);
    assert.equal(files[0].name, fileNameOf(war));
    const data = dataOf(files[0].attachment.toString('utf8'));
    assert.deepEqual(data.members.map((m) => [m.name, m.cls, m.note]), [['Người 1', 'Thiết Y', NO_GAME_NAME], ['Người 2', 'Tố Vấn', NO_GAME_NAME]]);
    assert.deepEqual(Object.keys(data.classes), ['Thiết Y', 'Tố Vấn']);
  });
});
