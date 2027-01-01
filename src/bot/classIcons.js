// The in-game class icons as application emojis: they belong to the bot, so they work on every server without that server
// having emojis or roles for the classes. assets/class-icons/<slug>.png -> emoji <slug> ("Thiết Y" -> thiety).
const fs = require('fs');
const path = require('path');
const { logEvent } = require('../eventLog');

const DIR = path.join(__dirname, '..', '..', 'assets', 'class-icons');

let icons = [];

const files = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.png'));
const botIcons = () => icons;

// Uploads the icons the application does not have yet and remembers all of them. Never throws: without an icon a class shows
// its server emoji or a unicode one (classStyle.js). An emoji is matched by name, so a changed picture needs the old emoji deleted.
async function syncClassIcons(client) {
  const manager = client && client.application && client.application.emojis;
  if (!manager) return icons;
  try {
    const have = new Map([...(await manager.fetch()).values()].map((e) => [e.name, e]));
    const next = [];
    for (const file of files()) {
      const name = file.slice(0, -'.png'.length);
      let emoji = have.get(name);
      if (!emoji) {
        try {
          emoji = await manager.create({ name, attachment: fs.readFileSync(path.join(DIR, file)) });
        } catch (err) {
          console.warn(`[bot] cannot upload class icon ${name}:`, err.message);
          logEvent('boot', 'class_icon_failed', { name, err, lvl: 'warn' });
          continue;
        }
      }
      next.push({ id: emoji.id, name: emoji.name, animated: Boolean(emoji.animated) });
    }
    icons = next;
  } catch (err) {
    console.warn('[bot] cannot load class icons:', err.message);
    logEvent('boot', 'class_icons_failed', { err, lvl: 'warn' });
  }
  return icons;
}

const clearClassIcons = () => {
  icons = [];
};

module.exports = { DIR, botIcons, syncClassIcons, clearClassIcons };
