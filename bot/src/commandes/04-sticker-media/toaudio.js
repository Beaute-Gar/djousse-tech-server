'use strict';
const style = require('../../config/style');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { runFfmpeg, getFfmpegPath } = require('../../../lib/ffmpeg-wrapper');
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

module.exports = {
  name: 'toaudio',
  category: 'sticker-media',
  description: 'Convertit une vidéo en audio',
  async execute(sock, m, from) {
    const quoted = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const isVideo = m.message?.videoMessage || quoted?.videoMessage;

    if (!isVideo) {
      return sock.sendMessage(from, { text: style.tError('errors.reply_to_video', { command: '.toaudio' }) });
    }
    if (!getFfmpegPath()) {
      return sock.sendMessage(from, { text: style.tError('errors.temporarily_unavailable') });
    }

    const dir = tmpDir();
    const tmpIn = path.join(dir, uuidv4() + '.mp4');
    const tmpOut = path.join(dir, uuidv4() + '.mp3');

    try {
      const msg = quoted ? { message: quoted, key: { ...m.key, id: m.message.extendedTextMessage.contextInfo.stanzaId } } : m;
      const buffer = await downloadMediaMessage(msg, 'buffer', {});
      fs.writeFileSync(tmpIn, buffer);
      await runFfmpeg(['-i', tmpIn, '-vn', '-codec:a', 'libmp3lame', tmpOut], 120000);
      await sock.sendMessage(from, { audio: fs.readFileSync(tmpOut), mimetype: 'audio/mp4' });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    } finally {
      try { if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn); } catch (e) {}
      try { if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut); } catch (e) {}
    }
  }
};
