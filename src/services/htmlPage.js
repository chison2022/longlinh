// Shared pieces for the self-contained HTML files the bot sends to Discord (the lineup board, the report, the roster table):
// escaping that keeps injected data from breaking out of <script> / <style>, and the template loader + inliner.
const fs = require('node:fs');
const path = require('node:path');

const ASSET_DIR = path.join(__dirname, '..', '..', 'assets');

// JSON safe inside <script>: no "</script>", no "<!--", no line separators that old parsers choke on.
const scriptJson = (value) =>
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

// CSS / JS text inside <style> / <script>: break any closing tag.
const inlineSafe = (text, tag) => text.replace(new RegExp(`</(${tag})`, 'gi'), '<\\/$1');

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const templates = new Map();
// { html, css, js } of assets/<dir> (read once per process).
function templateOf(dir) {
  let tpl = templates.get(dir);
  if (!tpl) {
    const read = (f) => fs.readFileSync(path.join(ASSET_DIR, dir, f), 'utf8');
    tpl = { html: read('index.html'), css: read('style.css'), js: read('app.js') };
    templates.set(dir, tpl);
  }
  return tpl;
}

// The single HTML file: the page's stylesheet, data and script inlined in place of the three external references.
// Throws when an anchor is missing, so an edit to index.html cannot silently produce a broken file.
function inlineTemplate(tpl, { varName, data }) {
  const replaceOnce = (html, re, text) => {
    if (!re.test(html)) throw new Error(`page template: ${re} not found`);
    return html.replace(re, () => text);
  };
  let html = tpl.html;
  html = replaceOnce(html, /<link rel="stylesheet" href="style\.css">/, `<style>\n${inlineSafe(tpl.css, 'style')}\n</style>`);
  html = replaceOnce(html, /<script src="data\.js"><\/script>/, `<script>window.${varName} = ${scriptJson(data)};</script>`);
  html = replaceOnce(html, /<script src="app\.js"><\/script>/, `<script>\n${inlineSafe(tpl.js, 'script')}\n</script>`);
  return html;
}

module.exports = { scriptJson, inlineSafe, escapeHtml, templateOf, inlineTemplate };
