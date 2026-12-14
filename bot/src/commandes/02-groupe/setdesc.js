'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin } = require('../../lib/helpers');

module.exports = {
  name: 'setdesc',
  category: 'groupe',
  description: 'Change la description du groupe',
  async execute(sock, m, from, args) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    if (!args.length) return sock.sendMessage(from, { text: style.tWarn('errors.usage_setdesc', { prefix: config.prefix || '.' }) });
    const meta = await getGroupMeta(sock, from);
    if (!isAdmin(meta, m.key.participant)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) {
      return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_setdesc') });
    }
    try {
      await sock.groupUpdateDescription(from, args.join(' '));
      await sock.sendMessage(from, { text: style.tSuccess('groups.group_desc_updated') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
