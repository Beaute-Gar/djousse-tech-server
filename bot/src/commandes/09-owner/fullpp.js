'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const { isOwner } = require('../../lib/auth');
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
  name: 'fullpp',
  aliases: ['setfullpp'],
  category: 'owner',
  description: 'Met une photo de profil complète (sans crop)',
  async execute(sock, m, from) {
    if (!isOwner(sock, m, config, from)) return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_002')]) });
    const target = findImage(m);
    if (!target) return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_293')]) });
    try {
      const buffer = await downloadMediaMessage(target, 'buffer', {});
      await sock.updateProfilePicture(sock.user.id.split(':')[0] + '@s.whatsapp.net', buffer);
      await sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_256')]) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_140') + e.message]) });
    }
  }
};
