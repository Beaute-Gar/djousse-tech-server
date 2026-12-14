'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { runFfmpeg, getFfmpegPath } = require('../../../lib/ffmpeg-wrapper');
const webp = require('../../lib/webp');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

function tmpDir() {
  try {
    const compat = require('../../compat/paths');
    if (compat && typeof compat.tmpdir === 'function') return compat.tmpdir();
  } catch (e) { /* repli ci-dessous */ }
  const d = path.join(__dirname, '../../storage/downloads');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/**
 * FFmpeg ne decode pas le WebP anime (ANIM/ANMF). On extrait chaque trame en
 * WebP statique et on les assemble via le demuxer concat en gardant les durees.
 */
async function animatedWebpToMp4(buffer, dir, tmpOut) {
  const frames = webp.extractFrames(buffer);
  if (!frames.length) throw new Error(i18n.t('commands.cmd_307'));
  const frameDir = path.join(dir, 'frames_' + uuidv4());
  fs.mkdirSync(frameDir, { recursive: true });
  const listFile = path.join(frameDir, 'list.txt');
  const lines = [];
  frames.forEach((frame, i) => {
    const name = 'f' + String(i).padStart(3, '0') + '.webp';
    fs.writeFileSync(path.join(frameDir, name), frame.buffer);
    lines.push(`file '${name}'`);
    lines.push('duration ' + (Math.max(20, frame.duration) / 1000).toFixed(3));
  });
  // le demuxer concat exige une derniere entree repetee
  lines.push(`file 'f${String(frames.length - 1).padStart(3, '0')}.webp'`);
  fs.writeFileSync(listFile, lines.join('\n'), 'utf8');
  try {
    await runFfmpeg([
      '-y', '-f', 'concat', '-safe', '0', '-i', listFile,
      '-vsync', 'vfr', '-pix_fmt', 'yuv420p', '-an', tmpOut
    ], 120000);
  } finally {
    try { fs.rmSync(frameDir, { recursive: true, force: true }); } catch (e) {}
  }
}

module.exports = {
  name: 'tovideo',
  category: 'sticker-media',
  description: 'Convertit un sticker animé en vidéo',
  async execute(sock, m, from) {
    const quoted = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const isSticker = m.message?.stickerMessage || quoted?.stickerMessage;

    if (!isSticker) {
      return sock.sendMessage(from, { text: style.tError('errors.reply_to_sticker', { command: '.tovideo' }) });
    }
    if (!getFfmpegPath()) {
      return sock.sendMessage(from, { text: style.tError('errors.temporarily_unavailable') });
    }

    const dir = tmpDir();
    const tmpIn = path.join(dir, uuidv4() + '.webp');
    const tmpOut = path.join(dir, uuidv4() + '.mp4');

    try {
      const msg = quoted ? { message: quoted, key: { ...m.key, id: m.message.extendedTextMessage.contextInfo.stanzaId } } : m;
      const buffer = await downloadMediaMessage(msg, 'buffer', {});
      if (webp.isAnimatedWebp(buffer)) {
        await animatedWebpToMp4(buffer, dir, tmpOut);
      } else {
        fs.writeFileSync(tmpIn, buffer);
        await runFfmpeg(['-y', '-i', tmpIn, '-pix_fmt', 'yuv420p', tmpOut], 120000);
      }
      await sock.sendMessage(from, { video: fs.readFileSync(tmpOut), mimetype: 'video/mp4' });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    } finally {
      try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch (e) {}
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch (e) {}
    }
  }
};
