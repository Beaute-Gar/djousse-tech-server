'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { convert } = require('../../compat/media');
const webp = require('../../lib/webp');

/**
 * Convertis un sticker WebP en image avec FFmpeg. Jimp ne lit pas le WebP ;
 * FFmpeg lit le WebP statique, et pour un WebP anime on extrait la 1re trame.
 */
async function convertWithFfmpeg(buffer) {
  const { runFfmpeg, getFfmpegPath } = require('../../../lib/ffmpeg-wrapper');
  if (!getFfmpegPath()) throw new Error(i18n.t('commands.cmd_113'));
  const compatPaths = require('../../compat/paths');
  const fs = require('fs');
  const path = require('path');
  const { v4: uuidv4 } = require('uuid');

  const dir = compatPaths.tmpdir();
  const input = webp.firstFrame(buffer) || buffer;
  const tmpIn = path.join(dir, uuidv4() + '.webp');
  const tmpOut = path.join(dir, uuidv4() + '.png');
  try {
    fs.writeFileSync(tmpIn, input);
    await runFfmpeg(['-y', '-i', tmpIn, tmpOut], 60000);
    return fs.readFileSync(tmpOut);
  } finally {
    try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch (e) {}
    try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch (e) {}
  }
}

module.exports = {
  name: 'toimg',
  category: 'sticker-media',
  description: 'Convertit un sticker en image',
  async execute(sock, m, from) {
    const quoted = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const isSticker = m.message?.stickerMessage || quoted?.stickerMessage;

    if (!isSticker) {
      return sock.sendMessage(from, { text: style.tError('errors.reply_to_sticker', { command: '.toimg' }) });
    }

    try {
      const msg = quoted ? { message: quoted, key: { ...m.key, id: m.message.extendedTextMessage.contextInfo.stanzaId } } : m;
      const buffer = await downloadMediaMessage(msg, 'buffer', {});
      let png;
      try {
        png = await convert(buffer, 'png');
      } catch (e) {
        png = await convertWithFfmpeg(buffer);
      }
      await sock.sendMessage(from, { image: png, caption: style.tInfo('groups.image_converted') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
