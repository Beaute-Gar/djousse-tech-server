'use strict';

/**
 * webp.js - lecture du conteneur WebP (statique et anime), sans dependance.
 *
 * FFmpeg sait decoder une image WebP statique mais ignore les trames animees
 * (chunks ANIM/ANMF), et Jimp ne lit pas le WebP. On extrait donc chaque trame
 * ANMF et on la reemballe en image WebP statique valide, que FFmpeg sait lire.
 */

const RIFF = 'RIFF';
const WEBP = 'WEBP';

function read24(buf, off) {
  return buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16);
}

function chunk(id, payload) {
  const pad = payload.length % 2;
  const out = Buffer.alloc(8 + payload.length + pad);
  out.write(id, 0, 4, 'ascii');
  out.writeUInt32LE(payload.length, 4);
  payload.copy(out, 8);
  return out;
}

function riff(chunks) {
  const body = Buffer.concat([Buffer.from(WEBP, 'ascii'), ...chunks]);
  const head = Buffer.alloc(8);
  head.write(RIFF, 0, 4, 'ascii');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

function isWebp(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > 12 &&
    buffer.slice(0, 4).toString() === RIFF && buffer.slice(8, 12).toString() === WEBP;
}

/** Parcourt les chunks de premier niveau : [{ id, payload }]. */
function topChunks(buffer) {
  const out = [];
  if (!isWebp(buffer)) return out;
  let off = 12;
  while (off + 8 <= buffer.length) {
    const id = buffer.slice(off, off + 4).toString('ascii');
    const size = buffer.readUInt32LE(off + 4);
    const start = off + 8;
    if (start + size > buffer.length) break;
    out.push({ id, payload: buffer.slice(start, start + size) });
    off = start + size + (size % 2);
  }
  return out;
}

function canvasOf(chunks) {
  const vp8x = chunks.find((c) => c.id === 'VP8X');
  if (vp8x && vp8x.payload.length >= 10) {
    return { width: read24(vp8x.payload, 4) + 1, height: read24(vp8x.payload, 7) + 1 };
  }
  return null;
}

/** Reemballe une trame ANMF en WebP statique decodable par FFmpeg. */
function frameToImage(anmf) {
  if (!anmf || anmf.length < 16) return null;
  const width = read24(anmf, 6) + 1;
  const height = read24(anmf, 9) + 1;
  const x = read24(anmf, 0) * 2;
  const y = read24(anmf, 3) * 2;
  const duration = read24(anmf, 12) || 100;

  const parts = [];
  let off = 16;
  while (off + 8 <= anmf.length) {
    const id = anmf.slice(off, off + 4).toString('ascii');
    const size = anmf.readUInt32LE(off + 4);
    const start = off + 8;
    if (start + size > anmf.length) break;
    parts.push({ id, payload: anmf.slice(start, start + size) });
    off = start + size + (size % 2);
  }
  const alpha = parts.find((p) => p.id === 'ALPH');
  const image = parts.find((p) => p.id === 'VP8 ' || p.id === 'VP8L');
  if (!image) return null;

  const chunks = [];
  if (alpha) {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x10; // alpha
    vp8x.writeUIntLE(width - 1, 4, 3);
    vp8x.writeUIntLE(height - 1, 7, 3);
    chunks.push(chunk('VP8X', vp8x));
    chunks.push(chunk('ALPH', alpha.payload));
  }
  chunks.push(chunk(image.id, image.payload));
  return { buffer: riff(chunks), width, height, x, y, duration };
}

function isAnimatedWebp(buffer) {
  return isWebp(buffer) && topChunks(buffer).some((c) => c.id === 'ANIM');
}

/** Trames animees dans l'ordre : [{ buffer, width, height, x, y, duration }]. */
function extractFrames(buffer) {
  const frames = [];
  for (const c of topChunks(buffer)) {
    if (c.id !== 'ANMF') continue;
    const frame = frameToImage(c.payload);
    if (frame) frames.push(frame);
  }
  return frames;
}

/** Premiere image affichable d'un WebP (statique : le fichier, anime : trame 1). */
function firstFrame(buffer) {
  if (!isWebp(buffer)) return null;
  if (!isAnimatedWebp(buffer)) return buffer;
  const frames = extractFrames(buffer);
  return frames.length ? frames[0].buffer : null;
}

module.exports = { isWebp, isAnimatedWebp, extractFrames, firstFrame, canvasOf };
