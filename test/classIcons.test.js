// The bot's own class icons (application emojis): upload once, reuse, never break the start.
const { describe, it, beforeEach, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { DIR, botIcons, syncClassIcons, clearClassIcons } = require('../src/bot/classIcons');
const { slug, resolveClassStyles, autoEmojiNames, clearClassStyles } = require('../src/bot/classStyle');
const { formatSettings, parseSettings } = require('../src/services/guildConfigService');
const defaults = require('../config/defaults');

const NAMES = fs.readdirSync(DIR).map((f) => path.basename(f, '.png'));

const fakeClient = ({ have = [], failCreate = () => false, failFetch = false } = {}) => {
  const created = [];
  const emojis = {
    fetch: async () => {
      if (failFetch) throw new Error('Missing Access');
      return new Map(have.map((name) => [`id-${name}`, { id: `id-${name}`, name, animated: false }]));
    },
    create: async ({ name, attachment }) => {
      if (failCreate(name)) throw new Error('nope');
      assert.ok(Buffer.isBuffer(attachment) && attachment.length > 0 && attachment.length <= 256 * 1024, name);
      created.push(name);
      return { id: `new-${name}`, name, animated: false };
    },
  };
  return { application: { emojis }, created };
};

describe('class icons', () => {
  beforeEach(() => {
    clearClassIcons();
    clearClassStyles();
  });
  after(clearClassIcons);

  it('there is an icon for every default class and for Huyền Cơ, named by the class slug', () => {
    for (const c of [...defaults.classes, 'Huyền Cơ']) assert.ok(NAMES.includes(slug(c)), c);
  });

  it('uploads only what the application does not have yet', async () => {
    const client = fakeClient({ have: ['thiety', 'tovan'] });
    await syncClassIcons(client);
    assert.deepEqual(client.created.sort(), NAMES.filter((n) => n !== 'thiety' && n !== 'tovan').sort());
    assert.equal(botIcons().length, NAMES.length);
  });

  it('one failed upload does not stop the rest; a failed list or no application keeps the unicode icons', async () => {
    mock.method(console, 'warn', () => {});
    await syncClassIcons(fakeClient({ failCreate: (n) => n === 'thiety' }));
    assert.equal(botIcons().length, NAMES.length - 1);
    clearClassIcons();
    await syncClassIcons(fakeClient({ failFetch: true }));
    assert.deepEqual(botIcons(), []);
    await syncClassIcons({});
    assert.deepEqual(botIcons(), []);
    mock.restoreAll();
  });

  it('a server with no emojis shows the bot icons, and saving the settings prefill stores no override', async () => {
    await syncClassIcons(fakeClient({ have: NAMES }));
    const guild = { id: 'G-icons', emojis: { cache: Object.assign([], { filter: () => [] }) } };
    const styles = resolveClassStyles(guild, defaults.classes);
    assert.equal(styles.get('Thiết Y').emojiText, '<:thiety:id-thiety>');
    const config = { classes: defaults.classes, classEmojis: [], groupCount: 2, schedule: { ...defaults.schedule } };
    const text = formatSettings(config, styles).classes;
    const saved = parseSettings({ classes: text, groupCount: '2', war: 'T7 20:00', open: '', timing: '2/3' }, { autoEmoji: (list) => autoEmojiNames(guild, list) });
    assert.deepEqual(saved.value.classEmojis, []);
  });
});
