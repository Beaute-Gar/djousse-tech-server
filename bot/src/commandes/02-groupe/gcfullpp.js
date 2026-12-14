'use strict';
const style = require('../../config/style');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

function findImage(m) {
  const msg = m.message || {};
  const info = msg.extendedTextMessage && msg.extendedTextMessage.contextInfo;
  const quoted = (info && info.quotedMessage) || {};
  if (msg.imageMessage) return { message: msg, key: m.key };
  if (quoted.imageMessage && info && info.stanzaId) return { message: quoted, key: { ...m.key, id: info.stanzaId } };
  return null;
}

module.exports = {
  name: 'gcfullpp',
  aliases: ['fullgcpp', 'setgcpp'],
  category: 'groupe',
  description: 'Met la photo du groupe en plein format',
  adminOnly: true,
  botAdmin: true,
  groupOnly: true,
  async execute(sock, m, from) {
    if (!from.endsWith('@g.us')) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const target = findImage(m);
    if (!target) return sock.sendMessage(from, { text: style.tWarn('errors.reply_to_image', { command: '.gcfullpp' }) });
    try {
      const buffer = await downloadMediaMessage(target, 'buffer', {});
      await sock.updateProfilePicture(from, buffer);
      await sock.sendMessage(from, { text: style.tSuccess('groups.group_photo_updated') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
