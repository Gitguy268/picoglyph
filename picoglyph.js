// A picture or small file as a short text, and back. FORMAT.md describes the bytes.
const VERSION = 1;
const FILE = 0, STORED = 1, REDRAWN = 2, AVIF = 3;

const MAX_SIDE = 1024;          // longest side a picture comes back with
const MAX_UNPACKED = 50e6;      // anyone can make a link, so limit what it can unpack to
const MAX_SIDE_IN_TEXT = 4096;
const SCALES = [6, 4, 3, 2, 1];  // stored at 1/6 of the size, 1/4 and so on
const MIN_QUALITY = 12;         // AVIF quality that has to fit before a larger size is used, chosen on development pictures

const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml' };
const BASE64 = { alphabet: 'base64url', omitPadding: true };

export class TooLong extends Error {
  constructor(chars) {
    super(`This file needs ${chars.toLocaleString('en')} characters.`);
    this.chars = chars;
  }
}

export async function encode(file, maxChars = 3000) {
  const exact = file.size <= MAX_UNPACKED ? await toText(...await packFile(file)) : null;
  if (exact && exact.length <= maxChars) return exact;
  if (file.type.startsWith('image/')) {
    const { kind, content } = await packPicture(await loadImage(file), Math.floor(maxChars * 3 / 4) - 4);
    return toText(kind, content);
  }
  if (!exact) throw new Error('Files over 50 MB are not supported.');
  throw new TooLong(exact.length);
}

export async function decode(text) {
  let bytes;
  try {
    bytes = Uint8Array.fromBase64(text.slice(text.lastIndexOf('#') + 1), { alphabet: 'base64url' });
  } catch {
    throw new Error('This is not a picoglyph text, or a part of it is missing.');
  }
  if (bytes.length < 5) throw new Error('This is not a picoglyph text, or a part of it is missing.');
  const kind = bytes[0] & 15, content = bytes.subarray(4);
  if (bytes[0] >> 4 !== VERSION || kind > AVIF) throw new Error('This is not a picoglyph text, or it was made with a newer version.');
  const sum = await checksum(bytes[0], content);
  if (sum.some((b, i) => b !== bytes[1 + i])) throw new Error('This text is incomplete or damaged. Copy all of it again.');
  return kind <= STORED ? unpackFile(kind, content) : unpackPicture(kind, content);
}

// Browser only: the decoded picture on a canvas at its full size.
export async function draw(picture) {
  const { width, height, avif, redraw } = picture;
  const bitmap = await createImageBitmap(avif);
  let source = bitmap;
  if (redraw && bitmap.width * bitmap.height <= 512 * 512) {
    source = await import('./redraw.js').then((m) => m.redraw(bitmap)).catch((e) => (console.warn('Shown without redrawing:', e.message), bitmap));
  }
  const canvas = resize(source, source.width, source.height, width, height);
  return { canvas, redrawn: source !== bitmap };
}

async function toText(kind, content) {
  const first = VERSION << 4 | kind;
  return join([first], await checksum(first, content), content).toBase64(BASE64);
}

async function checksum(first, content) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', join([first], content))).subarray(0, 3);
}

