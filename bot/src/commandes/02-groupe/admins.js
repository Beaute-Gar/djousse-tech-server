'use strict';
const style = require('../../config/style');
const i18n = require('../../lib/i18n');
const { isGroup, getGroupMeta } = require('../../lib/helpers');
const { phoneOf, pretty } = require('../../lib/phone');

module.exports = {
  name: 'admins',
  category: 'groupe',
  description: 'Liste les admins du groupe',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!meta || !Array.isArray(meta.participants)) return sock.sendMessage(from, { text: style.tError('errors.members_unavailable') });
    const admins = meta.participants.filter(p => p.admin);
    const lines = admins.map(p => `• ${pretty(phoneOf(sock, meta, p.id, p.phoneNumber, p.pn, p.lid) || p.id)}${p.admin === 'superadmin' ? i18n.t('groups.superadmin_suffix') : ''}`);
    const text = [style.frameHeader(i18n.t('groups.admins_header')), ...lines, `• ${i18n.t('groups.admins_total', { count: admins.length })}`, style.frameFooter()].join('\n');
    await sock.sendMessage(from, { text, mentions: admins.map(p => p.id).filter(Boolean) });
  }
};
