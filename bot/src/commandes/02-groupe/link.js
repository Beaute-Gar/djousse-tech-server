'use strict';
const style = require('../../config/style');
const { isGroup, getGroupMeta, isAdmin } = require('../../lib/helpers');

module.exports = {
  name: 'link',
  aliases: ['gclink'],
  category: 'groupe',
  description: 'Obtient le lien du groupe',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!isAdmin(meta, m.key.participant)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    try {
      const code = await sock.groupInviteCode(from);
      await sock.sendMessage(from, { text: style.tInfo('groups.group_link', { url: 'https://chat.whatsapp.com/' + code }) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tError('errors.link_failed') });
    }
  }
};
