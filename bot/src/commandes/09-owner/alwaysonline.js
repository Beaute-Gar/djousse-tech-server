'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const db = require('../../lib/database');
const { isOwner } = require('../../lib/auth');

module.exports = {
  name: 'alwaysonline',
  aliases: ['online'],
  category: 'owner',
  description: 'Garde la présence du bot en ligne (on/off)',
  async execute(sock, m, from, args) {
    if (!isOwner(sock, m, config, from)) return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_002')]) });
    const toggle = (args[0] || '').toLowerCase();
    if (!['on', 'off'].includes(toggle)) {
      const cur = db.getSetting('alwaysonline') === true ? 'on' : 'off';
      return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_067', { p1: cur }), 'Usage : .alwaysonline on/off']) });
    }
    db.setSetting('alwaysonline', toggle === 'on');
    if (toggle === 'on') await sock.sendPresenceUpdate('available').catch(() => {});
    await sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_066', { p1: (toggle === 'on' ? style.tInfo('commands.on_m') : style.tInfo('commands.off_m')) })]) });
  }
};
