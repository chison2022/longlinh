// Small shared helpers: accents off, the FIFO-capped cache map.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { stripAccents } = require('../src/utils/text');
const { setBounded } = require('../src/utils/boundedMap');

describe('stripAccents', () => {
  it('Vietnamese letters lose their marks, đ / Đ become d / D, case and spaces stay', () => {
    assert.equal(stripAccents('Đại Hiệp Thiết Y'), 'Dai Hiep Thiet Y');
    assert.equal(stripAccents('Tố Vấn · Huyết Hà'), 'To Van · Huyet Ha');
    assert.equal(stripAccents('đồ   ĐỎ'), 'do   DO');
  });
  it('symbols and emoji keep their base character', () => {
    assert.equal(stripAccents('⚔️ Thiết Y'), '⚔ Thiet Y');
    assert.equal(stripAccents(42), '42');
  });
});

describe('setBounded', () => {
  it('keeps at most max entries, dropping the oldest set; setting a key again moves it to the end', () => {
    const m = new Map();
    for (const k of ['a', 'b', 'c']) setBounded(m, k, k.toUpperCase(), 3);
    setBounded(m, 'a', 'A2', 3); // a is now the newest
    setBounded(m, 'd', 'D', 3); // b (the oldest) goes
    assert.deepEqual([...m.keys()], ['c', 'a', 'd']);
    assert.equal(setBounded(m, 'e', 'E', 3), 'E');
    assert.equal(m.size, 3);
  });
});
