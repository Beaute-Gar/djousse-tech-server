'use strict';
const style = require('../../config/style');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin, getTarget } = require('../../lib/helpers');
const { displayNameOf } = require('../../lib/phone');

module.exports = {
  name: 'kick',
  category: 'groupe',
  description: 'Expulse un membre du groupe',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!meta) return sock.sendMessage(from, { text: style.tError('errors.group_unavailable') });
    if (!isAdmin(meta, m.key.participant || from)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_kick') });
    const target = getTarget(m);
    if (!target || target === from) return sock.sendMessage(from, { text: style.tError('errors.member_not_found') });
    try {
      await sock.groupParticipantsUpdate(from, [target], 'remove');
      await sock.sendMessage(from, { text: style.tSuccess('groups.member_kicked', { member: displayNameOf(sock, meta, target) }), mentions: [target] });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
