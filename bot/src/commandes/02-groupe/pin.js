'use strict';
const style = require('../../config/style');
const db = require('../../lib/database');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin, getQuoted } = require('../../lib/helpers');

module.exports = {
  name: 'pin',
  category: 'groupe',
  description: 'Épingle un message (répondre au message)',
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!isAdmin(meta, m.key.participant)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) {
      return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_pin') });
    }
    const ctx = m.message.extendedTextMessage?.contextInfo;
    if (!ctx?.stanzaId) {
      return sock.sendMessage(from, { text: style.tWarn('errors.reply_to_message') });
    }
    try {
      await sock.sendMessage(from, {
        pin: { type: 1, time: 86400, message: { key: { id: ctx.stanzaId, remoteJid: from, fromMe: false, participant: ctx.participant } } }
      });
      try {
        const pins = db.getSetting(`pinned_react_${from}`, {}) || {};
        pins[ctx.stanzaId] = Date.now() + 86400000;
        db.setSetting(`pinned_react_${from}`, pins);
      } catch (e) {}
      await sock.sendMessage(from, { text: style.tSuccess('groups.message_pinned') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
