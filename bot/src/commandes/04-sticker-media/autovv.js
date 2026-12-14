'use strict';
const style = require('../../config/style');
const db = require('../../lib/database');
const { isGroup, getGroupMeta, isAdmin } = require('../../lib/helpers');

module.exports = {
  name: 'autovv',
  aliases: ['auto-vv'],
  category: 'sticker-media',
  description: 'Active ou coupe le renvoi automatique des vues uniques dans cette discussion',
  async execute(sock, m, from, args) {
    if (from === 'status@broadcast') return;
    if (isGroup(from)) {
      const meta = await getGroupMeta(sock, from);
      if (!m.key.fromMe && !isAdmin(meta, m.key.participant)) {
        return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
      }
    } else if (!m.key.fromMe) {
      return sock.sendMessage(from, { text: style.tError('errors.owner_only') });
    }
    const key = `vv_auto_${from}`;
    const current = db.getSetting(key, false) === true;
    const word = String((args && args[0]) || '').toLowerCase();
    if (word === 'on' || word === 'off') {
      const val = word === 'on';
      db.setSetting(key, val);
      return sock.sendMessage(from, {
        text: style.renderSuccess([style.tSuccess(val ? 'automations.autovv_on' : 'automations.autovv_off')]),
      });
    }
    return sock.sendMessage(from, {
      text: style.renderInfo([
        style.tInfo(current ? 'automations.autovv_current_on' : 'automations.autovv_current_off'),
        style.tInfo('automations.autovv_usage'),
      ]),
    });
  },
};
