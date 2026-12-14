'use strict';
const style = require('../../config/style');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

function findMedia(m) {
  const msg = m.message || {};
  const info = msg.extendedTextMessage && msg.extendedTextMessage.contextInfo;
  const quoted = (info && info.quotedMessage) || {};

  if (msg.imageMessage) return { type: 'image', message: msg, key: m.key };
  if (msg.videoMessage) return { type: 'video', message: msg, key: m.key };
  if (quoted.imageMessage && info && info.stanzaId) return { type: 'image', message: quoted, key: { ...m.key, id: info.stanzaId } };
  if (quoted.videoMessage && info && info.stanzaId) return { type: 'video', message: quoted, key: { ...m.key, id: info.stanzaId } };
  return null;
}

module.exports = {
  name: 'story',
  aliases: ['statuspost', 'poststory'],
  category: 'general',
  description: 'Publie un statut / story WhatsApp (réservé au propriétaire)',
  ownerOnly: true,
  async execute(sock, m, from, args) {
    const text = args.join(' ');
    const media = findMedia(m);

    if (!text && !media) {
      return sock.sendMessage(from, {
        text: style.renderError([
          'Usage : .story <texte> ou',
          style.tError('commands.cmd_292')
        ])
      });
    }

    try {
      if (media) {
        const buffer = await downloadMediaMessage(media, 'buffer', {});
        const payload = media.type === 'image' ? { image: buffer } : { video: buffer };
        if (text) payload.caption = text;
        await sock.sendMessage('status@broadcast', payload);
      } else {
        await sock.sendMessage('status@broadcast', { text });
      }

      await sock.sendMessage(from, {
        text: style.renderSuccess([style.tSuccess('commands.cmd_306')])
      });
    } catch (e) {
      await sock.sendMessage(from, {
        text: style.renderError([style.tError('commands.cmd_152') + e.message])
      });
    }
  }
};
