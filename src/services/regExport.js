// "📋 Dữ liệu đăng ký": one self-contained HTML file (the drag-and-drop lineup board of assets/xep-doi with the war's joiners inlined),
// so a manager can arrange the parties offline. Pure apart from loadTemplate (reads the board's files once).
// The board itself is developed in its own folder (D:\claude\xep-doi) and copied into assets/xep-doi; it reads window.XEP_DOI_DATA.
const fs = require('node:fs');
const path = require('node:path');
const { plainClass } = require('./lineupStyle');
const { plainRoleName, normalizeRole } = require('./missions');
const { dayNameOf, formatLocalDateTime, toLocalParts } = require('../utils/time');

const TEMPLATE_DIR = path.join(__dirname, '..', '..', 'assets', 'xep-doi');
const NO_GAME_NAME = 'chưa có tên game';

let template = null;
// { html, css, js } of the board (cached for the process).
function loadTemplate() {
  if (!template) {
    const read = (f) => fs.readFileSync(path.join(TEMPLATE_DIR, f), 'utf8');
    template = { html: read('index.html'), css: read('style.css'), js: read('app.js') };
  }
  return template;
}

// "Thứ 7 21/11 · 20:00"
function whenOf(date) {
  const d = new Date(date);
  return `${dayNameOf(d)} ${formatLocalDateTime(d).replace(' ', ' · ')}`;
}

// war: { _id, title, startAt }; joiners: actSnapshot.listJoiners(); classes: [{ name, tag, color, icon }] in the guild's order
// (color '#rrggbb' or null, icon a data: URL or null); layout: teamService.layoutOf(); needs: classes every party should have;
// linkGroups: [[discord id]] of the Tuyến Khiên groups among the joiners (actSnapshot.linkGroupsOf).
// -> the window.XEP_DOI_DATA object. Joiners keep their sign-up order; a class the guild no longer lists still gets an entry (grey).
// Each member: { id, name, cls, role (the role's label, '' for "any"), wish? (the role key: the board's default task), note? }.
function buildExportData({ war, joiners, classes = [], layout, needs = [], linkGroups = [] }) {
  const byName = new Map();
  for (const c of classes) byName.set(c.name, { tag: c.tag || c.name.slice(0, 2).toUpperCase(), color: c.color || '#999999', icon: c.icon || null });
  // id = the Discord id: stable across downloads, so a lineup saved in the browser still matches after someone joins or leaves
  const members = joiners.map((j) => {
    const cls = plainClass(j.className || j.gameClass || '') || '';
    if (cls && !byName.has(cls)) byName.set(cls, { tag: cls.slice(0, 2).toUpperCase(), color: '#999999', icon: null });
    const wish = normalizeRole(j.rolePref);
    const role = wish === 'any' ? '' : plainRoleName(j.rolePref);
    const m = { id: String(j.id), name: j.name, cls, role };
    if (wish !== 'any') m.wish = wish;
    if (!j.linked) m.note = NO_GAME_NAME;
    return m;
  });
  const used = new Set(members.map((m) => m.cls));
  const out = {};
  for (const [name, c] of byName) if (used.has(name)) out[name] = c; // only the classes someone plays: smaller file, shorter filter row
  const ids = new Set(members.map((m) => m.id));
  const groups = (linkGroups || []).map((g) => g.map(String).filter((id) => ids.has(id))).filter((g) => g.length >= 2);
  return {
    war: { id: String(war._id), title: war.title, when: whenOf(war.startAt) },
    layout: { groups: layout.groupCount, parties: layout.partiesPerGroup, size: layout.partySize, needs },
    classes: out,
    members,
    linkGroups: groups,
  };
}

// JSON safe inside <script>: no "</script>", no "<!--", no line separators that old parsers choke on.
const scriptJson = (value) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
// CSS / JS text inside <style> / <script>: break any closing tag.
const inlineSafe = (text, tag) => text.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');

// The single HTML file: the board's stylesheet, data and script inlined in place of the three external references.
function buildHtml(data, tpl = loadTemplate()) {
  const replaceOnce = (html, re, text) => {
    if (!re.test(html)) throw new Error(`board template: ${re} not found`);
    return html.replace(re, () => text);
  };
  let html = tpl.html;
  html = replaceOnce(html, /<link rel="stylesheet" href="style\.css">/, `<style>\n${inlineSafe(tpl.css, 'style')}\n</style>`);
  html = replaceOnce(html, /<script src="data\.js"><\/script>/, `<script>window.XEP_DOI_DATA = ${scriptJson(data)};</script>`);
  html = replaceOnce(html, /<script src="app\.js"><\/script>/, `<script>\n${inlineSafe(tpl.js, 'script')}\n</script>`);
  return html;
}

// "xep-doi-21-11.html" (the war's day in Vietnam time).
function fileNameOf(war) {
  const p = toLocalParts(new Date(war.startAt));
  const pad = (n) => String(n).padStart(2, '0');
  return `xep-doi-${pad(p.day)}-${pad(p.month + 1)}.html`; // toLocalParts' month is 0-based
}

module.exports = { buildExportData, buildHtml, fileNameOf, loadTemplate, whenOf, NO_GAME_NAME };
