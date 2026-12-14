'use strict';
const style = require('../../config/style');
const config = require('../../config/config');

module.exports = {
  name: 'repo',
  aliases: ['source', 'script'],
  category: 'general',
  description: 'Affiche les infos du dépôt/projet du bot',
  async execute(sock, m, from) {
    const repo = process.env.REPO_URL || 'https://github.com/Beaute-Gar/Beaute-Gar-DJOUSSE-TECH-MD';
    await sock.sendMessage(from, { text: style.renderInfo([`*${config.botName}*`, `Version : ${config.version}`, `Repo : ${repo}`]) });
  }
};
