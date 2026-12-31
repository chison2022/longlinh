// The shared in-memory rate limit: rolling window, undo, and the sweep that keeps only recent keys.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createLimiter } = require('../src/utils/limiter');

describe('createLimiter', () => {
  it('blocks after max hits in the window, until the oldest hit leaves it; undo gives one back', () => {
    let now = 1_000_000;
    const lim = createLimiter({ max: 2, windowMs: 1000, clock: () => now });
    lim.hit('a');
    now += 100;
    lim.hit('a');
    assert.equal(lim.allowed('a'), false);
    assert.equal(lim.blockedUntil('a'), 1_000_000 + 1000);
    lim.undo('a');
    assert.equal(lim.blockedUntil('a'), null);
    lim.hit('a');
    now = 1_000_000 + 1001;
    assert.equal(lim.allowed('a'), true, 'the first hit left the window');
  });
  it('keys nobody touched for a window are swept on a later hit', () => {
    let now = 0;
    const lim = createLimiter({ max: 3, windowMs: 1000, clock: () => now });
    for (let i = 0; i < 50; i++) lim.hit(`u${i}`);
    assert.equal(lim.size(), 50);
    now = 4500;
    lim.hit('recent');
    now = 5000;
    lim.hit('late');
    assert.equal(lim.size(), 2, 'only the keys hit within the last window stay');
    assert.equal(lim.blockedUntil('recent'), null);
    lim.hit('recent');
    lim.hit('recent');
    assert.equal(lim.allowed('recent'), false, 'the swept map still counts the recent key');
  });
});
