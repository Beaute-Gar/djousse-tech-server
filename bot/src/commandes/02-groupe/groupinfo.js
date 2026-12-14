'use strict';
const style = require('../../config/style');
const i18n = require('../../lib/i18n');
const { isGroup, getGroupMeta } = require('../../lib/helpers');

module.exports = {
  name: 'groupinfo',
  aliases: ['gcinfo'],
  category: 'groupe',
  description: 'Informations sur le groupe',
  async execute(sock, m, from) {
    if (!isGroup(from)) {
      return sock.sendMessage(from, {
        text: style.tError('errors.group_only')
      });
    }

    const meta = await getGroupMeta(sock, from);
    if (!meta) {
      return sock.sendMessage(from, {
        text: style.tError('errors.group_unavailable')
      });
    }

    const admins = meta.participants.filter(p => p.admin).length;
    const desc = (meta.desc || '').replace(/\s+/g, ' ').trim();
    const dateLocale = i18n.getLang() === 'en' ? 'en-GB' : 'fr-FR';

    await sock.sendMessage(from, {
      text: style.box(i18n.t('groups.info_title'), [
        '',
        `${i18n.t('groups.info_name')} : ${meta.subject}`,
        `${i18n.t('groups.info_id')} : ${meta.id}`,
        `${i18n.t('groups.info_members')} : ${meta.participants.length}`,
        `${i18n.t('groups.info_admins')} : ${admins}`,
        `${i18n.t('groups.info_created')} : ${new Date(meta.creation * 1000).toLocaleDateString(dateLocale)}`,
        ...(desc ? ['', `${i18n.t('groups.info_desc_label')} :`, `${desc}`, ''] : [])
      ])
    });
  }
};
