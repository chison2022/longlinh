// Helper for turning a screen recording of the in-game "Thành Viên" list into the roster .json (used by the dong-bo-video skill).
//   node scripts/roster-video.js latest [--dir <folder>]             videos not handled yet, oldest first (JSON)
//   node scripts/roster-video.js mark <video> <kind> [output] [--dir <folder>]
//                                                                     record a video as handled: kind roster | war | skip
//   node scripts/roster-video.js frames <video> <outDir>              cropped table frames (2 fps) + counter.jpg (the "57/60 · 14/20" bar)
//   node scripts/roster-video.js build <rows.txt> <out.json> [--prev <json>]
//                                                                     rows "STT|Tên|Chức vụ|Cấp|Phái|Lực chiến|Ngày|Trạng thái" -> .json + diff
// The .json is the file scripts/import-game-roster.js (and the 🎮 Thành viên game upload) read; the per-class counts and the
// diff to the previous list are printed as JSON instead of being extra sheets.
// Handled videos are listed in <dir>/da-xu-ly.json, so a war video or a gameplay clip is not offered again. Before the first
// `mark`, a video counts as new when it is newer than the last thanh-vien-bang-*.json; that cut-off is kept in the ledger as `since`.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
require('dotenv').config({ quiet: true }); // ROSTER_VIDEO_DIR: the folder the recordings are saved to

const VIDEO_EXT = /\.(mp4|mkv|mov)$/i;
const ROSTER_FILE = /^thanh-vien-bang-(\d{4}-\d{2}-\d{2})\.json$/;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

// Folding for the diff only: accents, đ, spacing and case do not make a different person.
const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').replace(/\s+/g, ' ').trim().toLowerCase();

const LEDGER = 'da-xu-ly.json';
const KINDS = ['roster', 'war', 'skip'];

function readLedger(dir) {
  const file = path.join(dir, LEDGER);
  if (!fs.existsSync(file)) return null;
  const l = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  return { since: l.since || null, videos: l.videos || {} };
}

function lastRosterOf(files) {
  return files.filter((f) => ROSTER_FILE.test(f.name)).sort((a, b) => b.mtime - a.mtime)[0] || null;
}

function listDir(dir) {
  return fs.readdirSync(dir).map((name) => {
    const st = fs.statSync(path.join(dir, name));
    return { name, full: path.join(dir, name), mtime: st.mtime, size: st.size };
  });
}

function latest(dir) {
  const files = listDir(dir);
  const lastRoster = lastRosterOf(files);
  const ledger = readLedger(dir);
  const since = ledger ? (ledger.since && new Date(ledger.since)) : lastRoster && lastRoster.mtime;
  const done = ledger ? ledger.videos : {};
  const fresh = files
    .filter((f) => VIDEO_EXT.test(f.name) && !done[f.name] && (!since || f.mtime > since))
    .sort((a, b) => a.mtime - b.mtime);
  return {
    lastRoster: lastRoster && { file: lastRoster.full, at: lastRoster.mtime.toISOString() },
    ledger: ledger ? path.join(dir, LEDGER) : null,
    candidates: fresh.map((v) => ({ file: v.full, at: v.mtime.toISOString(), mb: Math.round(v.size / 1048576) })),
  };
}

