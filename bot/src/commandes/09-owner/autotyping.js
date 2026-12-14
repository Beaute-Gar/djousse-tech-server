'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const db = require('../../lib/database');
const { isOwner } = require('../../lib/auth');

module.exports = {
  name: 'autotyping',
  aliases: ['typing'],
  category: 'owner',
  description: 'Active/desactive l\'indicateur "en train d\'écrire" (on/off)',
  async execute(sock, m, from, args) {
    if (!isOwner(sock, m, config, from)) return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_002')]) });
    const toggle = (args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(toggle)) {
      const cur = db.getSetting('autotyping') === true ? 'on' : 'off';
      return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_088', { p1: cur }), 'Usage : .autotyping on/off']) });
    }
    db.setSetting('autotyping', toggle === 'on');
    await sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_087', { p1: (toggle === 'on' ? style.tInfo('commands.on_m') : style.tInfo('commands.off_m')) })]) });
  }
};
