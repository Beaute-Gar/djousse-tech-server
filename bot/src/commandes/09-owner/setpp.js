'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');

module.exports = {
  name: 'setpp',
  category: 'owner',
  description: 'Change la photo de profil du bot',
  async execute(sock, m, from) {
    if (!require('../../lib/auth').isOwner(sock, m, config, from)) {
      return sock.sendMessage(from, { text: style.renderError(['Reserve au proprietaire.']) });
    }
    const quoted = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const isImage = m.message?.imageMessage || quoted?.imageMessage;
    
    if (!isImage) return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_287')]) });

    try {
      const msg = quoted ? { message: quoted, key: { ...m.key, id: m.message.extendedTextMessage.contextInfo.stanzaId } } : m;
      const buffer = await downloadMediaMessage(msg, 'buffer', {});
      
      const botJid = sock.user.id.split(':')[0] + '@s.whatsapp.net';
      await sock.updateProfilePicture(botJid, buffer);
      await sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_255')]) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_006', { p1: e.message })]) });
    }
  }
};
