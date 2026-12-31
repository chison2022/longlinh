// Sets a key in a Map used as a process cache, keeping at most `max` entries: the oldest set ones are dropped first (FIFO).
function setBounded(map, key, value, max) {
  map.delete(key); // re-insert at the end
  while (map.size >= max) map.delete(map.keys().next().value);
  map.set(key, value);
  return value;
}

module.exports = { setBounded };
