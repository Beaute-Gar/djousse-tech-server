'use strict';
const style = require('../../config/style');
const db = require('../../lib/database');
const { isGroup, getGroupMeta, isAdmin, getTarget } = require('../../lib/helpers');
const { phoneOf, pretty } = require('../../lib/phone');

module.exports = {
  name: 'resetwarn',
  category: 'protection',
  description: "Réinitialise les avertissements d'un membre",
  async execute(sock, m, from) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_005')]) });
    const meta = await getGroupMeta(sock, from);
    if (!meta) return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_007')]) });
    if (!isAdmin(meta, m.key.participant || from)) return sock.sendMessage(from, { text: style.renderError(['Admin uniquement.']) });

    const target = getTarget(m);
    if (!target || target === from) return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_341')]) });
    const warns = db.getSetting(`warns_${from}`, {});
    delete warns[target];
    db.setSetting(`warns_${from}`, warns);
    const label = pretty(phoneOf(sock, meta, target) || target);
    await sock.sendMessage(from, {
      text: style.renderSuccess([style.tSuccess('commands.cmd_090', { p1: label })]),
      mentions: [target]
    });
  }
};