function mark(dir, video, kind, output) {
  if (!KINDS.includes(kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`);
  const name = path.basename(video);
  if (!fs.existsSync(path.join(dir, name))) throw new Error(`no video ${name} in ${dir}`);
  let ledger = readLedger(dir);
  if (!ledger) {
    // first mark: keep today's cut-off, so the videos older than the last roster stay handled
    const lastRoster = lastRosterOf(listDir(dir));
    ledger = { since: lastRoster ? lastRoster.mtime.toISOString() : null, videos: {} };
  }
  ledger.videos[name] = { kind, ...(output ? { output: path.basename(output) } : {}), at: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, LEDGER), `${JSON.stringify(ledger, null, 1)}\n`);
  return { video: name, ...ledger.videos[name] };
}

function frames(video, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  // the table area of a 16:9 recording of the game window, and the member counter bar below it
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', 'fps=2,crop=iw*0.83:ih*0.62:iw*0.125:ih*0.21', '-q:v', '3', path.join(outDir, 'f_%03d.jpg')]);
  const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video]).toString().trim());
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(Math.max(duration - 1, 0)), '-i', video, '-frames:v', '1', '-vf', 'crop=iw*0.45:ih*0.08:iw*0.10:ih*0.81', path.join(outDir, 'counter.jpg')]);
  const count = fs.readdirSync(outDir).filter((f) => /^f_\d+\.jpg$/.test(f)).length;
  console.log(JSON.stringify({ outDir, frames: count, duration }));
}

// A roster .json written by an earlier run -> the rows the diff works on.
function readPrev(file) {
  const got = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!got || !Array.isArray(got.members)) throw new Error(`${file}: không phải file danh sách`);
  return got.members.map((m) => ({ ten: String(m.name || ''), chucVu: String(m.rank || ''), phai: String(m.className || ''), ngay: Number(m.daysInGuild) || 0 }));
}

function prevFor(out) {
  const dir = path.dirname(out);
  const own = path.basename(out);
  const older = fs.readdirSync(dir).filter((f) => ROSTER_FILE.test(f) && f !== own && f < own).sort();
  return older.length ? path.join(dir, older[older.length - 1]) : null;
}

async function build(txt, out, prevPath) {
  const problems = [];
  const rows = [];
  fs.readFileSync(txt, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).forEach((l, i) => {
    if (!l.includes('|')) return problems.push(`d\u00F2ng ${i + 1} sai \u0111\u1ECBnh d\u1EA1ng`);
    const [stt, ten, chucVu, , phai, lc, ngay, tt] = l.split('|');
    // a cut name typed "..." is the game's "\u2026"
    rows.push({ stt: Number(stt), ten: String(ten || '').replace(/\s{2,}/g, ' ').trim().replace(/\s*\.{3}$/, '\u2026'), chucVu, phai, lc: Number(lc), ngay: Number(ngay), tt });
  });
  rows.forEach((r, i) => {
    if (r.stt !== i + 1) problems.push(`STT ${r.stt} ở dòng ${i + 1}`);
    if (!r.ten || !r.phai || !Number.isFinite(r.lc) || !Number.isFinite(r.ngay)) problems.push(`dòng ${i + 1} thiếu cột`);
  });

  const byClass = {};
  rows.forEach((r) => { (byClass[r.phai] ||= []).push(r); });
  const report = { file: out, rows: rows.length, hocViec: rows.filter((r) => fold(r.chucVu) === 'hoc viec').length, problems, byClass: Object.fromEntries(Object.entries(byClass).map(([k, v]) => [k, v.length])) };
  prevPath = prevPath || prevFor(out);
  if (prevPath) {
    const prev = readPrev(prevPath);
    const nowK = new Map(rows.map((r) => [fold(r.ten), r]));
    const prevK = new Map(prev.map((p) => [fold(p.ten), p]));
    const gone = prev.filter((p) => !nowK.has(fold(p.ten)));
    const added = rows.filter((r) => !prevK.has(fold(r.ten)));
    // a rename keeps the class, and the days in the guild keep counting (a newcomer starts again near 0)
    const renamed = [];
    for (const g of [...gone]) {
      const a = added.filter((x) => x.phai === g.phai && x.ngay >= g.ngay && x.ngay - g.ngay <= 30).sort((x, y) => x.ngay - y.ngay)[0];
      if (a) { renamed.push({ from: g.ten, to: a.ten, phai: a.phai }); gone.splice(gone.indexOf(g), 1); added.splice(added.indexOf(a), 1); }
    }
    const rank = rows.filter((r) => prevK.has(fold(r.ten)) && prevK.get(fold(r.ten)).chucVu !== r.chucVu).map((r) => ({ ten: r.ten, from: prevK.get(fold(r.ten)).chucVu, to: r.chucVu }));
    const spelling = rows.filter((r) => prevK.has(fold(r.ten)) && prevK.get(fold(r.ten)).ten !== r.ten).map((r) => ({ from: prevK.get(fold(r.ten)).ten, to: r.ten }));
    Object.assign(report, {
      prev: prevPath,
      prevRows: prev.length,
      added: added.map((a) => ({ ten: a.ten, phai: a.phai, ngay: a.ngay })),
      gone: gone.map((g) => ({ ten: g.ten, phai: g.phai, ngay: g.ngay })),
      renamed,
      rank,
      spelling,
    });
  }
  const day = (path.basename(out).match(ROSTER_FILE) || [])[1] || null;
  const file = {
    type: 'longlinh-danh-sach',
    v: 1,
    takenAt: new Date().toISOString(),
    members: rows.map((r) => ({ name: r.ten, rank: String(r.chucVu || '').trim(), className: String(r.phai || '').trim(), daysInGuild: r.ngay, status: String(r.tt || '').trim() })),
  };
  fs.writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  console.log(JSON.stringify({ ...report, day }, null, 1));
}

async function main() {
  const [cmd, a, b, c] = process.argv.slice(2).filter((x, i, all) => !x.startsWith('--') && !(all[i - 1] || '').startsWith('--'));
  const dir = arg('dir', process.env.ROSTER_VIDEO_DIR || 'videos');
  if (cmd === 'latest') return console.log(JSON.stringify(latest(dir), null, 1));
  if (cmd === 'mark' && a && b) return console.log(JSON.stringify(mark(dir, a, b, c)));
  if (cmd === 'frames' && a && b) return frames(a, b);
  if (cmd === 'build' && a && b) return build(a, b, arg('prev'));
  throw new Error('usage: roster-video.js latest [--dir <dir>] | mark <video> <roster|war|skip> [output] [--dir <dir>] | frames <video> <outDir> | build <rows.txt> <out.json> [--prev <json>]');
}

module.exports = { latest, mark, LEDGER };

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
