'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const config = require('../../config/config');
const { isGroup, getGroupMeta } = require('../../lib/helpers');
const { getOwnerNumber, getBotNumber } = require('../../lib/auth');
const { phoneOf, pretty } = require('../../lib/phone');

module.exports = {
  name: 'report',
  category: 'divers',
  description: "Signale un bug ou un problème au propriétaire",
  async execute(sock, m, from, args) {
    const report = args.join(' ').trim();
    if (!report) return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_340')]) });

    const ownerNum = getOwnerNumber(config) || getBotNumber(sock);
    if (!ownerNum) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_077')]) });
    }

    const ownerJid = ownerNum + '@s.whatsapp.net';
    let meta = null; if (isGroup(from)) { try { meta = await getGroupMeta(sock, from); } catch (e) {} }
    const senderJid = m.key.participant || from;
    const senderLabel = pretty(phoneOf(sock, meta, senderJid) || senderJid);
    try {
      await sock.sendMessage(ownerJid, { text: i18n.t('commands.cmd_265', { p1: senderLabel, p2: report }) });
      await sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_266')]) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_202')]) });
    }
  }
};
