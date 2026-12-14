'use strict';
const style = require('../../config/style');
const db = require('../../lib/database');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin } = require('../../lib/helpers');

module.exports = {
  name: 'unpin',
  category: 'groupe',
  description: 'Désépingle le message courant',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!isAdmin(meta, m.key.participant)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) {
      return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_unpin') });
    }
    try {
      await sock.sendMessage(from, { pin: { type: 2, time: 0, message: { key: { id: m.key.id, remoteJid: from, fromMe: false } } } });
      try {
        const pins = db.getSetting(`pinned_react_${from}`, {}) || {};
        let changed = false;
        const ctx2 = m.message && m.message.extendedTextMessage && m.message.extendedTextMessage.contextInfo;
        for (const pid of [m.key.id, ctx2 && ctx2.stanzaId]) {
          if (pid && pins[pid]) { delete pins[pid]; changed = true; }
        }
        if (changed) db.setSetting(`pinned_react_${from}`, pins);
      } catch (e) {}
      await sock.sendMessage(from, { text: style.tSuccess('groups.message_unpinned') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
