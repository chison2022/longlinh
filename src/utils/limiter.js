// Rolling-window rate limit kept in memory (a restart forgets it): at most `max` hits per key within `windowMs`.
// Keys nobody touched for a whole window are swept at most once per window, so the map holds only the people active lately
// instead of everybody who ever clicked. `clock` is injectable for tests; every method also takes an explicit `now`.
function createLimiter({ max, windowMs, clock = Date.now }) {
  const hits = new Map(); // key -> [timestamps], oldest first
  let sweptAt = 0;
  const sweep = (now) => {
    if (now - sweptAt < windowMs) return;
    sweptAt = now;
    for (const [key, list] of hits) if (!list.length || list[list.length - 1] <= now - windowMs) hits.delete(key);
  };
  const live = (key, now) => {
    const list = (hits.get(key) || []).filter((t) => t > now - windowMs);
    if (list.length) hits.set(key, list);
    else hits.delete(key);
    return list;
  };
  return {
    allowed: (key, now = clock()) => live(key, now).length < max,
    // -> null when allowed, else the time (ms) the key may try again
    blockedUntil(key, now = clock()) {
      const list = live(key, now);
      return list.length >= max ? list[0] + windowMs : null;
    },
    hit(key, now = clock()) {
      sweep(now);
      const list = live(key, now);
      list.push(now);
      hits.set(key, list);
    },
    // takes back the latest hit (the action it paid for did not happen)
    undo(key, now = clock()) {
      const list = live(key, now);
      list.pop();
      if (list.length) hits.set(key, list);
      else hits.delete(key);
    },
    clear() {
      hits.clear();
      sweptAt = 0;
    },
    size: () => hits.size,
  };
}

module.exports = { createLimiter };
