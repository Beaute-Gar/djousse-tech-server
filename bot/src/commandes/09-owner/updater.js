'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const { isOwner } = require('../../lib/auth');
const { exec } = require('child_process');

module.exports = {
  name: 'updater',
  aliases: ['update'],
  category: 'owner',
  description: 'Vérifie/met à jour le bot depuis git (owner)',
  async execute(sock, m, from, args) {
    if (!isOwner(sock, m, config, from)) return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_002')]) });
    const doPull = (args[0] || '').toLowerCase() === 'now';
    const cmd = doPull ? 'git pull' : 'git fetch --all && git status -sb';
    exec(cmd, { cwd: process.cwd(), timeout: 60000 }, async (err, stdout, stderr) => {
      const out = (stdout || stderr || err?.message || 'Aucune sortie').slice(0, 3500);
      await sock.sendMessage(from, { text: style.renderInfo([doPull ? style.tInfo('commands.cmd_296') : style.tInfo('commands.cmd_305'), '', out]) });
    });
  }
};
