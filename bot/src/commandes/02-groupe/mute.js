'use strict';
const style = require('../../config/style');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin } = require('../../lib/helpers');

module.exports = {
  name: 'mute',
  category: 'groupe',
  description: 'Rend le groupe muet (admins uniquement)',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!isAdmin(meta, m.key.participant)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) {
      return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_mute') });
    }
    try {
      await sock.groupSettingUpdate(from, 'announcement');
      await sock.sendMessage(from, { text: style.tSuccess('groups.group_muted') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
