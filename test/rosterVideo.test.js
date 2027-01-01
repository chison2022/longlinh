// scripts/roster-video.js build: a cut name typed "..." becomes "…", a row without "|" is reported instead of thrown.
// latest / mark: which videos are still to handle, and the da-xu-ly.json ledger.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const gameRoster = require('../src/services/gameRosterService');
const defaults = require('../config/defaults');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'roster-video.js');

function build(lines, { prev = null, day = '2026-10-14' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'll-rv-'));
  try {
    const txt = path.join(dir, 'rows.txt');
    const out = path.join(dir, `thanh-vien-bang-${day}.json`);
    fs.writeFileSync(txt, lines.join('\n'));
    if (prev) fs.writeFileSync(path.join(dir, `thanh-vien-bang-${prev.day}.json`), JSON.stringify({ type: 'longlinh-danh-sach', v: 1, members: prev.members }));
    const report = JSON.parse(execFileSync(process.execPath, [SCRIPT, 'build', txt, out], { encoding: 'utf8' }));
    return { report, out, dir, file: JSON.parse(fs.readFileSync(out, 'utf8')) };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

describe('roster-video build', () => {
  it('a trailing "..." in a name is written as the cut "…"', () => {
    const { file, dir } = build(['1|Thiên Long Bá...|Bang Chúng|10|Thiết Y|100|5|Online', '2|Bình ...|Bang Chúng|10|Thiết Y|100|5|Online', '3|A.B|Bang Chúng|10|Thiết Y|100|5|Online']);
    try {
      assert.deepEqual(file.members.map((m) => m.name), ['Thiên Long Bá…', 'Bình…', 'A.B']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('the file the script writes is the one the bot imports, with the five fields filled in', () => {
    const { file, report, dir } = build(['1|An|Bang Chủ|10|tố vấn|100|149|5 giờ trước', '2|Bình|Bang Chúng|10|Thiết Y|100|3|Online']);
    try {
      assert.equal(report.day, '2026-10-14', 'the day in the file name is reported back');
      const back = gameRoster.parseRosterJson(JSON.stringify(file), defaults.classes);
      assert.deepEqual(
        back.members.map((x) => [x.name, x.rank, x.className, x.daysInGuild, x.status, x.offDays]),
        [['An', 'Bang Chủ', 'Tố Vấn', 149, '5 giờ trước', 0], ['Bình', 'Bang Chúng', 'Thiết Y', 3, 'Online', 0]],
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('with an earlier list in the folder, the report names who joined, left, was renamed and changed rank', () => {
    const prev = {
      day: '2026-10-07',
      members: [
        { name: 'An', rank: 'Bang Chúng', className: 'Tố Vấn', daysInGuild: 142, status: 'Online' },
        { name: 'Ra Đi', rank: 'Bang Chúng', className: 'Thiết Y', daysInGuild: 50, status: 'Online' },
        { name: 'Tên Cũ', rank: 'Bang Chúng', className: 'Cửu Lưu', daysInGuild: 20, status: 'Online' },
      ],
    };
    const { report, dir } = build([
      '1|An|Bang Chủ|10|Tố Vấn|100|149|Online',
      '2|Tên Mới|Bang Chúng|10|Cửu Lưu|100|27|Online',
      '3|Người Mới|Học Việc|10|Thiết Y|100|1|Online',
    ], { prev });
    try {
      assert.equal(report.prevRows, 3);
      assert.deepEqual(report.added.map((a) => a.ten), ['Người Mới']);
      assert.deepEqual(report.gone.map((g) => g.ten), ['Ra Đi']);
      assert.deepEqual(report.renamed.map((r) => [r.from, r.to]), [['Tên Cũ', 'Tên Mới']]);
      assert.deepEqual(report.rank.map((r) => [r.ten, r.from, r.to]), [['An', 'Bang Chúng', 'Bang Chủ']]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('a row without "|" is a reported problem ("dòng N sai định dạng"), not a crash', () => {
    const { report, dir } = build(['1|An|Bang Chúng|10|Thiết Y|100|5|Online', 'dòng hỏng không có gạch', '3|Bình|Bang Chúng|10|Thiết Y|100|5|Online']);
    try {
      assert.ok(report.problems.includes('dòng 2 sai định dạng'), JSON.stringify(report.problems));
      assert.equal(report.rows, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('roster-video latest / mark (the da-xu-ly.json ledger)', () => {
  const { latest, mark, LEDGER } = require(SCRIPT);
  let dir;
  const touch = (name, at) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, 'x');
    fs.utimesSync(f, new Date(at), new Date(at));
  };
  const names = () => latest(dir).candidates.map((c) => path.basename(c.file));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'll-rv-'));
    touch('old.mp4', '2026-11-01T10:00:00Z');
    touch('thanh-vien-bang-2026-11-10.json', '2026-11-10T10:00:00Z');
    touch('war.mp4', '2026-11-12T10:00:00Z');
    touch('roster.mp4', '2026-11-11T10:00:00Z');
    touch('notes.txt', '2026-11-13T10:00:00Z');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('without a ledger, offers the videos newer than the last roster, oldest first', () => {
    assert.deepEqual(names(), ['roster.mp4', 'war.mp4']);
    assert.equal(latest(dir).ledger, null);
  });

  it('a marked video is not offered again, even with no new roster file', () => {
    mark(dir, path.join(dir, 'war.mp4'), 'war');
    assert.deepEqual(names(), ['roster.mp4']);
    mark(dir, 'roster.mp4', 'roster', 'D:\\nthvideo\\thanh-vien-bang-2026-11-11.json');
    assert.deepEqual(names(), []);
    const l = JSON.parse(fs.readFileSync(path.join(dir, LEDGER), 'utf8'));
    assert.equal(l.since, '2026-11-10T10:00:00.000Z');
    assert.equal(l.videos['roster.mp4'].output, 'thanh-vien-bang-2026-11-11.json');
    assert.equal(l.videos['war.mp4'].kind, 'war');
  });

  it('keeps the first cut-off: a newer roster file does not hide unhandled videos', () => {
    mark(dir, 'war.mp4', 'skip');
    touch('thanh-vien-bang-2026-11-20.json', '2026-11-20T10:00:00Z');
    touch('new.mp4', '2026-11-21T10:00:00Z');
    assert.deepEqual(names(), ['roster.mp4', 'new.mp4']);
  });

  it('rejects an unknown kind or a video that is not in the folder', () => {
    assert.throws(() => mark(dir, 'war.mp4', 'gameplay'), /kind must be/);
    assert.throws(() => mark(dir, 'missing.mp4', 'skip'), /no video/);
    assert.equal(fs.existsSync(path.join(dir, LEDGER)), false);
  });
});
