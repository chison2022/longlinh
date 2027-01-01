// "Chưa báo danh" in 📊 Báo cáo is the 👥 Chưa đăng ký list, and other small display rules: optional channel selects can be
// emptied, class icons in the join form and the name-pairing menu.
const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const memberStore = require('../src/services/members');
const { missingOf } = require('../src/bot/interactions/report');
const { buildReportHtml } = require('../src/services/reportHtml');
const { groupUnregistered } = require('../src/services/rosterService');
const guildConfigService = require('../src/services/guildConfigService');
const { buildSetupView } = require('../src/bot/ui/panel');
const { joinModal } = require('../src/bot/ui/gate');
const { buildMapView } = require('../src/bot/ui/gameMap');

afterEach(() => mock.restoreAll());

describe('📊 Báo cáo: who has not answered', () => {
  const config = { ...guildConfigService.defaultConfig('g'), memberRoleId: 'r' };
  const infos = [
    { id: '1', name: 'Một', roleIds: ['r'], bot: false },
    { id: '2', name: 'Hai', roleIds: ['r'], bot: false },
  ];
  const game = { name: 'TênGame', className: 'Thiết Y' };
  const data = { week: { war: {}, regs: [{ discordId: '2', status: 'join' }] }, match: { matched: [{ discordId: '1', game }], gameOnly: [{ name: 'Không Discord' }] } };

  it('lists the same people as 👥 Chưa đăng ký, never a game name without Discord', async () => {
    mock.method(memberStore, 'listMembers', async () => []);
    const missing = await missingOf({ guildId: 'g', config, infos, data });
    assert.equal(missing.length, groupUnregistered(infos, ['2'], config).total);
    assert.ok(!missing.some((m) => m.name === 'Không Discord'));
  });

  it('works before any game list is imported; cannot be counted without a member role', async () => {
    mock.method(memberStore, 'listMembers', async () => []);
    const missing = await missingOf({ guildId: 'g', config, infos, data: { ...data, match: null } });
    assert.deepEqual(missing.map((m) => m.name), ['Một']);
    assert.equal(await missingOf({ guildId: 'g', config: { ...config, memberRoleId: null }, infos, data }), null);
  });

  it('is empty without a war, and the page counts that list', async () => {
    assert.deepEqual(await missingOf({ guildId: 'g', config, infos, data: { ...data, week: null } }), []);
    const html = buildReportHtml({ guildName: 'g', when: '', today: '', tabs: [], missing: [{ name: 'Một', cls: '' }] });
    assert.ok(html.includes('"missing":[{"name":"Một","cls":""}]'));
    assert.ok(html.includes('none: D.missing'));
  });
});

describe('optional channel selects', () => {
  const config = { ...guildConfigService.defaultConfig('g'), gnChannelId: '5' };
  const selects = (view) =>
    JSON.parse(JSON.stringify(buildSetupView(config, null, { view }).components))
      .flatMap((c) => (c.components || []))
      .flatMap((c) => (c.components ? c.components : [c]))
      .filter((c) => c.type === 8);

  it('can be emptied with the X (min 0), so the bot hears about it', () => {
    for (const view of ['gn', 'mb', 'ev', 'gate', 'voice']) {
      const found = selects(view);
      assert.ok(found.length, view);
      for (const s of found) assert.equal(s.min_values, 0, s.custom_id);
    }
  });
});

describe('class icons', () => {
  const styles = new Map([['Thiết Y', { emoji: { id: '9', name: 'thiety', animated: false }, emojiText: '<:thiety:9>', plain: 'Thiết Y' }]]);

  it('the join form shows them in the class select, and can drop them', () => {
    const options = (extra) => joinModal({ classes: ['Thiết Y'], styles, ...extra }).toJSON().components[2].component.options;
    assert.equal(options()[0].emoji.id, '9');
    assert.equal(options({ noEmoji: true })[0].emoji, undefined);
  });

  it('the game-name menu of 🔗 Ghép tên shows them', () => {
    const roster = [{ name: 'A', className: 'Thiết Y' }];
    const view = buildMapView({ roster, match: { matched: [], gameOnly: roster, discordOnly: [], stale: [], uncached: [], unlisted: [] }, styles });
    const select = view.components.map((r) => r.toJSON().components[0]).find((c) => c.custom_id.startsWith('adm:gmapg:'));
    assert.equal(select.options[0].emoji.id, '9');
  });
});

// A DOM just big enough to run the member page's script.
function fakePage(data) {
  const node = () => {
    const n = {
      nodeType: 1,
      children: [],
      listeners: {},
      attrs: {},
      className: '',
      value: '',
      style: { cssText: '', set: {}, setProperty(k, v) { this.set[k] = v; } },
      classList: { toggle() {}, add() {}, remove() {} },
      setAttribute(k, v) { this.attrs[k] = v; if (k === 'value') this.value = v; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      append(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); } },
      set textContent(v) { this.children = []; this.text = v; },
      get textContent() { return this.text || ''; },
    };
    return n;
  };
  const byId = new Map();
  const $ = (id) => byId.get(id) || byId.set(id, node()).get(id);
  const document = { getElementById: $, createElement: node, createTextNode: (t) => Object.assign(node(), { text: t }), addEventListener() {}, body: node() };
  const js = fs.readFileSync(path.join(__dirname, '..', 'assets', 'danh-sach', 'app.js'), 'utf8');
  vm.runInNewContext(js, { window: { DANH_SACH_DATA: data }, document, localStorage: { getItem: () => null, setItem() {} }, setTimeout: () => 0, clearTimeout() {} });
  return $;
}

describe('📥 Bảng thành viên: editing a class', () => {
  it('repaints the colour bar and the filter chips at once', () => {
    const $ = fakePage({ classes: { A: { color: '#111111' }, B: { color: '#222222' } }, members: [{ name: 'x', className: 'A' }] });
    const textOf = (n) => (n.text || '') + n.children.map(textOf).join('');
    const chips = () => $('chips').children.map((c) => textOf(c));
    assert.deepEqual(chips(), ['A1']);
    const cell = $('rows').children[0].children[3];
    const input = cell.children[0];
    input.value = 'B';
    input.listeners.input();
    assert.equal(cell.style.set['--c'], '#222222');
    assert.deepEqual(chips(), ['B1']);
  });
});
