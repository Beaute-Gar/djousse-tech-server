'use strict';
const style = require('../../config/style');

module.exports = {
  name: 'invite',
  aliases: ['gclink', 'invitelink'],
  category: 'groupe',
  description: 'Envoie le lien d’invitation du groupe',
  async execute(sock, m, from) {
    if (!from.endsWith('@g.us')) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    try {
      const code = await sock.groupInviteCode(from);
      await sock.sendMessage(from, { text: style.tInfo('groups.group_link', { url: 'https://chat.whatsapp.com/' + code }) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tError('errors.link_failed') });
    }
  }
};
