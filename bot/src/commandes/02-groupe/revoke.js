'use strict';
const style = require('../../config/style');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin } = require('../../lib/helpers');

module.exports = {
  name: 'revoke',
  category: 'groupe',
  description: 'Réinitialise le lien du groupe',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!isAdmin(meta, m.key.participant)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) {
      return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_revoke') });
    }
    try {
      const code = await sock.groupRevokeInvite(from);
      await sock.sendMessage(from, { text: style.tSuccess('groups.group_link_new', { url: 'https://chat.whatsapp.com/' + code }) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
