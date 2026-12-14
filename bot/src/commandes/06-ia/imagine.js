'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');

module.exports = {
  name: 'imagine',
  aliases: ['imagine', 'dalle'],
  category: 'ia',
  description: 'Genere une image avec l\'IA (sans cle API)',
  async execute(sock, m, from, args) {
    const prompt = args.join(' ');
    if (!prompt) return sock.sendMessage(from, { text: style.renderInfo(['Usage : .imagine <description>']) });

    try {
      // API publique gratuite (Pollinations.ai)
      const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?nologo=true&width=1024&height=1024`;
      
      await sock.sendMessage(from, { 
        image: { url: url }, 
        caption: i18n.t('commands.cmd_198', { p1: prompt })
      });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_142', { p1: e.message })]) });
    }
  }
};
