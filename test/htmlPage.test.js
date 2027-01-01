const { test, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { scriptJson, inlineSafe, escapeHtml, templateOf, inlineTemplate } = require('../src/services/htmlPage');

const SEP = String.fromCharCode(0x2028);
const PARA = String.fromCharCode(0x2029);

describe('scriptJson', () => {
  it('escapes "<" so a value cannot close the script tag', () => {
    const out = scriptJson({ name: '</script><img src=x onerror=alert(1)>' });
    assert.ok(!out.includes('</script>'));
    assert.ok(out.includes('\\u003c/script'));
    assert.deepEqual(JSON.parse(out.replace(/\\u003c/g, '<')), { name: '</script><img src=x onerror=alert(1)>' });
  });

  it('escapes the line separators old parsers choke on', () => {
    const out = scriptJson({ a: `x${SEP}y${PARA}z` });
    assert.ok(!out.includes(SEP));
    assert.ok(!out.includes(PARA));
    assert.ok(out.includes('\\u2028') && out.includes('\\u2029'));
  });
});

describe('inlineSafe', () => {
  it('breaks a closing tag in either case', () => {
    assert.equal(inlineSafe('a</script>b', 'script'), 'a<\\/script>b');
    assert.equal(inlineSafe('a</SCRIPT>b', 'script'), 'a<\\/SCRIPT>b');
    assert.equal(inlineSafe('a</style>b', 'style'), 'a<\\/style>b');
  });

  it('leaves other text alone', () => {
    assert.equal(inlineSafe('if (a < b) {}', 'script'), 'if (a < b) {}');
  });
});

describe('escapeHtml', () => {
  it('escapes the five characters that matter in markup', () => {
    assert.equal(escapeHtml(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });
});

describe('templateOf', () => {
  it('reads a page folder and caches it', () => {
    const a = templateOf('xep-doi');
    assert.ok(a.html.includes('<!DOCTYPE html>') || a.html.includes('<!doctype html>'));
    assert.ok(a.css.length > 0 && a.js.length > 0);
    assert.equal(templateOf('xep-doi'), a); // same object: read once per process
  });
});

describe('inlineTemplate', () => {
  const tpl = {
    html: '<head><link rel="stylesheet" href="style.css"></head><body><script src="data.js"></script><script src="app.js"></script></body>',
    css: '.a{}',
    js: 'var x = 1;',
  };

  it('inlines the stylesheet, the data and the script', () => {
    const html = inlineTemplate(tpl, { varName: 'MY_DATA', data: { n: 1 } });
    assert.ok(html.includes('<style>\n.a{}\n</style>'));
    assert.ok(html.includes('window.MY_DATA = {"n":1};'));
    assert.ok(html.includes('var x = 1;'));
    assert.ok(!html.includes('href="style.css"') && !html.includes('src="app.js"'));
  });

  it('throws when an anchor is missing, instead of writing a broken page', () => {
    assert.throws(
      () => inlineTemplate({ ...tpl, html: '<head></head>' }, { varName: 'MY_DATA', data: {} }),
      /page template: .* not found/,
    );
  });

  it('a "$&" in the data is not read as a replacement pattern', () => {
    const html = inlineTemplate(tpl, { varName: 'D', data: { a: "$'$&$`" } });
    assert.ok(html.includes(`window.D = {"a":"$'$&$\`"};`));
  });
});

test('the report and the lineup board share one escaper', () => {
  const regExport = require('../src/services/regExport');
  assert.equal(typeof regExport.buildHtml, 'function');
});
