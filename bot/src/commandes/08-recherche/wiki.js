'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');

module.exports = {
  name: 'wiki',
  aliases: ['wikipedia'],
  category: 'recherche',
  description: 'Recherche un article sur Wikipedia',
  async execute(sock, m, from, args) {
    const query = args.join(' ');
    if (!query) return sock.sendMessage(from, { text: style.renderInfo(['Usage : .wiki <sujet>']) });

    try {
      const res = await fetch(`https://fr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(query)}`);
      if (!res.ok) throw new Error(i18n.t('commands.cmd_074'));
      
      const data = await res.json();
      const extract = data.extract || 'Aucun resume disponible.';
      
      await sock.sendMessage(from, { 
        text: style.box('WIKIPEDIA', [
          `Sujet : ${data.title}`,
          `Resume : ${extract}`
        ]) 
      });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_179', { p1: e.message })]) });
    }
  }
};
