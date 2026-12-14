'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'shorturl',
  aliases: ['tinyurl', 'reducteur', 'shorten'],
  category: 'outils',
  description: 'Raccourcit une URL longue via TinyURL',
  async execute(sock, m, from, args) {
    const url = args[0];
    if (!url || !/^https?:\/\//i.test(url)) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_358'), 'Exemple : .shorturl https://example.com/longue-page']) });
    }

    try {
      const res = await axios.get(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`, { timeout: 8000 });
      const short = String(res.data).trim();

      const lines = [
        `🔗 URL d'origine : ${url}`,
        `✨ URL raccourcie : ${short}`
      ];

      const text = style.box('RACCOURCISSEUR D\'URL - DJOUSSE TECH MD', lines);
      await sock.sendMessage(from, { text });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_210') + e.message]) });
    }
  }
};
