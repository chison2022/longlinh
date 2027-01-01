// The class icons of the HTML pages (pure: no Discord, no DB): a server emoji is fetched once, decoded with the native canvas
// module and reduced to the colours the lineup board, the report and the roster page paint a class with.
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const { dominantColors } = require('../../services/iconColor');

const EMOJI_URL = (id) => `https://cdn.discordapp.com/emojis/${id}.png?size=64`;
const FETCH_TIMEOUT_MS = 3000;
const FAIL_TTL_MS = 60 * 1000;
const MAX_EMOJI_BYTES = 262144;
const MAX_CACHE = 200;
const emojiCache = new Map(); // id -> { promise, image|null, at } (the promise dedupes concurrent fetches)

async function fetchEmojiImage(id, fetchFn) {
  try {
    const res = await fetchFn(EMOJI_URL(id), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    const tooBig = Number(res.headers && res.headers.get && res.headers.get('content-length')) > MAX_EMOJI_BYTES;
    if (!res.ok || tooBig) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return await loadImage(Buffer.from(await res.arrayBuffer()));
  } catch {
    return null; // any network / decode failure: the chip is drawn instead
  }
}

async function loadEmojiImage(id, fetchFn) {
  if (!/^\d{17,20}$/.test(String(id))) return null;
  const hit = emojiCache.get(id);
  if (hit && (hit.promise || hit.image || Date.now() - hit.at < FAIL_TTL_MS)) return hit.promise || hit.image;
  const promise = fetchEmojiImage(id, fetchFn).then((image) => {
    emojiCache.set(id, { image, at: Date.now() });
    return image;
  });
  emojiCache.delete(id); // re-insert at the end (FIFO order)
  while (emojiCache.size >= MAX_CACHE) emojiCache.delete(emojiCache.keys().next().value);
  emojiCache.set(id, { promise, at: Date.now() });
  return promise;
}

// The tones of a class icon (strongest first, hex), cached per emoji id for the process. [] = none / failed.
// The class palette (collision-aware, see services/iconColor.js) is built from these by the image that draws the classes.
const iconTones = new Map();
function iconTonesOf(id, image) {
  if (iconTones.has(id)) return iconTones.get(id);
  let tones = [];
  try {
    const w = Math.min(image.width || 48, 64);
    const h = Math.min(image.height || 48, 64);
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, w, h);
    tones = dominantColors(ctx.getImageData(0, 0, w, h).data, w, h, 3).map((t) => t.hex);
  } catch {
    tones = [];
  }
  iconTones.set(id, tones);
  return tones;
}

function clearEmojiCache() {
  emojiCache.clear();
  iconTones.clear();
}

module.exports = { iconTonesOf, loadEmojiImage, clearEmojiCache };
