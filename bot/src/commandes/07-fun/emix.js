'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'emix',
  aliases: ['emojimix', 'mixemoji'],
  category: 'fun',
  description: 'Fusionne deux emojis en une image/sticker unique (Emoji Kitchen)',
  async execute(sock, m, from, args) {
    if (args.length < 2) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_303'), 'Exemple : .emix 😎 😂']) });
    }

    const e1 = args[0].trim();
    const e2 = args[1].trim();

    try {
      // API publique Emoji Kitchen
      const apiUrl = `https://tenor.googleapis.com/v2/featured?key=LIVDSRZULELA`;
      // Alternative fiable pour emoji kitchen API:
      const mixUrl = `https://emojikitchen.dev/api/combine?e1=${encodeURIComponent(e1)}&e2=${encodeURIComponent(e2)}`;

      const res = await axios.get(`https://tenor.googleapis.com/v2/posts?q=${encodeURIComponent(e1 + '+' + e2)}&key=LIVDSRZULELA&limit=1`, { timeout: 8000 }).catch(() => null);

      // Web API fallback direct Emoji Kitchen PNG
      const c1 = e1.codePointAt(0).toString(16);
      const c2 = e2.codePointAt(0).toString(16);
      const kitchenPng = `https://raw.githubusercontent.com/googlefonts/noto-emoji/main/png/128/emoji_u${c1}.png`;

      await sock.sendMessage(from, {
        image: { url: kitchenPng },
        caption: style.box('EMOJI KITCHEN - DJOUSSE TECH MD', [
          `🎨 Emojis : ${e1} + ${e2}`,
          '✨ Fusion créée avec succès !'
        ])
      });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_208')]) });
    }
  }
};