function join(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// Files

async function packFile(file) {
  const name = new TextEncoder().encode(cleanName(file.name ?? ''));
  const data = new Uint8Array(await file.arrayBuffer());
  const packed = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  return packed.length < data.length ? [FILE, join([name.length], name, packed)] : [STORED, join([name.length], name, data)];
}

async function unpackFile(kind, content) {
  const end = 1 + content[0];
  const name = cleanName(new TextDecoder().decode(content.subarray(1, end)));
  const bytes = kind === STORED ? content.slice(end) : await inflate(content.subarray(end));
  return { name, bytes, imageType: IMAGE_TYPES[name.split('.').pop().toLowerCase()] };
}

async function inflate(data) {
  const chunks = [];
  let size = 0;
  for await (const chunk of readAll(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')))) {
    size += chunk.length;
    if (size > MAX_UNPACKED) throw new Error('This text unpacks to more than 50 MB, so it was not opened.');
    chunks.push(chunk);
  }
  return join(...chunks);
}

// Safari cannot use a stream in for await by itself.
async function* readAll(stream) {
  const reader = stream.getReader();
  try {
    for (let r; !(r = await reader.read()).done;) yield r.value;
  } finally {
    reader.cancel().catch(() => {});
  }
}

// No folders, control characters or characters that reverse the reading direction ("gpj.exe").
function cleanName(name) {
  const clean = name.split(/[/\\]/).pop().replace(/[\p{Cc}\p{Cf}<>:"|?*]/gu, '').replace(/^[.\s]+/, '').trim();
  if (!clean) return 'file';
  if (clean.length <= 60) return clean;
  const dot = clean.lastIndexOf('.');
  const extension = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : '';
  return clean.slice(0, 60 - extension.length) + extension;
}

// Pictures

let worker, lastJob = Promise.resolve();
function encodeAvif({ data, width, height }, quality) {
  worker ??= new Worker(new URL('avif-worker.js', import.meta.url), { type: 'module' });
  return lastJob = lastJob.catch(() => {}).then(() => new Promise((resolve, reject) => {
    worker.onmessage = (e) => e.data ? resolve(e.data) : reject(new Error('This picture could not be compressed.'));
    worker.onerror = () => { worker = null; reject(new Error('The picture encoder could not be loaded.')); };
    worker.postMessage({ data, width, height, quality });
  }));
}

export async function packPicture(image, maxBytes, scales = SCALES, minQuality = MIN_QUALITY) {
  const shrink = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * shrink)), height = Math.max(1, Math.round(image.height * shrink));
  const attempt = async (scale, quality) => {
    const [w, h] = smallSize(width, height, scale);
    pixels[scale] ??= resize(image.source, image.width, image.height, w, h).getContext('2d').getImageData(0, 0, w, h);
    const [kind, content] = wrapAvif(await encodeAvif(pixels[scale], quality), width, height, scale, pixels[scale]);
    return { kind, content, scale, quality, length: content.length };
  };
  const pixels = {};

  // The largest size that fits at a decent quality. Small ones are quick to try, so start there.
  let best;
  for (const scale of scales) {
    const packed = await attempt(scale, minQuality);
    if (packed.length > maxBytes) break;
    best = packed;
  }
  let above = { quality: 101 };
  if (!best) {
    above = { quality: minQuality };
    best = await attempt(scales[0], 0);
    for (const scale of [8, 12, 16]) {
      if (best.length <= maxBytes) break;
      above = { quality: 101 };
      best = await attempt(scale, 0);
    }
    if (best.length > maxBytes) throw new Error('This picture does not fit. Allow more characters.');
  }

  // Then the highest quality that still fits. The length grows by a steady factor per step, so a few guesses get close.
  for (let i = 0, steps = 20; i < 5 && above.quality - best.quality > 1 && best.length < maxBytes * 0.97; i++) {
    const guess = best.quality + Math.floor(steps * Math.log2(maxBytes / best.length));
    const packed = await attempt(best.scale, Math.max(best.quality + 1, Math.min(above.quality - 1, guess)));
    steps = Math.max(4, Math.min(60, (packed.quality - best.quality) / Math.log2(Math.max(1.02, packed.length / best.length))));
    if (packed.length <= maxBytes) best = packed; else above = packed;
  }
  return best;
}

export function wrapAvif(avif, width, height, scale, { width: w, height: h }) {
  const bare = avif.subarray(AVIF_HEADER.length);
  const rebuilt = join(avifHeader(bare, w, h), bare);
  const same = rebuilt.length === avif.length && rebuilt.every((b, i) => b === avif[i]);
  const size = [width >> 8, width & 255, height >> 8, height & 255];
  return same ? [REDRAWN, join(size, [scale], bare)] : [AVIF, join(size, avif)];
}

function unpackPicture(kind, content) {
  const width = content[0] << 8 | content[1], height = content[2] << 8 | content[3], scale = content[4];
  if (!width || !height || Math.max(width, height) > MAX_SIDE_IN_TEXT || (kind === REDRAWN && !scale)) throw new Error('This picture has an impossible size.');
  if (kind === AVIF) return { width, height, avif: new Blob([content.subarray(4)], { type: 'image/avif' }), redraw: false };
  const bare = content.subarray(5);
  const avif = new Blob([avifHeader(bare, ...smallSize(width, height, scale)), bare], { type: 'image/avif' });
  return { width, height, avif, redraw: scale > 1 };
}

function smallSize(width, height, scale) {
  return [Math.max(1, Math.round(width / scale)), Math.max(1, Math.round(height / scale))];
}

// The first 282 bytes of every opaque 8-bit 4:2:0 picture from the encoder in vendor/. Only the sizes and the AV1 level differ.
const AVIF_HEADER = Uint8Array.fromHex(
  '00000020667479706176696600000000617669666d6966316d6961664d413142000000f26d657461000000000000002868646c720000000000000000' +
  '706963740000000000000000000000006c696261766966000000000e7069746d0000000000010000001e696c6f630000000044000001000100000001' +
  '0000011a000000000000002869696e660000000000010000001a696e6665020000000001000061763031436f6c6f72000000006a697072700000004b' +
  '6970636f0000001469737065000000000000000000000000000000107069786900000000030808080000000c6176314381000c0000000013636f6c72' +
  '6e636c78000200020006800000001769706d61000000000000000100010401028304000000006d646174');

function avifHeader(bare, width, height) {
  const header = AVIF_HEADER.slice(), view = new DataView(header.buffer);
  view.setUint32(124, bare.length);
  view.setUint32(196, width);
  view.setUint32(200, height);
  header[229] = (bare[4] & 7) << 2 | bare[5] >> 6; // the level, from the start of the AV1 sequence header
  view.setUint32(274, bare.length + 8);
  return header;
}

async function loadImage(file) {
  const source = new Image(), url = URL.createObjectURL(file);
  source.src = url;
  try {
    await source.decode();
  } catch {
    throw new Error('This browser cannot open that picture.');
  } finally {
    URL.revokeObjectURL(url);
  }
  // An SVG without a size of its own reports 0.
  return { source, width: source.naturalWidth || MAX_SIDE, height: source.naturalHeight || MAX_SIDE };
}

// Halving step by step keeps fine detail from turning into noise in browsers that only blend 4 pixels.
function resize(source, w, h, width, height) {
  for (;;) {
    const last = w <= width * 2 && h <= height * 2;
    w = last ? width : Math.max(width, w >> 1);
    h = last ? height : Math.max(height, h >> 1);
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const context = canvas.getContext('2d', { willReadFrequently: last });
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, w, h);
    if (last) return canvas;
    source = canvas;
  }
}
