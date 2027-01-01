// "📊 Báo cáo": the guild's data as ONE self-contained HTML app a manager opens in a browser (no network, no login). Pure: no Discord, no DB.
// Input = the tables of services/reportFeed.buildSheet + the class colours / icons (the server's emoji). The tables are
// read back by their header text, so a column added or moved in feed.js does not break the file; the two formula kinds (a VLOOKUP
// into ThanhVien, a COUNTIF over the war columns) are worked out here.
// Views: Tổng quan (what to act on this week), Thành viên, Tuần này, Chuyên cần (the last wars), Sự kiện.

const fs = require('node:fs');
const path = require('node:path');
const { scriptJson, escapeHtml } = require('./htmlPage');

// The embedded fonts (assets/report-fonts, see its README): Chakra Petch for headings / figures, Be Vietnam Pro for text. Both carry
// Vietnamese; the file must render diacritics offline, so the woff2 subsets are inlined as data: URLs. Read once per process.
const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'report-fonts');
const RANGES = {
  vietnamese: 'U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB',
  'latin-ext': 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF',
  latin: 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
};
const FONTS = [['Chakra Petch', 'chakra', [600, 700]], ['Be Vietnam Pro', 'bvp', [400, 600]]];
let fontCss = null;
function fontFaces() {
  if (fontCss !== null) return fontCss;
  const out = [];
  for (const [family, file, weights] of FONTS) {
    for (const w of weights) {
      for (const [sub, range] of Object.entries(RANGES)) {
        let data;
        try {
          data = fs.readFileSync(path.join(FONT_DIR, `${file}-${w}-${sub}.woff2`)).toString('base64');
        } catch {
          continue; // a missing subset: the system font takes over for those characters
        }
        out.push(`@font-face{font-family:"${family}";font-style:normal;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${data}) format("woff2");unicode-range:${range}}`);
      }
    }
  }
  fontCss = out.join('\n');
  return fontCss;
}

const isF = (v) => v !== null && typeof v === 'object' && typeof v.f === 'string';
const text = (v) => (v === null || v === undefined ? '' : String(v));

// "A" -> 0, "Q" -> 16, "AA" -> 26
function colIndex(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// A row's values: formulas of the two kinds feed.js writes are computed, anything else unknown becomes ''.
function resolveRow(row, member) {
  const out = row.map((v) => (isF(v) ? v : text(v)));
  const pass = (formula) => {
    const look = /VLOOKUP\(\$([A-Z]+)\{r\},\w+!\$A:\$[A-Z]+,(\d+),FALSE\)/.exec(formula);
    if (look) {
      const hit = member.get(text(out[colIndex(look[1])]));
      return hit ? text(hit[Number(look[2]) - 1]) : '';
    }
    const count = /COUNTIF\(([A-Z]+)\{r\}:([A-Z]+)\{r\},"([^"]*)"\)/.exec(formula);
    if (count) {
      const cells = out.slice(colIndex(count[1]), colIndex(count[2]) + 1).map((c) => (isF(c) ? '' : c));
      const want = count[3];
      return String(cells.filter((c) => (want.endsWith('*') ? c.startsWith(want.slice(0, -1)) : c === want)).length);
    }
    return '';
  };
  for (let i = 0; i < out.length; i++) if (isF(out[i]) && out[i].f.includes('VLOOKUP')) out[i] = pass(out[i].f);
  for (let i = 0; i < out.length; i++) if (isF(out[i])) out[i] = pass(out[i].f);
  return out;
}

// tabs (feed.buildSheet) -> { [title]: [{ header -> value }] } with every formula computed
function readTabs(tabs) {
  const memberTab = tabs.find((t) => t.title === 'ThanhVien');
  const member = new Map();
  if (memberTab) for (const r of memberTab.rows) member.set(text(r[0]), r.map((v) => (isF(v) ? '' : text(v))));
  const out = {};
  for (const t of tabs) out[t.title] = t.rows.map((r) => Object.fromEntries(resolveRow(r, member).map((v, i) => [t.header[i], v])));
  return { out, headers: Object.fromEntries(tabs.map((t) => [t.title, t.header])) };
}

// -> the compact data the page renders (only what a view shows; no Discord ids)
// missing: [{ name, cls }] the people who have not answered this week (the bot's 👥 Chưa đăng ký list); null = cannot be counted
// (no member role set)
// edit (optional, the bot's 📊 Báo cáo only): { guildId, at (ISO), people: [{ id, name, username }], ids: { game name -> Discord id },
// notes: { game name -> note }, warKeys: [the attendance key of each BaoDanh column] } -> the page's "✏️ Sửa dữ liệu" mode
function reportData({ guildName, when, today, tabs, classes = [], targets = {}, edit = null, missing = [] }) {
  const { out, headers } = readTabs(tabs);
  const members = (out.ThanhVien || []).map((r) => ({
    name: r['Tên game'], cls: r['Phái'], rank: r['Chức vụ'], days: r['Ngày trong bang'], seen: r['Online lần cuối'], status: r['Trạng thái'],
    discord: r['Tên Discord'], link: r['Liên kết'], inServer: r['Trong server'], role: r['Vai trò'], tk: r['Tuyến Khiên'], old: r['Tên cũ'], uid: r['ID game'], since: r['Vào bang từ'],
  }));
  const week = (out.BangChien_TuanNay || []).map((r) => ({ name: r['Tên game'] || r['Tên Discord'], discord: r['Tên Discord'], cls: r['Phái lúc báo danh'] || r['Phái'], state: r['Báo danh'], role: r['Vai trò'], at: r['Lúc báo danh'] }));
  const warCols = (headers.BaoDanh || []).filter((h) => /^\d\d\/\d\d( L\d)?$/.test(h)); // "21/11", or "21/11 L2" when an evening has several rounds
  const matrix = (out.BaoDanh || []).map((r) => ({ name: r['Tên game'], cls: r['Phái'], marks: warCols.map((h) => r[h] || '') }));
  const evCols = headers.SuKien || [];
  const events = (out.SuKien || []).map((r) => ({ event: r[evCols[0]], date: r['Ngày'], status: r['Trạng thái sự kiện'], name: r['Tên game'] || r['Tên Discord'], cls: r['Phái'], answer: r['Trả lời'] }));
  return { guild: guildName, when, today, classes, targets, members, week, missing, wars: warCols, matrix, events, edit: edit || null };
}


