'use strict';
const style = require('../../config/style');
const i18n = require('../../lib/i18n');
const { isGroup, getGroupMeta } = require('../../lib/helpers');
const { phoneOf, pretty } = require('../../lib/phone');

module.exports = {
  name: 'members',
  category: 'groupe',
  description: 'Liste les membres du groupe',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!meta || !Array.isArray(meta.participants)) return sock.sendMessage(from, { text: style.tError('errors.members_unavailable') });
    const nonAdmins = meta.participants.filter(p => !p.admin);
    const shown = nonAdmins.slice(0, 40);
    const lines = shown.map(p => `• ${pretty(phoneOf(sock, meta, p.id, p.phoneNumber, p.pn, p.lid) || p.id)}`);
    const text = [style.frameHeader(i18n.t('groups.members_header')), ...lines, `• ${i18n.t('groups.members_total', { count: nonAdmins.length })}`, style.frameFooter()].join('\n');
    await sock.sendMessage(from, { text, mentions: shown.map(p => p.id).filter(Boolean) });
  }
};
