'use strict';
const style = require('../../config/style');
const i18n = require('../../lib/i18n');
const { isGroup, getGroupMeta } = require('../../lib/helpers');
const { phoneOf, pretty } = require('../../lib/phone');

module.exports = {
  name: 'tagadmin',
  category: 'groupe',
  description: 'Mentionne les admins',
  async execute(sock, m, from, args) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!meta || !Array.isArray(meta.participants)) return sock.sendMessage(from, { text: style.tError('errors.members_unavailable') });
    const admins = meta.participants.filter(p => p.admin);
    const mentions = admins.map(p => p.id).filter(Boolean);
    const lines = admins.map(p => `• ${pretty(phoneOf(sock, meta, p.id, p.phoneNumber, p.pn, p.lid) || p.id)}${p.admin === 'superadmin' ? i18n.t('groups.superadmin_suffix') : ''}`);
    const text = [style.frameHeader(i18n.t('groups.tag_admin_header')), `• ${args.join(' ') || i18n.t('groups.admins_header')}`, '•', ...lines, style.frameFooter()].join('\n');
    await sock.sendMessage(from, { text, mentions });
  }
};
