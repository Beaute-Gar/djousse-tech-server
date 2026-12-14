'use strict';
const style = require('../../config/style');
const i18n = require('../../lib/i18n');
const { isGroup, getGroupMeta } = require('../../lib/helpers');
const { phoneOf, pretty } = require('../../lib/phone');

module.exports = {
  name: 'tagall',
  aliases: ['everyone'],
  category: 'groupe',
  description: 'Mentionne tous les membres',
  adminOnly: true,
  groupOnly: true,
  async execute(sock, m, from, args) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!meta || !Array.isArray(meta.participants)) return sock.sendMessage(from, { text: style.tError('errors.members_unavailable') });
    const reason = args.join(' ') || i18n.t('groups.announcement');
    const mentions = meta.participants.map(p => p.id).filter(Boolean);
    const lines = meta.participants.map(p => `• ${pretty(phoneOf(sock, meta, p.id, p.phoneNumber, p.pn, p.lid) || p.id)}`);
    const text = [style.frameHeader(i18n.t('groups.tag_all_header')), `• ${reason}`, '•', ...lines, style.frameFooter()].join('\n');
    await sock.sendMessage(from, { text, mentions });
  }
};
