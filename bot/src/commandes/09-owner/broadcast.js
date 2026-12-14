'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const config = require('../../config/config');

module.exports = {
  name: 'broadcast',
  category: 'owner',
  description: 'Envoie un message a tous les groupes ou le bot est present',
  async execute(sock, m, from, args) {
    if (!require('../../lib/auth').isOwner(sock, m, config, from)) {
      return sock.sendMessage(from, { text: style.renderError(['Reserve au proprietaire.']) });
    }
    const message = args.join(' ');
    if (!message) return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_331')]) });

    try {
      const groups = await sock.groupFetchAllParticipating();
      const groupIds = Object.keys(groups);
      await sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_121', { p1: groupIds.length })]) });

      for (const id of groupIds) {
        await sock.sendMessage(id, { text: i18n.t('commands.cmd_052', { p1: message }) });
        await new Promise(r => setTimeout(r, 2000)); // Anti-spam delay
      }
      await sock.sendMessage(from, { text: style.renderSuccess(['Diffusion terminee.']) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_128', { p1: e.message })]) });
    }
  }
};
