const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { summarize, groupNamesByClass, UNKNOWN_CLASS, sameClass, classId } = require('../src/services/registrationService');

const reg = (id, status, className, displayName = `N${id}`) => ({ discordId: String(id), status, className, displayName });

describe('summarize', () => {
  const classes = ['A', 'B', 'C'];
  it('empty input', () => {
    assert.deepEqual(summarize([], classes), { join: 0, absent: 0, byClass: [] });
    assert.deepEqual(summarize([]), { join: 0, absent: 0, byClass: [] });
  });
  it('counts statuses and per-class joins; absent excluded from per-class', () => {
    const regs = [reg(1, 'join', 'B'), reg(2, 'join', 'B'), reg(3, 'absent', 'A'), reg(4, 'join', 'A'), reg(5, 'join', 'B')];
    assert.deepEqual(summarize(regs, classes), {
      join: 4,
      absent: 1,
      byClass: [
        { className: 'A', join: 1 },
        { className: 'B', join: 3 },
      ],
    });
  });
  it('classes not in config come after config classes in first-seen order; missing class => Chưa rõ', () => {
    const regs = [reg(1, 'join', 'Z'), reg(2, 'join', null), reg(3, 'join', 'C'), reg(4, 'join', 'Y'), reg(5, 'join', 'Z')];
    const s = summarize(regs, classes);
    assert.deepEqual(
      s.byClass.map((c) => [c.className, c.join]),
      [['C', 1], ['Z', 2], ['Chưa rõ', 1], ['Y', 1]]
    );
  });
  it('class only seen via absent registrations is not listed', () => {
    const s = summarize([reg(1, 'absent', 'X')], classes);
    assert.deepEqual(s.byClass, []);
    assert.equal(s.absent, 1);
  });
  it('totals equal the number of registrations for 80 regs', () => {
    const statuses = ['join', 'join', 'absent'];
    const regs = Array.from({ length: 80 }, (_, i) => reg(i, statuses[i % 3], classes[i % 4]));
    const s = summarize(regs, classes);
    assert.equal(s.join + s.absent, 80);
    const perClassTotal = s.byClass.reduce((n, c) => n + c.join, 0);
    assert.equal(perClassTotal, s.join);
  });
});

describe('groupNamesByClass', () => {
  it('groups names by class, absent skipped, config order first', () => {
    const regs = [
      reg(1, 'join', 'B', 'Bình'),
      reg(2, 'join', 'A', 'An'),
      reg(3, 'absent', 'A', 'Vắng Mặt'),
      reg(4, 'join', null, 'Không Phái'),
      reg(5, 'join', 'A', 'Anh'),
      reg(6, 'join', 'Q', 'Quân'),
    ];
    assert.deepEqual(groupNamesByClass(regs, ['A', 'B']), [
      { className: 'A', join: ['An', 'Anh'] },
      { className: 'B', join: ['Bình'] },
      { className: 'Chưa rõ', join: ['Không Phái'] },
      { className: 'Q', join: ['Quân'] },
    ]);
  });
  it('falls back to discordId when displayName is missing', () => {
    const g = groupNamesByClass([{ discordId: '42', status: 'join', className: 'A' }], ['A']);
    assert.deepEqual(g[0].join, ['42']);
  });
  it('empty input -> []', () => {
    assert.deepEqual(groupNamesByClass([], ['A']), []);
    assert.deepEqual(groupNamesByClass([]), []);
  });
});

describe('sameClass: spellings of one class', () => {
  const NAME = 'Thiết Y';

  it('emoji on either side, case, extra spaces and Unicode look-alikes are ignored', () => {
    for (const other of ['🛡️ Thiết Y', 'Thiết Y 🔥', '  thiết   y ', '𝐓𝐡𝐢ế𝐭 𝐘', 'Ｔｈｉｅ̂́ｔ Ｙ', NAME.normalize('NFD'), '1️⃣ Thiết Y', '1️⃣Thiết Y']) {
      assert.ok(sameClass(other, NAME), other);
    }
  });
  it('diacritics and plain digits are part of the name', () => {
    for (const other of ['Thiet Y', 'Thiết Ý', '10 Thiết Y', 'Thiết Y 2', '𝐓𝐨 𝐕𝐚𝐧']) assert.ok(!sameClass(other, NAME), other);
    assert.ok(!sameClass('3 Huyết Hà', '2 Huyết Hà'));
    assert.ok(sameClass('2', '2'), 'a name that is only a number still matches itself');
  });
  it('a label made only of symbols has no identity', () => {
    assert.equal(classId('🔥'), '');
  });
});