// guildName, when ("Thứ 7 21/11/2026 17:20"), today ("21/11/2026"), tabs (feed.buildSheet), classes [{ name, tag, color, icon }],
// targets { official, officialCap, apprenticeCap, offDays, needs: [class names every PT needs], parties } -> the HTML document
function buildReportHtml(input) {
  const data = reportData(input);
  const title = `Báo cáo · ${input.guildName}`;
  return `<!DOCTYPE html>
<html lang="vi" data-theme="neon">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${fontFaces()}
:root,[data-theme=light]{color-scheme:light;--bg:#f4f5f7;--panel:#fff;--ink:#14171c;--ink2:#3b414b;--mute:#6b7280;--line:#e4e6ea;--soft:#f8f9fa;--hover:#fafbfc;--acc:#c8371e;--acc-ink:#fff;--ok:#17794a;--ok-bg:#dff3e7;--bad:#b42318;--bad-bg:#fde4e1;--warn:#935a00;--warn-bg:#fff1d4;--info:#1f4fa3;--info-bg:#e6eefc;--bar:#17794a;--bar2:#17794a;--r:10px;--side:#16181d;--side-ink:#c9ccd2;--side-mute:#8b909a;--side-line:#2a2d34;--side-hover:#22252c;--glow:none;--num-glow:none;--font:"Be Vietnam Pro","Segoe UI",system-ui,-apple-system,Arial,sans-serif;--display:var(--font)}
[data-theme=dark]{color-scheme:dark;--bg:#111317;--panel:#181b21;--ink:#e8eaee;--ink2:#c3c8d0;--mute:#8a919c;--line:#2a2f37;--soft:#1e2229;--hover:#1c2026;--acc:#e0533a;--ok:#4ad08a;--ok-bg:#16301f;--bad:#ff6b5e;--bad-bg:#3a1a18;--warn:#f2b544;--warn-bg:#352812;--info:#79a8ff;--info-bg:#18243b;--bar:#4ad08a;--bar2:#4ad08a;--side:#0b0d10;--side-line:#1f232a;--side-hover:#191c22}
[data-theme=neon]{color-scheme:dark;--bg:#07060f;--panel:#0e0c1c;--ink:#ecebff;--ink2:#c6c2f0;--mute:#8681b8;--line:#2b2552;--soft:#141128;--hover:#171334;--acc:#ff2bd6;--acc-ink:#0a0014;--ok:#00f5a0;--ok-bg:rgba(0,245,160,.12);--bad:#ff3d71;--bad-bg:rgba(255,61,113,.14);--warn:#ffd93d;--warn-bg:rgba(255,217,61,.12);--info:#2de2ff;--info-bg:rgba(45,226,255,.12);--bar:#2de2ff;--bar2:#ff2bd6;--side:#05040b;--side-ink:#b9b4e6;--side-mute:#6f6a9e;--side-line:#1f1a3d;--side-hover:#141030;--glow:0 0 0 1px rgba(255,43,214,.08),0 0 24px -8px rgba(45,226,255,.35);--num-glow:0 0 12px rgba(45,226,255,.55);--display:"Chakra Petch","Be Vietnam Pro","Segoe UI",sans-serif}
[data-theme=neon] body{background:radial-gradient(1200px 600px at 85% -10%,rgba(255,43,214,.16),transparent 60%),radial-gradient(900px 500px at -10% 110%,rgba(45,226,255,.12),transparent 60%),linear-gradient(rgba(120,100,255,.05) 1px,transparent 1px) 0 0/100% 32px,var(--bg)}
[data-theme=neon] h1{background:linear-gradient(90deg,#2de2ff,#ff2bd6);-webkit-background-clip:text;background-clip:text;color:transparent;letter-spacing:.01em;line-height:1.45;padding-top:.08em}
[data-theme=neon] aside{border-right:1px solid var(--side-line);box-shadow:inset -1px 0 0 rgba(255,43,214,.15)}
[data-theme=neon] aside button[aria-current=page]{box-shadow:0 0 16px rgba(255,43,214,.55)}
[data-theme=neon] th{color:var(--info);font-family:var(--display);font-size:13px;letter-spacing:.04em}
[data-theme=neon] aside button,[data-theme=neon] .tag,[data-theme=neon] .seg button{font-family:var(--display);letter-spacing:.02em}
[data-theme=neon] .strip i.V{box-shadow:0 0 6px var(--ok)}
[data-theme=neon] .strip i.X{box-shadow:0 0 6px var(--bad)}
*{box-sizing:border-box;min-width:0}
html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 var(--font);-webkit-font-smoothing:antialiased}
h1,h2,.kpi .n,.brand b{font-family:var(--display)}
.app{display:grid;grid-template-columns:220px minmax(0,1fr);min-height:100%}
aside{background:var(--side);color:var(--side-ink);padding:18px 12px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:4px}
.brand{padding:4px 10px 16px;border-bottom:1px solid var(--side-line);margin-bottom:10px}
.brand b{display:block;color:#fff;font-size:16px;line-height:1.25}
.brand span{font-size:12px;color:var(--side-mute)}
aside button{display:flex;align-items:center;gap:10px;width:100%;min-height:40px;border:0;background:none;color:inherit;font:inherit;font-weight:600;padding:9px 10px;border-radius:8px;cursor:pointer;text-align:left}
aside button:hover{background:var(--side-hover);color:#fff}
aside button[aria-current=page]{background:var(--acc);color:var(--acc-ink)}
aside button i{font-style:normal;width:18px;text-align:center}
aside button small{margin-left:auto;font-weight:600;font-size:11px;background:var(--side-line);color:var(--side-ink);border-radius:99px;padding:0 7px}
aside button[aria-current=page] small{background:rgba(255,255,255,.22);color:inherit}
.stamp{font-size:12px;color:var(--side-mute);padding:10px;border-top:1px solid var(--side-line);line-height:1.45}
.themes{margin-top:auto;padding:10px;display:grid;gap:6px}
.themes span{font-size:12px;color:var(--side-mute)}
.themes div{display:flex;gap:4px}
.themes button{flex:1;justify-content:center;font-size:12px;min-height:36px;padding:6px 4px;border:1px solid var(--side-line)}
.themes button[aria-pressed=true]{border-color:var(--acc);color:#fff;background:var(--side-hover)}
.tcycle{display:none;position:fixed;top:10px;right:10px;z-index:6;width:40px;height:40px;border-radius:50%;border:1px solid var(--line);background:var(--panel);color:var(--ink);align-items:center;justify-content:center;font-size:18px;box-shadow:var(--glow);cursor:pointer}
main{padding:22px clamp(14px,2.4vw,32px) 40px}
.head{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px 16px;margin-bottom:16px}
h1{font-size:24px;line-height:1.35;letter-spacing:-.01em;margin:0}
.head p{margin:0;color:var(--mute)}
h2{font-size:15px;margin:0 0 10px}
.grid{display:grid;gap:14px}
.kpis{grid-template-columns:repeat(auto-fit,minmax(170px,1fr))}
.two{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:14px 16px;box-shadow:var(--glow)}
.kpi .n{font-size:28px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.1;text-shadow:var(--num-glow)}
.kpi .n small{font-size:14px;color:var(--mute);font-weight:600}
.kpi .l{color:var(--mute);font-size:13px}
.meter{height:6px;background:var(--soft);border-radius:99px;margin-top:8px;overflow:hidden;display:flex}
.meter i{display:block;height:100%}
.kpi .hint{font-size:12px;margin-top:6px}
.good{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
.todo{display:grid;gap:10px}
.todo details{border:1px solid var(--line);border-radius:8px;background:var(--soft)}
.todo summary{display:flex;align-items:center;gap:10px;padding:9px 12px;cursor:pointer;list-style:none;font-weight:600}
.todo summary::-webkit-details-marker{display:none}
.todo summary .c{margin-left:auto;font-variant-numeric:tabular-nums;border-radius:99px;padding:0 9px;font-size:12px}
.todo .body{padding:0 12px 10px;display:flex;flex-wrap:wrap;gap:6px}
.todo .why{flex-basis:100%;color:var(--mute);font-size:12.5px;margin-bottom:2px}
.chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);background:var(--panel);border-radius:99px;padding:2px 9px 2px 3px;font-size:13px;white-space:nowrap}
.chip em{font-style:normal;color:var(--mute);font-size:12px}
.ci{width:18px;height:18px;border-radius:50%;background:#2b2d31;display:inline-flex;align-items:center;justify-content:center;flex:none;overflow:hidden}
.ci img{width:16px;height:16px}
.ci b{font-size:8px;color:#fff}
.bars{display:grid;gap:8px}
.bar{display:grid;grid-template-columns:110px minmax(0,1fr) 64px;align-items:center;gap:10px;font-size:13px}
.bar .t{height:14px;background:var(--soft);border-radius:4px;position:relative;overflow:hidden}
.bar .t i{position:absolute;inset:0 auto 0 0;border-radius:4px}
.bar .t u{position:absolute;inset:0 auto 0 0;border-radius:4px;opacity:.35;text-decoration:none}
.bar .v{text-align:right;font-variant-numeric:tabular-nums;color:var(--ink2)}
.bar .nm{display:flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden}
.legend{display:flex;gap:14px;flex-wrap:wrap;color:var(--mute);font-size:12px;margin-top:10px}
.legend span{display:inline-flex;align-items:center;gap:5px}
.legend i{width:10px;height:10px;border-radius:2px;display:inline-block}
.trend{display:flex;align-items:flex-end;gap:6px;height:130px;padding-top:6px}
.trend div{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;height:100%;justify-content:flex-end}
.trend b{display:block;width:100%;max-width:34px;background:linear-gradient(180deg,var(--bar2),var(--bar));box-shadow:var(--num-glow);border-radius:4px 4px 0 0;min-height:2px}
.trend span{font-size:11px;color:var(--mute);font-variant-numeric:tabular-nums}
.trend em{font-style:normal;font-size:11px;font-weight:700;color:var(--ink2)}
.tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
.tools input,.tools select{min-height:40px;border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:8px;padding:0 10px;font:inherit;font-size:15px}
.tools input{flex:1 1 220px}
.tools button{min-height:40px;border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:8px;padding:0 12px;font:inherit;font-weight:600;cursor:pointer}
.tools .count{color:var(--mute);font-size:13px}
.seg{display:inline-flex;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--panel)}
.seg button{border:0;border-right:1px solid var(--line);border-radius:0;min-height:40px;padding:0 14px}
.seg button:last-child{border-right:0}
.seg button[aria-pressed=true]{background:var(--acc);color:var(--acc-ink)}
.tbl{overflow:auto;max-height:calc(100vh - 170px);background:var(--panel);box-shadow:var(--glow);border:1px solid var(--line);border-radius:var(--r)}
table{border-collapse:separate;border-spacing:0;width:100%;font-size:13.5px}
th{position:sticky;top:0;background:var(--soft);text-align:left;font-weight:600;color:var(--ink2);white-space:nowrap;padding:8px 10px;border-bottom:1px solid var(--line);cursor:pointer;user-select:none;z-index:1}
th[data-dir]::after{content:attr(data-dir);color:var(--acc);margin-left:4px}
td{padding:7px 9px;border-bottom:1px solid var(--line);white-space:nowrap;vertical-align:middle}
tr:hover td{background:var(--hover)}
:root{--d-instant:80ms;--d-fast:180ms;--d-normal:350ms;--d-slow:600ms;--e-smooth:cubic-bezier(.22,1,.36,1);--e-sharp:cubic-bezier(.4,0,.2,1)}
td,aside button,.tools button,.seg button,.themes button,.todo summary{transition-property:background-color,color,border-color,box-shadow,transform;transition-duration:var(--d-fast);transition-timing-function:var(--e-sharp)}
button:active{transform:scale(.97)}
.meter i,.bar .t i,.bar .t u{transform-origin:left center}
.trend b{transform-origin:bottom center}
.kpi{position:relative}
.kpi::after{content:"";position:absolute;inset:-1px;border-radius:inherit;pointer-events:none;opacity:0;box-shadow:0 0 0 1px rgba(45,226,255,.55),0 0 26px rgba(255,43,214,.45)}
[data-theme=neon] .kpi.glow::after{animation:glow var(--d-slow) var(--e-smooth) 1}
@keyframes glow{0%{opacity:0}40%{opacity:1}100%{opacity:0}}
aside button{position:relative;overflow:hidden}
aside button.sweep::before{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 20%,rgba(255,255,255,.35) 50%,transparent 80%);transform:translateX(-100%);animation:sweep var(--d-slow) var(--e-smooth) 1}
@keyframes sweep{to{transform:translateX(100%)}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition-duration:0ms!important}button:active{transform:none}}
:focus-visible{outline:2px solid var(--info);outline-offset:2px}
input:focus-visible{outline-offset:0}
h1,h2{text-wrap:balance}
.why,.head p{text-wrap:pretty}
.tbl th:first-child,.tbl td:first-child{position:sticky;left:0;z-index:2}
.tbl td:first-child{background:var(--panel);box-shadow:1px 0 0 var(--line)}
.tbl tr:hover td:first-child{background:var(--hover)}
.tbl th:first-child{z-index:3;background:var(--soft)}
.ci{outline:1px solid rgba(255,255,255,.12);outline-offset:-1px}
[data-theme=light] .ci{outline-color:rgba(0,0,0,.1)}
.who small.warn{color:var(--warn)}
.who small b{font-weight:600;color:var(--ink2)}
.who small{max-width:250px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.strip i.E{background:transparent;border:1px solid var(--mute)}
.keys{display:flex;flex-wrap:wrap;gap:12px;color:var(--mute);font-size:12px;margin:-4px 0 10px}
.keys span{display:inline-flex;align-items:center;gap:5px}
.keys .strip i{height:12px}
td.dim,.dim{color:var(--mute)}
th:last-child,td:last-child{width:100%}
th.num{text-align:right}
td.nm{font-weight:600}
td.num{text-align:right;font-variant-numeric:tabular-nums}
.who{display:flex;align-items:center;gap:8px}
.who small{display:block;color:var(--mute);font-weight:400;font-size:12px}
.tag{display:inline-block;border-radius:5px;padding:0 7px;font-size:12px;font-weight:600;white-space:nowrap}
.t-ok{background:var(--ok-bg);color:var(--ok)}.t-bad{background:var(--bad-bg);color:var(--bad)}.t-warn{background:var(--warn-bg);color:var(--warn)}.t-info{background:var(--info-bg);color:var(--info)}.t-mute{background:var(--soft);color:var(--mute)}
.strip{display:inline-flex;gap:2px}
.strip i{width:9px;height:16px;border-radius:2px;background:var(--line)}
.strip i.V{background:var(--ok)}.strip i.X{background:var(--bad)}.strip i.N{background:#e3a008}.strip i.D{background:transparent;border:1px dashed var(--line)}
td.m{text-align:center;font-weight:700;width:56px;white-space:nowrap}.wk{border-left:2px solid var(--acc)}td.fill{width:100%}
td.m.V{background:var(--ok-bg);color:var(--ok)}td.m.X{background:var(--bad-bg);color:var(--bad)}td.m.N{background:var(--warn-bg);color:var(--warn)}td.m.D{color:var(--mute)}
.cols3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.list{display:grid;gap:6px;max-height:60vh;overflow:auto}
.li{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;background:var(--soft)}
.li .r{margin-left:auto;color:var(--mute);font-size:12px;white-space:nowrap}
.empty{color:var(--mute);padding:14px;text-align:center}
.hide{display:none!important}
.editbtn{margin:8px 0 0;border:1px dashed var(--side-line)!important}
.editbtn[aria-pressed=true]{background:var(--warn-bg)!important;color:var(--warn)!important;border-color:var(--warn)!important}
.editbar{position:fixed;right:18px;bottom:18px;z-index:8;display:flex;align-items:center;gap:8px;background:var(--panel);border:1px solid var(--warn);border-radius:12px;padding:8px 10px 8px 14px;box-shadow:0 8px 30px rgba(0,0,0,.35),var(--glow);max-width:calc(100vw - 260px)}
.editbar b{color:var(--warn);white-space:nowrap}
.editbar span{color:var(--mute);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.btn{min-height:36px;border:1px solid var(--line);background:var(--soft);color:var(--ink);border-radius:8px;padding:0 12px;font:inherit;font-weight:600;cursor:pointer;white-space:nowrap}
.btn.pri{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
.btn:disabled{opacity:.45;cursor:not-allowed}
body.editing main{padding-bottom:96px}
.cell{all:unset;box-sizing:border-box;display:block;min-height:32px;line-height:30px;padding:0 8px;margin:-5px -6px;border:1px dashed var(--line);border-radius:6px;cursor:text;min-width:72px;max-width:300px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cell:hover{border-color:var(--warn);background:var(--warn-bg)}
.cell:focus-visible{outline:2px solid var(--info);outline-offset:1px}
.cell .ph{color:var(--mute);font-weight:400}
.cell.new{color:var(--warn);font-weight:600;border-style:solid;border-color:var(--warn)}
td.num .cell{text-align:right}
.inl{box-sizing:border-box;min-height:32px;margin:-5px -6px;border:1px solid var(--info);background:var(--panel);color:var(--ink);border-radius:6px;padding:0 8px;font:inherit;font-size:13.5px;width:calc(100% + 12px);min-width:180px;box-shadow:0 0 0 3px var(--info-bg)}
.inl:focus-visible{outline:none}
.linkbtn{all:unset;display:block;width:max-content;font-size:12px;color:var(--mute);cursor:pointer;border:1px dashed var(--line);border-radius:6px;padding:1px 6px;margin:2px 0 0 -6px;max-width:280px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.linkbtn:hover{color:var(--ink);border-color:var(--warn);background:var(--warn-bg)}
.linkbtn:focus-visible{outline:2px solid var(--info)}
.linkbtn.none{color:var(--warn)}
.linkbtn b{font-weight:600;color:var(--ink2)}
.linkbtn i{font-style:normal;font-size:10px;opacity:.7;margin-left:4px}
.picker{position:fixed;z-index:20;width:360px;background:var(--panel);border:1px solid var(--line);border-radius:12px;box-shadow:0 16px 48px rgba(0,0,0,.5);padding:10px;display:grid;gap:8px}
.picker .inl{margin:0;width:100%;min-height:40px}
.pk-head{font-size:12.5px;color:var(--mute)}
.pk-head b{color:var(--ink)}
.pk-list{max-height:300px;overflow-y:auto;overflow-x:hidden;display:grid;gap:2px;align-content:start}
.pk-item{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:8px;cursor:pointer;min-height:40px}
.pk-n{display:grid;line-height:1.3;min-width:0}
.pk-n b,.pk-n small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pk-n small{color:var(--mute);font-size:11.5px}
.pk-item em{margin-left:auto;font-style:normal;font-size:11.5px;white-space:nowrap}
.pk-item em.ok{color:var(--ok)}.pk-item em.dim{color:var(--mute)}.pk-item em.warn{color:var(--warn)}.pk-item em.info{color:var(--info)}
.pk-item.act{background:var(--soft);box-shadow:inset 3px 0 0 var(--acc)}
.pk-foot{font-size:11.5px;color:var(--mute)}
.editbar .last{max-width:380px;color:var(--ink2)}
body.editing .tbl{max-height:calc(100vh - 250px)}
tr.chg td{background:var(--warn-bg)}
tr.chg td:first-child{box-shadow:inset 3px 0 0 var(--warn),1px 0 0 var(--line)}
.new{color:var(--warn);font-weight:600}
td.m button.mk{all:unset;box-sizing:border-box;display:block;width:100%;min-height:28px;line-height:28px;text-align:center;cursor:pointer;border-radius:4px;border:1px dashed transparent}
td.m button.mk:hover{border-color:var(--warn)}
td.m button.mk:focus-visible{outline:2px solid var(--info)}
td.m.chg{outline:2px solid var(--warn);outline-offset:-2px}
dialog{border:1px solid var(--line);border-radius:14px;background:var(--panel);color:var(--ink);padding:0;width:min(520px,calc(100vw - 32px));box-shadow:0 20px 60px rgba(0,0,0,.5)}
dialog::backdrop{background:rgba(0,0,0,.55)}
dialog form{display:grid;gap:14px;padding:18px 20px}
dialog h2{margin:0;font-size:17px}
dialog p{margin:0;color:var(--ink2)}
dialog label{display:grid;gap:5px;font-weight:600;font-size:13px}
dialog label small{font-weight:400;color:var(--mute)}
dialog input,dialog select,dialog textarea{min-height:40px;border:1px solid var(--line);background:var(--soft);color:var(--ink);border-radius:8px;padding:8px 10px;font:inherit;font-size:14px;width:100%}
dialog textarea{min-height:76px;resize:vertical}
dialog .row{display:flex;gap:8px;align-items:center}
dialog .acts{display:flex;justify-content:flex-end;gap:8px;margin-top:2px}
dialog .err{color:var(--bad);font-size:13px}
dialog .err:empty,dialog .warnline:empty{display:none}
dialog .warnline{color:var(--warn);font-size:13px}
.chlist{display:grid;gap:6px;max-height:55vh;overflow:auto}
.chlist .li span{white-space:normal}

@media(max-width:980px){.two,.cols3{grid-template-columns:minmax(0,1fr)}}
@media(max-width:760px){.app{grid-template-columns:minmax(0,1fr)}aside{position:fixed;inset:auto 0 0 0;height:auto;flex-direction:row;padding:6px;z-index:5;gap:2px;overflow-x:auto}.brand,.stamp,.themes{display:none}#nav{display:flex;flex:1;gap:2px}.tcycle{display:flex}aside button{flex:1 1 0;flex-direction:column;gap:2px;font-size:11px;padding:6px 8px;text-align:center}aside button small{display:none}main{padding-bottom:90px}.bar{grid-template-columns:90px minmax(0,1fr) 54px}}
@media print{aside{display:none}.app{display:block}.tbl{max-height:none;overflow:visible}}
</style>
</head>
<body>
<div class="app">
  <aside>
    <div class="brand"><b>${escapeHtml(input.guildName)}</b><span>Báo cáo quản lý</span></div>
    <nav id="nav" aria-label="Màn hình"></nav>
    <div id="editslot"></div>
    <div class="themes"><span>Giao diện</span><div id="themes"></div></div>
    <div class="stamp">Lấy lúc ${escapeHtml(input.when)}.<br>Số liệu đứng yên; muốn bản mới bấm lại 📊 Báo cáo trên Discord.</div>
  </aside>
  <main id="main"></main>
  <button class="tcycle" id="tcycle" type="button" aria-label="Đổi giao diện">◐</button>
</div>
<script>window.REPORT = ${scriptJson(data)};</script>
<script>
{
const D = window.REPORT;
const $ = (s, r = document) => r.querySelector(s);
const h = (tag, attrs, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === 'class') n.className = v; else if (k === 'style') n.style.cssText = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v); } for (const c of kids.flat(3)) if (c != null && c !== false) n.append(c.nodeType ? c : document.createTextNode(String(c))); return n; };
const CLS = new Map(D.classes.map((c) => [c.name, c]));
const colorOf = (cls) => (CLS.get(cls) || {}).color || '#9aa0a6';
const icon = (cls) => { const c = CLS.get(cls); return h('span', { class: 'ci', title: cls || '' }, c && c.icon ? h('img', { src: c.icon, alt: '' }) : h('b', null, (c && c.tag) || (cls || '?').slice(0, 2))); };
const who = (name, sub, cls) => h('div', { class: 'who' }, icon(cls), h('div', null, name || '—', sub ? h('small', null, sub) : null));
const chip = (name, cls, extra) => h('span', { class: 'chip' }, icon(cls), name, extra ? h('em', null, extra) : null);
const parseDay = (s) => { const m = /^(\\d\\d)\\/(\\d\\d)\\/(\\d{4})/.exec(s || ''); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : null; };
const TODAY = parseDay(D.today);
const daysSince = (s) => { const t = parseDay(s); return t && TODAY ? Math.round((TODAY - t) / 86400000) : null; };
const T = D.targets || {};
const OFF = T.offDays || 5;
const APPRENTICE = /^h[oọ]c vi[eệ]c$/i;
const inGame = D.members.filter((m) => m.status !== 'Chỉ có Discord');
const official = inGame.filter((m) => !APPRENTICE.test(m.rank || ''));
const apprentice = inGame.filter((m) => APPRENTICE.test(m.rank || ''));
const unlinked = D.members.filter((m) => m.status === 'Chỉ có Discord' || m.status === 'Chưa có tên game');
const fresh = D.members.filter((m) => m.status === 'Mới vào' || m.status === 'Quay lại');
const off = inGame.map((m) => ({ ...m, off: daysSince(m.seen) })).filter((m) => m.off !== null && m.off >= OFF).sort((a, b) => b.off - a.off);
const W = { join: D.week.filter((r) => r.state.startsWith('✅')), absent: D.week.filter((r) => r.state.startsWith('❌')), none: D.missing || [] }; // not the ⏳ rows: those include game names with no Discord
const NO_ROLE = D.missing === null;
// attendance per person over the last wars (the marks they could have had: not "–" = not in the guild yet)
const MK = { V: 'V', X: 'X', '!': 'N', '–': 'D', '': 'E' };
const att = D.matrix.map((r) => { const could = r.marks.filter((m) => m !== '–'); const went = could.filter((m) => m === 'V').length; return { ...r, could: could.length, went, miss: could.filter((m) => m === 'X' || m === '!' || m === '').length, rate: could.length ? went / could.length : null, last4: r.marks.slice(-4) }; });
const unreliable = att.filter((a) => a.could >= 2 && a.last4.filter((m) => m === 'X' || m === '!' || m === '').length >= 2).sort((a, b) => a.rate - b.rate);
// ---------- ✏️ Sửa dữ liệu (only in the file the bot sends a manager). Spreadsheet-like: in edit mode a dashed cell is edited in
// place (Enter / click away saves, Esc cancels), the Discord line opens a search picker, an attendance cell flips came / did not come.
// Changes are kept in this browser (with an undo history for this visit), then exported as a .json the bot reads back
// (📊 Báo cáo -> 📥 Nạp thay đổi). Every change carries the value it started from, so the bot can refuse one whose data moved on.
const E = D.edit;
const PEOPLE = new Map(((E && E.people) || []).map((p) => [p.id, p]));
const SKEY = E ? 'bao-cao:sua:' + E.guildId + ':' + E.at : '';
const CH = new Map();
const ckey = (op, game, war) => op + '|' + game + '|' + (war || '');
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || d); } catch { return JSON.parse(d); } };
if (E) for (const c of load(SKEY, '[]')) CH.set(ckey(c.op, c.game, c.war), c);
let exported = E ? load(SKEY + ':xuat', 'null') : null; // { at, sig } of the last export
let editing = false;
let lastText = '';
const HIST = []; // undo steps of this visit: [{ step: [[key, previous change|null]], text }]
const orig = {
  link: (r) => (E.ids && E.ids[r.name]) || null,
  cls: (r) => r.cls || '',
  uid: (r) => r.uid || '',
  note: (r) => (E.notes && E.notes[r.name]) || '',
};
const LABEL = { cls: 'phái', uid: 'ID game', note: 'ghi chú' };
const cur = (op, r) => { const c = CH.get(ckey(op, r.name)); return c ? c.to : orig[op](r); };
const changed = (r) => ['link', 'cls', 'uid', 'note'].some((op) => CH.has(ckey(op, r.name)));
const editable = (r) => Boolean(E && r.name && r.status !== 'Chỉ có Discord');
const sig = () => JSON.stringify([...CH.values()]);
function store() { try { localStorage.setItem(SKEY, sig()); } catch {} }
// one user action = one undo step
function apply(text, list) {
  const step = [];
  for (const c of list) {
    const k = ckey(c.op, c.game, c.war);
    step.push([k, CH.get(k) || null]);
    if ((c.from ?? '') === (c.to ?? '')) CH.delete(k); else CH.set(k, c);
  }
  HIST.push({ step, text });
  if (HIST.length > 300) HIST.shift();
  lastText = text;
  store();
  refresh();
}
function undo() {
  const s = HIST.pop();
  if (!s) return;
  for (const [k, prev] of s.step.reverse()) { if (prev) CH.set(k, prev); else CH.delete(k); }
  lastText = 'Đã hoàn tác: ' + s.text;
  store();
  refresh();
}
function refresh() { closePicker(); document.querySelectorAll('.tbl').forEach((t) => t._draw && t._draw()); drawBar(); }
const nameOfId = (id) => (id ? (PEOPLE.get(id) || {}).name || 'id ' + id : 'không ghép');
const YES = { true: 'đi', false: 'không đi' };
function describe(c) {
  if (c.op === 'link') return c.game + ': Discord ' + nameOfId(c.from) + ' → ' + nameOfId(c.to);
  if (c.op === 'cls') return c.game + ': phái ' + (c.from || '—') + ' → ' + (c.to || '—');
  if (c.op === 'uid') return c.game + ': ID game ' + (c.from || '—') + ' → ' + (c.to || '(xoá)');
  if (c.op === 'note') return c.game + ': ghi chú “' + (c.to || '(xoá)') + '”';
  if (c.op === 'attend') return c.game + ' · ' + c.label + ': ' + YES[c.from] + ' → ' + YES[c.to];
  return c.game;
}
// the row whose Discord account is "id" after the pending changes (another row may have taken it)
const holderOf = (id, except) => D.members.find((m) => editable(m) && m.name !== except && cur('link', m) === id);

// an editable cell: the value in a dashed box; a click turns it into an input / select in place
function cellEdit(r, op) {
  const v = cur(op, r);
  const isNew = CH.has(ckey(op, r.name));
  if (!editing || !editable(r)) return isNew ? h('span', { class: 'new' }, v || '(xoá)') : v;
  return h('button', { type: 'button', class: 'cell' + (isNew ? ' new' : ''), title: 'Bấm để sửa ' + LABEL[op], onclick: (e) => openInline(e.currentTarget, r, op) }, v || h('span', { class: 'ph' }, op === 'note' ? '+ ghi chú' : '+ thêm'));
}
function openInline(btn, r, op) {
  closePicker();
  const before = cur(op, r);
  let done = false;
  let field;
  const close = () => { if (done) return; done = true; refresh(); };
  const commit = (fromBlur) => {
    if (done) return;
    const v = String(field.value).trim();
    if (op === 'uid' && v && !/^\\d{5,20}$/.test(v)) {
      if (fromBlur) { lastText = '⚠️ ' + r.name + ': ID game “' + v + '” không hợp lệ (5–20 chữ số), chưa ghi.'; close(); return; }
      field.setCustomValidity('ID game là 5–20 chữ số'); field.reportValidity(); return;
    }
    done = true;
    if (v === before) { refresh(); return; }
    apply(r.name + ': ' + LABEL[op] + ' → ' + (v || '(xoá)'), [{ op, game: r.name, from: orig[op](r), to: v }]);
  };
  if (op === 'cls') {
    const names = [...new Set([...D.classes.map((c) => c.name), before].filter(Boolean))];
    field = h('select', { class: 'inl', 'aria-label': 'Phái của ' + r.name, onchange: () => commit(false), onblur: close, onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } } }, names.map((n) => h('option', { value: n, selected: n === before ? '' : null }, n)));
  } else {
    field = h('input', { class: 'inl', value: before, 'aria-label': LABEL[op] + ' của ' + r.name, maxlength: op === 'note' ? '300' : '20', inputmode: op === 'uid' ? 'numeric' : null, placeholder: op === 'uid' ? '5–20 chữ số' : 'Ghi chú…', autocomplete: 'off', oninput: () => field.setCustomValidity(''), onblur: () => commit(true),
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(false); } else if (e.key === 'Escape') { e.preventDefault(); close(); } } });
  }
  btn.replaceWith(field);
  field.focus();
  if (field.select) field.select();
}

// the Discord picker: search, namesakes first, who holds whom, keyboard (↑ ↓ Enter Esc)
const fold = (s) => String(s || '').normalize('NFD').replace(/\\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]/g, '');
let picker = null;
function closePicker() { if (picker) { picker.remove(); picker = null; } }
function openPicker(anchor, r) {
  closePicker();
  const now = cur('link', r);
  const key = fold(r.name);
  const near = (p) => { const a = fold(p.name), b = fold(p.username); if (a === key || b === key) return 0; return key.length > 2 && (a.includes(key) || b.includes(key) || (a.length > 2 && key.includes(a))) ? 1 : 2; };
  const score = (p) => { const n = near(p); return n < 2 ? n : holderOf(p.id, r.name) ? 3 : 2; };
  const all = [...PEOPLE.values()];
  const q = h('input', { class: 'inl', placeholder: 'Tìm tên Discord…', 'aria-label': 'Tìm tên Discord', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pk-list' });
  const list = h('div', { class: 'pk-list', id: 'pk-list', role: 'listbox' });
  let items = [];
  let act = now ? 1 : 0;
  const choose = (id) => {
    closePicker();
    if (id === now) return;
    const other = id && holderOf(id, r.name);
    const ch = [{ op: 'link', game: r.name, from: orig.link(r), to: id }];
    if (other) ch.unshift({ op: 'link', game: other.name, from: orig.link(other), to: null });
    apply(r.name + ': Discord → ' + nameOfId(id) + (other ? ' (bỏ ghép ' + other.name + ')' : ''), ch);
  };
  const draw = () => {
    const t = fold(q.value);
    const found = all.filter((p) => !t || fold(p.name).includes(t) || fold(p.username).includes(t)).sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name, 'vi')).slice(0, 60);
    items = [...(now && !t ? [{ id: null }] : []), ...found];
    act = Math.max(0, Math.min(act, items.length - 1));
    list.replaceChildren(...(items.length ? items.map((p, i) => {
      const holder = p.id && holderOf(p.id, r.name);
      const tag = !p.id ? null : p.id === now ? h('em', { class: 'ok' }, '✓ đang ghép') : holder ? h('em', { class: 'warn' }, 'đang ghép ' + holder.name) : near(p) === 0 ? h('em', { class: 'info' }, 'trùng tên') : near(p) === 1 ? h('em', { class: 'info' }, 'tên gần giống') : h('em', { class: 'dim' }, 'trống');
      return h('div', { class: 'pk-item' + (i === act ? ' act' : ''), role: 'option', 'aria-selected': String(i === act), onmousemove: () => { if (act !== i) { act = i; draw(); } }, onmousedown: (e) => { e.preventDefault(); choose(p.id); } },
        p.id ? [h('span', { class: 'pk-n' }, h('b', null, p.name), p.username && p.username !== p.name ? h('small', null, '@' + p.username) : null), tag] : [h('span', { class: 'pk-n' }, h('b', { class: 'bad' }, '✕ Bỏ ghép'), h('small', null, 'không ghép ai với ' + r.name))]);
    }) : [h('div', { class: 'empty' }, 'Không thấy ai tên “' + q.value + '”.')]));
    const a = list.children[act];
    if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' });
  };
  q.addEventListener('input', () => { act = 0; draw(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); act = Math.min(items.length - 1, act + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); act = Math.max(0, act - 1); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[act]) choose(items[act].id); }
    else if (e.key === 'Escape') { e.preventDefault(); closePicker(); anchor.focus(); }
  });
  const box = h('div', { class: 'picker', role: 'dialog', 'aria-label': 'Chọn Discord cho ' + r.name }, h('div', { class: 'pk-head' }, 'Discord của ', h('b', null, r.name)), q, list, h('div', { class: 'pk-foot' }, '↑ ↓ chọn · Enter ghép · Esc đóng'));
  document.body.append(box);
  picker = box;
  draw();
  const rc = anchor.getBoundingClientRect();
  const hgt = box.offsetHeight;
  box.style.left = Math.max(8, Math.min(rc.left, innerWidth - box.offsetWidth - 8)) + 'px';
  box.style.top = (rc.bottom + 6 + hgt > innerHeight - 8 ? Math.max(8, rc.top - 6 - hgt) : rc.bottom + 6) + 'px';
  q.focus();
}
document.addEventListener('mousedown', (e) => { if (picker && !picker.contains(e.target)) closePicker(); });
document.addEventListener('scroll', (e) => { if (picker && !picker.contains(e.target)) closePicker(); }, true);

function modal(label, ...content) {
  const dlg = h('dialog', { 'aria-label': label });
  const close = () => { if (dlg.open) dlg.close(); };
  dlg.addEventListener('close', () => dlg.remove());
  dlg.append(...content.map((c) => (typeof c === 'function' ? c(close) : c)));
  document.body.append(dlg);
  dlg.showModal();
  return close;
}
function reviewChanges() {
  const list = h('div', { class: 'chlist' });
  const order = { link: 0, cls: 1, uid: 2, note: 3, attend: 4 };
  const draw = () => list.replaceChildren(...(CH.size ? [...CH.values()].sort((a, b) => a.game.localeCompare(b.game, 'vi') || order[a.op] - order[b.op]).map((c) => h('div', { class: 'li' }, h('span', null, describe(c)), h('button', { type: 'button', class: 'btn', style: 'margin-left:auto', onclick: () => { apply('bỏ “' + describe(c) + '”', [{ ...c, to: c.from }]); draw(); } }, '↩ Bỏ'))) : [h('div', { class: 'empty' }, 'Chưa có thay đổi nào.')]));
  draw();
  modal('Các thay đổi', (close) => h('form', { onsubmit: (e) => { e.preventDefault(); close(); } }, h('h2', null, 'Các thay đổi (' + CH.size + ')'), list,
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => { if (CH.size && confirm('Bỏ hết ' + CH.size + ' thay đổi?')) { apply('bỏ hết', [...CH.values()].map((c) => ({ ...c, to: c.from }))); draw(); } } }, 'Bỏ hết'), h('button', { type: 'submit', class: 'btn pri' }, 'Đóng'))));
}
// Saves a Blob as a file, then frees its object URL (40 s later: some mobile browsers read the URL lazily).
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 40000);
}

function exportChanges() {
  const file = { type: 'longlinh-thay-doi', v: 1, guildId: E.guildId, reportAt: E.at, exportedAt: new Date().toISOString(), changes: [...CH.values()] };
  download(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }), 'thay-doi-' + String(D.today).replace(/\\//g, '-') + '.json');
  exported = { at: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }), sig: sig() };
  try { localStorage.setItem(SKEY + ':xuat', JSON.stringify(exported)); } catch {}
  drawBar();
  modal('Đã tải file thay đổi', (close) => h('form', { onsubmit: (e) => { e.preventDefault(); close(); } }, h('h2', null, '📤 Đã tải ' + file.changes.length + ' thay đổi'), h('p', null, 'Trên Discord: bấm 📥 Nạp thay đổi ngay dưới tin nhắn báo cáo rồi chọn file vừa tải. Bot cho xem trước; bấm ✅ Áp dụng mới ghi.'), h('div', { class: 'acts' }, h('button', { type: 'submit', class: 'btn pri' }, 'OK'))));
}
let bar = null;
function drawBar() {
  if (!E) return;
  if (bar) bar.remove();
  bar = null;
  document.body.classList.toggle('editing', editing);
  const t = $('#editbtn');
  if (t) t.setAttribute('aria-pressed', String(editing));
  if (!editing && !CH.size) return;
  const out = CH.size && exported && exported.sig === sig();
  bar = h('div', { class: 'editbar', role: 'region', 'aria-label': 'Sửa dữ liệu' },
    h('b', null, '✏️ ' + CH.size + ' thay đổi'),
    CH.size ? h('span', { class: 'tag ' + (out ? 't-ok' : 't-warn') }, out ? 'đã xuất ' + exported.at : 'chưa xuất') : null,
    h('span', { class: 'last', title: lastText, 'aria-live': 'polite' }, lastText || (editing ? 'Bấm vào ô viền chấm để sửa · bấm dòng Discord để ghép' : '')),
    h('button', { type: 'button', class: 'btn', disabled: HIST.length ? null : '', title: 'Ctrl+Z', onclick: undo }, '↩ Hoàn tác'),
    h('button', { type: 'button', class: 'btn', onclick: reviewChanges }, 'Xem lại'),
    h('button', { type: 'button', class: 'btn pri', disabled: CH.size ? null : '', onclick: exportChanges }, '📤 Xuất thay đổi'),
    editing ? h('button', { type: 'button', class: 'btn', onclick: () => { editing = false; refresh(); } }, 'Xong') : h('button', { type: 'button', class: 'btn', onclick: () => { editing = true; refresh(); } }, 'Sửa tiếp'));
  document.body.append(bar);
}
const perWar = D.wars.map((w, i) => ({ w, went: D.matrix.filter((r) => r.marks[i] === 'V').length, could: D.matrix.filter((r) => r.marks[i] !== '–').length }));

// ---------- motion (ecc:motion-foundations, in plain JS): tokens, a reduced-motion / low-end gate, transform + opacity only.
// Every animation uses fill:'backwards' (or sets the final value itself), so a skipped or failed one leaves the page fully shown.
const MT = { d: { instant: 80, fast: 180, normal: 350, slow: 600 }, e: { smooth: 'cubic-bezier(.22,1,.36,1)', sharp: 'cubic-bezier(.4,0,.2,1)' }, dist: { sm: 8, md: 16 } };
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const lowEnd = () => typeof navigator !== 'undefined' && navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4;
const shouldAnimate = (essential = false) => !reduced() && (essential || !lowEnd());
function enter(el, { delay = 0, y = MT.dist.sm, dur = MT.d.normal, essential = false } = {}) {
  if (!el || !el.animate) return;
  if (reduced()) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, fill: 'backwards' }); return; }
  if (!shouldAnimate(essential)) return;
  el.animate([{ opacity: 0, transform: 'translateY(' + y + 'px)' }, { opacity: 1, transform: 'none' }], { duration: dur, delay, easing: MT.e.smooth, fill: 'backwards' });
}
// bars and meters grow from their start edge (scale, never width / height)
function grow(el, axis, delay = 0) {
  if (!el || !el.animate || !shouldAnimate()) return;
  const from = axis === 'y' ? 'scaleY(0)' : 'scaleX(0)';
  el.animate([{ transform: from }, { transform: 'none' }], { duration: MT.d.slow, delay, easing: MT.e.smooth, fill: 'backwards' });
}
// a KPI figure counts up to its value ("38", "44%"); the real text is restored at the end whatever happens
function countUp(node, delay = 0) {
  const t = node && node.firstChild;
  if (!t || t.nodeType !== 3 || !shouldAnimate()) return;
  const final = t.textContent;
  const m = /^(\\d+)(%?)$/.exec(final.trim());
  if (!m) return;
  const target = Number(m[1]);
  if (target < 2) return;
  const start = performance.now() + delay;
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  t.textContent = '0' + m[2];
  const step = (now) => {
    const k = Math.min(1, Math.max(0, (now - start) / MT.d.slow));
    t.textContent = (k >= 1 ? target : Math.round(target * ease(k))) + m[2];
    if (k < 1) requestAnimationFrame(step); else t.textContent = final;
  };
  requestAnimationFrame(step);
  setTimeout(() => { t.textContent = final; }, delay + MT.d.slow + 400); // a background tab pauses rAF: never leave a wrong number
}
// what a view does when it appears
function animateView(id) {
  const main = $('#main');
  [...main.children].forEach((el, i) => enter(el, { delay: i * 50, essential: true }));
  if (id === 'tong-quan') {
    main.querySelectorAll('.kpi').forEach((k, i) => { countUp(k.querySelector('.n'), 80 + i * 60); if (shouldAnimate()) setTimeout(() => k.classList.add('glow'), 120 + i * 60); });
    main.querySelectorAll('.meter i').forEach((b, i) => grow(b, 'x', 150 + i * 30));
    main.querySelectorAll('.bar .t u, .bar .t i').forEach((b, i) => grow(b, 'x', 200 + i * 25));
    main.querySelectorAll('.trend b').forEach((b, i) => grow(b, 'y', 250 + i * 80));
    main.querySelectorAll('.todo details').forEach((d, i) => enter(d, { delay: 120 + i * 50 }));
  }
  if (id === 'tuan-nay') main.querySelectorAll('.li').forEach((li, i) => i < 30 && enter(li, { delay: 100 + i * 15, y: 4, dur: MT.d.fast + 100 }));
  [...main.querySelectorAll('tbody tr')].slice(0, 20).forEach((tr, i) => enter(tr, { delay: 100 + i * 18, y: 4, dur: MT.d.fast + 100 }));
}
// opening a "Cần xử lý" group: its content slides in (the height itself jumps: no layout animation)
document.addEventListener('toggle', (e) => { if (e.target.matches && e.target.matches('.todo details') && e.target.open) enter(e.target.querySelector('.body'), { y: 4, dur: MT.d.normal }); }, true);

// ---------- views ----------
const VIEWS = [
  ['tong-quan', '◧', 'Tổng quan', null, overview],
  ['thanh-vien', '☰', 'Thành viên', D.members.length, membersView],
  ['tuan-nay', '⚔', 'Tuần này', W.join.length, weekView],
  ['chuyen-can', '▦', 'Chuyên cần', D.wars.length, attendanceView],
  ['su-kien', '✦', 'Sự kiện', D.events.length, eventsView],
].filter((v) => v[0] !== 'su-kien' || D.events.length);
function go(id) {
  const v = VIEWS.find((x) => x[0] === id) || VIEWS[0];
  $('#nav').replaceChildren(...VIEWS.map((x) => h('button', { type: 'button', 'aria-current': x === v ? 'page' : null, onclick: () => { location.hash = x[0]; } }, h('i', null, x[1]), x[2], x[3] != null ? h('small', null, x[3]) : null)));
  $('#main').replaceChildren(...v[4]());
  window.scrollTo(0, 0);
  const cur = $('#nav button[aria-current=page]');
  if (cur && shouldAnimate()) cur.classList.add('sweep');
  animateView(v[0]);
}
window.addEventListener('hashchange', () => go(location.hash.slice(1)));

function head(title, sub) { return h('div', { class: 'head' }, h('h1', null, title), sub ? h('p', null, sub) : null); }
function kpi(n, of, label, hint, meter) { return h('div', { class: 'panel kpi' }, h('div', { class: 'n' }, n, of != null ? h('small', null, ' / ' + of) : null), h('div', { class: 'l' }, label), meter || null, hint || null); }
const meter = (parts) => h('div', { class: 'meter' }, parts.map(([v, c]) => h('i', { style: 'width:' + v + '%;background:' + c })));
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function overview() {
  const total = D.week.length;
  const answered = W.join.length + W.absent.length + W.none.length;
  const wk = D.week.length ? h('div', { class: 'grid kpis' },
    kpi(W.join.length, total, 'tham gia trận tuần này', h('div', { class: 'hint ' + (pct(W.join.length, total) >= 60 ? 'good' : 'warn') }, pct(W.join.length, total) + '% thành viên'), meter([[pct(W.join.length, answered), 'var(--ok)'], [pct(W.absent.length, answered), 'var(--bad)'], [pct(W.none.length, answered), '#e3a008']])),
    kpi(NO_ROLE ? '—' : W.none.length, null, 'chưa báo danh', h('div', { class: 'hint warn' }, NO_ROLE ? 'Chưa đặt role thành viên' : W.none.length ? 'Nhắc ở 👥 Chưa đăng ký' : 'Đủ cả'), null),
    kpi(official.length, T.officialCap || 60, 'chính thức', h('div', { class: 'hint ' + (official.length >= (T.official || 50) ? 'good' : 'bad') }, official.length >= (T.official || 50) ? 'Đạt mục tiêu ' + (T.official || 50) : 'Dưới mục tiêu ' + (T.official || 50) + ', nên tuyển'), meter([[pct(official.length, T.officialCap || 60), 'var(--info)']])),
    kpi(apprentice.length, T.apprenticeCap || 20, 'học việc', null, meter([[pct(apprentice.length, T.apprenticeCap || 20), '#8a8f98']])),
    kpi(perWar.length ? Math.round(perWar.reduce((s, x) => s + pct(x.went, x.could), 0) / perWar.length) + '%' : '—', null, 'đi đánh trung bình ' + perWar.length + ' trận', null, null)
  ) : null;
  const todo = h('div', { class: 'panel' }, h('h2', null, 'Cần xử lý'), h('div', { class: 'todo' },
    group('Chưa báo danh trận tuần này', NO_ROLE ? '—' : W.none.length, 't-warn', NO_ROLE ? 'Chưa đặt role thành viên trong /setup nên không đếm được.' : 'Thành viên có role mà chưa bấm Tham gia hay Vắng.', W.none.map((r) => chip(r.name, r.cls))),
    group('Hay vắng gần đây', unreliable.length, 't-bad', 'Vắng hoặc không đi ít nhất 2 trong 4 trận gần nhất.', unreliable.map((a) => chip(a.name, a.cls, a.went + '/' + a.could))),
    group('Off game lâu', off.length, 't-bad', 'Online lần cuối từ ' + OFF + ' ngày trở lên (theo danh sách game mới nhất).', off.map((m) => chip(m.name, m.cls, m.off + ' ngày'))),
    group('Chưa ghép tên game ↔ Discord', unlinked.length, 't-warn', 'Ghép ở 🎮 Thành viên game → 🔗 Ghép tên.', unlinked.map((m) => chip(m.name || m.discord, m.cls, m.status === 'Chỉ có Discord' ? 'chỉ Discord' : 'chưa có tên game'))),
    group('Mới vào / quay lại', fresh.length, 't-info', 'Vào bang trong 7 ngày, hoặc quay lại trong 30 ngày.', fresh.map((m) => chip(m.name, m.cls, m.days ? m.days + ' ngày' : '')))
  ));
  return [head('Tổng quan', D.week.length ? 'Trận tuần này và sức khoẻ của bang' : 'Sức khoẻ của bang'), wk, h('div', { class: 'grid two', style: 'margin-top:14px' }, todo, h('div', { class: 'grid' }, classPanel(), trendPanel()))];
}
function group(title, n, tone, why, items) {
  const d = h('details', { open: n > 0 && n <= 12 ? '' : null }, h('summary', null, title, h('span', { class: 'c tag ' + (n ? tone : 't-mute') }, n)), h('div', { class: 'body' }, h('div', { class: 'why' }, why), n ? items : h('span', { class: 'why' }, 'Không có ai.')));
  return d;
}
function classPanel() {
  const names = [...new Set([...D.classes.map((c) => c.name), ...inGame.map((m) => m.cls)])].filter(Boolean);
  const rows = names.map((c) => ({ c, roster: inGame.filter((m) => m.cls === c).length, join: W.join.filter((r) => r.cls === c).length })).filter((r) => r.roster || r.join).sort((a, b) => b.roster - a.roster);
  const max = Math.max(1, ...rows.map((r) => r.roster));
  const parties = Math.ceil(W.join.length / 6);
  const needs = (T.needs || []).map((c) => { const n = W.join.filter((r) => r.cls === c).length; return h('div', { class: 'hint ' + (n >= parties ? 'good' : 'bad') }, c + ': ' + n + ' người cho ' + parties + ' PT' + (n >= parties ? '' : ', thiếu ' + (parties - n))); });
  return h('div', { class: 'panel' }, h('h2', null, 'Cơ cấu phái'), h('div', { class: 'bars' }, rows.map((r) => h('div', { class: 'bar' }, h('span', { class: 'nm' }, icon(r.c), r.c), h('div', { class: 't' }, h('u', { style: 'width:' + (r.roster / max) * 100 + '%;background:' + colorOf(r.c) }), h('i', { style: 'width:' + (r.join / max) * 100 + '%;background:' + colorOf(r.c) })), h('span', { class: 'v' }, r.join + ' / ' + r.roster)))),
    h('div', { class: 'legend' }, h('span', null, h('i', { style: 'background:var(--mute)' }), 'đi tuần này'), h('span', null, h('i', { style: 'background:var(--mute);opacity:.35' }), 'trong bang')), D.week.length ? h('div', { style: 'margin-top:8px' }, needs) : null);
}
function trendPanel() {
  if (!perWar.length) return null;
  const max = Math.max(1, ...perWar.map((x) => x.could));
  return h('div', { class: 'panel' }, h('h2', null, 'Số người đi ' + perWar.length + ' trận gần nhất'), h('div', { class: 'trend' }, perWar.map((x) => h('div', { title: x.w + ': ' + x.went + '/' + x.could + ' người' }, h('em', null, x.went), h('b', { style: 'height:' + (x.went / max) * 100 + '%' }), h('span', null, x.w)))));
}

// a sortable, searchable table: cols = [[label, (row) => value for sort / search, (row) => cell node|text, cls]]
function table(rows, cols, opts = {}) {
  const st = { q: '', sort: opts.sort ?? null, dir: opts.dir ?? 1, filter: null };
  const body = h('tbody'); const thead = h('thead'); const count = h('span', { class: 'count' });
  const draw = () => {
    const q = st.q.trim().toLowerCase();
    let list = rows.filter((r) => (!q || cols.some((c) => String(c[1](r) ?? '').toLowerCase().includes(q))) && (!st.filter || st.filter(r)));
    if (st.sort !== null) { const f = cols[st.sort][1]; list = [...list].sort((a, b) => { const x = f(a), y = f(b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'vi'); return c * st.dir; }); }
    thead.replaceChildren(h('tr', null, cols.map((c, i) => h('th', { class: c[3] && c[3].startsWith('num') ? 'num' : c[3] && c[3].includes('wk') ? 'wk' : null, 'data-dir': st.sort === i ? (st.dir > 0 ? '▲' : '▼') : null, onclick: () => { st.dir = st.sort === i ? -st.dir : 1; st.sort = i; draw(); } }, c[0]))));
    body.replaceChildren(...(list.length ? list.map((r) => h('tr', { class: opts.rowClass ? opts.rowClass(r) : null, 'data-name': opts.rowName ? r.name : null }, cols.map((c) => { const v = c[2](r); return h('td', { class: c[3] || null }, v); }))) : [h('tr', null, h('td', { class: 'empty', colspan: cols.length }, 'Không có dòng nào khớp.'))]));
    count.textContent = list.length === rows.length ? rows.length + ' dòng' : list.length + ' / ' + rows.length + ' dòng';
    st.last = list;
  };
  const csv = () => { const esc = (v) => { v = String(v ?? ''); return /[",\\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; const text = '\\ufeff' + [cols.map((c) => c[0]), ...st.last.map((r) => cols.map((c) => c[1](r)))].map((r) => r.map(esc).join(',')).join('\\r\\n'); download(new Blob([text], { type: 'text/csv' }), (opts.file || 'bang') + '.csv'); };
  const tools = h('div', { class: 'tools' }, h('input', { type: 'search', id: 'tim-' + (opts.file || 'bang'), name: 'tim', placeholder: 'Tìm tên…', 'aria-label': 'Tìm', oninput: (e) => { st.q = e.target.value; draw(); } }), opts.filters ? segs(opts.filters, (f) => { st.filter = f; draw(); }) : null, count, h('button', { type: 'button', onclick: csv }, 'Tải .csv'));
  draw();
  const keys = opts.keys ? h('div', { class: 'keys' }, 'Chuyên cần (cũ → mới):', [['V', 'đi'], ['X', 'vắng'], ['N', 'đăng ký mà không đi'], ['E', 'không trả lời'], ['D', 'chưa vào bang']].map(([k, label]) => h('span', null, h('span', { class: 'strip' }, h('i', { class: k })), label))) : null;
  const box = h('div', { class: 'tbl' }, h('table', null, thead, body));
  box._draw = draw;
  return [tools, keys, box];
}
function segs(list, on) {
  const wrap = h('div', { class: 'seg', role: 'group' });
  const draw = (cur) => wrap.replaceChildren(...list.map(([label, f], i) => h('button', { type: 'button', 'aria-pressed': String(i === cur), onclick: () => { draw(i); on(f); } }, label)));
  draw(0);
  return wrap;
}
const tone = (s) => (/^✅|^Đang ở bang/.test(s) ? 't-ok' : /^❌/.test(s) ? 't-bad' : /^(⏳|⚠️|Chỉ có Discord|Chưa có tên game)/.test(s) ? 't-warn' : /^(Mới vào|Quay lại|🆕)/.test(s) ? 't-info' : 't-mute');
const tg = (s) => (s ? h('span', { class: 'tag ' + tone(s) }, s) : '');
const MEAN = { V: 'đi', X: 'vắng', '!': 'đăng ký mà không đi', '–': 'chưa vào bang', '': 'không trả lời' };
const strip = (marks) => h('span', { class: 'strip' }, marks.map((m, i) => h('i', { class: MK[m] || 'E', title: (D.wars[i] || '') + ': ' + MEAN[m] })));

// the name cell: name, then "Discord: X · Admin ghép" (or "chưa ghép Discord"), then the old name
function memberCell(r) {
  if (editable(r)) {
    const id = cur('link', r);
    const moved = CH.has(ckey('link', r.name));
    const name = id ? (PEOPLE.get(id) || {}).name || r.discord || 'id ' + id : '';
    const line = id ? ['Discord ', h('b', null, name), moved ? h('span', { class: 'new' }, ' · sẽ ghép tay') : r.link ? ' · ' + r.link : ''] : [moved ? h('span', { class: 'new' }, 'sẽ bỏ ghép Discord') : 'chưa ghép Discord'];
    const sub = editing
      ? h('button', { type: 'button', class: 'linkbtn' + (id ? '' : ' none'), title: 'Đổi Discord ghép với ' + r.name, onclick: (e) => openPicker(e.currentTarget, r) }, ...line, h('i', null, '▾'))
      : h('small', { class: id ? null : moved ? 'new' : 'warn' }, ...line, r.old ? ' · tên cũ ' + r.old : '');
    return h('div', { class: 'who' }, icon(cur('cls', r)), h('div', null, r.name, sub));
  }
  const c = r.cls;
  const tip = [r.discord ? 'Discord: ' + r.discord : 'Chưa ghép Discord', r.link, r.old ? 'Tên cũ: ' + r.old : ''].filter(Boolean).join(' · ');
  const sub = r.discord ? h('small', { title: tip }, 'Discord ', h('b', null, r.discord), r.link ? ' · ' + r.link : '', r.old ? ' · tên cũ ' + r.old : '') : h('small', { class: 'warn' }, 'chưa ghép Discord', r.old ? ' · tên cũ ' + r.old : '');
  return h('div', { class: 'who' }, icon(c), h('div', null, r.name || r.discord || '—', sub));
}
function membersView() {
  const attBy = new Map(att.map((a) => [a.name, a]));
  const rows = D.members.map((m) => ({ ...m, a: attBy.get(m.name), off: daysSince(m.seen) }));
  return [head('Thành viên', inGame.length + ' trong game · ' + official.length + ' chính thức · ' + apprentice.length + ' học việc'), ...table(rows, [
    ['Tên game', (r) => r.name + ' ' + (r.discord || '') + ' ' + (r.old || ''), (r) => memberCell(r), 'nm'],
    ['Phái', (r) => (editable(r) ? cur('cls', r) : r.cls), (r) => (editable(r) ? cellEdit(r, 'cls') : r.cls)],
    ['Chức vụ', (r) => r.rank, (r) => r.rank],
    ['Trạng thái', (r) => r.status, (r) => (r.status === 'Đang ở bang' ? h('span', { class: 'dim' }, 'Đang ở bang') : tg(r.status))],
    ['Online', (r) => (r.off ?? 9999), (r) => (r.seen ? h('span', { class: r.off >= OFF ? 'bad' : '' }, r.off === 0 ? 'hôm nay' : r.off != null ? r.off + ' ngày trước' : r.seen) : ''), 'num'],
    ['Trong bang', (r) => Number(r.days) || 0, (r) => (r.days ? r.days + ' ngày' : ''), 'num'],
    ['Chuyên cần', (r) => (r.a && r.a.rate != null ? r.a.rate : -1), (r) => (r.a && r.a.could ? h('span', { class: 'who' }, strip(r.a.marks), h('small', null, r.a.went + '/' + r.a.could)) : '')],
    ['Vai trò', (r) => r.role, (r) => r.role],
    ['Tuyến Khiên', (r) => r.tk, (r) => r.tk],
    ...(E ? [['Ghi chú', (r) => (editable(r) ? cur('note', r) : ''), (r) => (editable(r) ? cellEdit(r, 'note') : '')]] : []),
    ['ID game', (r) => (editable(r) ? cur('uid', r) : r.uid), (r) => (editable(r) ? cellEdit(r, 'uid') : r.uid), 'num dim'],
  ], { file: 'thanh-vien', keys: true, rowClass: (r) => (editable(r) && changed(r) ? 'chg' : null), filters: [['Tất cả', null], ...(E ? [['Đã sửa', (r) => editable(r) && changed(r)]] : []), ['Chính thức', (r) => r.status !== 'Chỉ có Discord' && !APPRENTICE.test(r.rank || '')], ['Học việc', (r) => APPRENTICE.test(r.rank || '')], ['Off lâu', (r) => r.off >= OFF], ['Chưa ghép', (r) => r.status === 'Chỉ có Discord' || r.status === 'Chưa có tên game']] })];
}

function weekView() {
  if (!D.week.length) return [head('Tuần này'), h('div', { class: 'panel empty' }, 'Chưa có trận nào.')];
  const col = (title, list, toneCls, by) => h('div', { class: 'panel' }, h('h2', null, title, ' ', h('span', { class: 'tag ' + toneCls }, list.length)), h('div', { class: 'list' }, list.length ? list.map((r) => h('div', { class: 'li' }, icon(r.cls), h('span', null, r.name), h('span', { class: 'r' }, by(r)))) : h('div', { class: 'empty' }, 'Không có ai.')));
  const byClass = (a, b) => String(a.cls).localeCompare(String(b.cls), 'vi') || String(a.name).localeCompare(String(b.name), 'vi');
  return [head('Trận tuần này', W.join.length + ' tham gia · ' + W.absent.length + ' vắng · ' + (NO_ROLE ? '—' : W.none.length) + ' chưa báo'), h('div', { class: 'cols3' },
    col('Tham gia', [...W.join].sort(byClass), 't-ok', (r) => [r.cls, r.role].filter(Boolean).join(' · ')),
    col('Vắng', W.absent, 't-bad', (r) => r.cls || ''),
    NO_ROLE ? h('div', { class: 'panel' }, h('h2', null, 'Chưa báo danh'), h('div', { class: 'why' }, 'Chưa đặt role thành viên trong /setup nên không đếm được.')) : col('Chưa báo danh', W.none, 't-warn', (r) => r.cls || ''))];
}

function attendanceView() {
  if (!D.wars.length) return [head('Chuyên cần'), h('div', { class: 'panel empty' }, 'Chưa có trận nào kết thúc.')];
  // one column per war, labelled with its weekday; a line marks where a new week starts (a week may have two wars)
  const warKey = (i) => (E && E.warKeys ? E.warKeys[i] : null);
  const came = (r, i) => { const c = CH.get(ckey('attend', r.name, warKey(i))); return c ? c.to : r.marks[i] === 'V'; };
  // the mark after the pending changes: "came" shows V, "did not come" after a V shows "!"
  const mark = (r, i) => { const c = warKey(i) && CH.get(ckey('attend', r.name, warKey(i))); return !c ? r.marks[i] : c.to ? 'V' : r.marks[i] === 'V' ? '!' : r.marks[i]; };
  const markCell = (r, i) => {
    const m = mark(r, i);
    if (!editing || !warKey(i) || m === '–') return m || '·';
    return h('button', { type: 'button', class: 'mk', title: D.wars[i] + ': bấm để đổi đi / không đi', onclick: () => apply(r.name + ' · ' + D.wars[i] + ': ' + YES[came(r, i)] + ' → ' + YES[!came(r, i)], [{ op: 'attend', game: r.name, war: warKey(i), label: D.wars[i], from: r.marks[i] === 'V', to: !came(r, i) }]) }, m || '·');
  };
  const now = new Date();
  const wk = D.wars.map((col) => {
    const [dm, round] = col.split(' ');
    const [d, m] = dm.split('/').map(Number);
    const y = now.getFullYear() - (m > now.getMonth() + 1 ? 1 : 0);
    const day = new Date(Date.UTC(y, m - 1, d));
    const dow = day.getUTCDay();
    return { label: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][dow] + ' ' + dm + (round ? ' · ' + round : ''), monday: day.getTime() - ((dow + 6) % 7) * 864e5 };
  });
  wk.forEach((w, i) => { w.first = i > 0 && w.monday !== wk[i - 1].monday; });
  const cols = [
    ['Tên game', (r) => r.name, (r) => who(r.name, '', r.cls), 'nm'],
    ['Tỉ lệ đi', (r) => (r.rate ?? -1), (r) => (r.rate == null ? '' : h('span', { class: r.rate >= 0.75 ? 'good' : r.rate < 0.5 ? 'bad' : 'warn' }, Math.round(r.rate * 100) + '%')), 'num'],
    ['Đi', (r) => r.went, (r) => r.went + '/' + r.could, 'num'],
    ...wk.map((w, i) => [w.label, (r) => mark(r, i), (r) => markCell(r, i), 'm' + (w.first ? ' wk' : '')]),
    ['', () => '', () => '', 'fill'],
  ];
  const [tools, , wrap] = table(att, cols, { file: 'chuyen-can', sort: 1, dir: 1, rowName: true, filters: [['Tất cả', null], ...(E ? [['Đã sửa', (r) => [...CH.values()].some((c) => c.op === 'attend' && c.game === r.name)]] : []), ['Hay vắng', (r) => unreliable.includes(r)], ['Đi đủ', (r) => r.could > 0 && r.went === r.could]] });
  // colour the war cells after each draw
  const paint = () => wrap.querySelectorAll('tbody tr').forEach((tr) => [...tr.querySelectorAll('td.m')].forEach((td, i) => { td.classList.remove('V', 'X', 'N', 'D', 'chg'); if (MK[td.textContent]) td.classList.add(MK[td.textContent]); if (E && tr.dataset.name && CH.has(ckey('attend', tr.dataset.name, warKey(i)))) td.classList.add('chg'); }));
  new MutationObserver(paint).observe(wrap, { childList: true, subtree: true }); paint();
  return [head('Chuyên cần', D.wars.length + ' lượt gần nhất (L1, L2 = lượt trong cùng tối). V đi, X báo vắng, ! đăng ký mà không đi, · không báo không đi, – chưa vào bang'), tools, wrap];
}

function eventsView() {
  return [head('Sự kiện', 'Trả lời của thành viên, 30 ngày gần đây và sắp tới'), ...table(D.events, [
    ['Sự kiện', (r) => r.event, (r) => r.event, 'nm'], ['Ngày', (r) => r.date, (r) => r.date], ['Trạng thái', (r) => r.status, (r) => r.status], ['Thành viên', (r) => r.name, (r) => who(r.name, '', r.cls)], ['Trả lời', (r) => r.answer, (r) => tg(r.answer)],
  ], { file: 'su-kien' })];
}

// ---------- theme: Neon (default) / Tối / Sáng, remembered in this browser ----------
const THEMES = [['neon', 'Neon'], ['dark', 'Tối'], ['light', 'Sáng']];
const setTheme = (t) => { document.documentElement.dataset.theme = t; try { localStorage.setItem('bao-cao:theme', t); } catch {} $('#themes').replaceChildren(...THEMES.map(([k, label]) => h('button', { type: 'button', 'aria-pressed': String(k === t), onclick: () => setTheme(k) }, label))); };
let saved = 'neon';
try { saved = localStorage.getItem('bao-cao:theme') || 'neon'; } catch {}
setTheme(THEMES.some(([k]) => k === saved) ? saved : 'neon');
$('#tcycle').addEventListener('click', () => { const i = THEMES.findIndex(([k]) => k === document.documentElement.dataset.theme); setTheme(THEMES[(i + 1) % THEMES.length][0]); });
if (E) {
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing && !document.querySelector('dialog[open]')) { e.preventDefault(); undo(); }
  });
  $('#editslot').append(h('button', { type: 'button', id: 'editbtn', class: 'editbtn', 'aria-pressed': 'false', onclick: () => { editing = !editing; if (editing && !/^(thanh-vien|chuyen-can)$/.test(location.hash.slice(1))) location.hash = 'thanh-vien'; refresh(); } }, h('i', null, '✎'), 'Sửa dữ liệu'));
}
go(location.hash.slice(1));
drawBar();
}
</script>
</body>
</html>
`;
}

module.exports = { buildReportHtml, reportData, readTabs, resolveRow, colIndex };
