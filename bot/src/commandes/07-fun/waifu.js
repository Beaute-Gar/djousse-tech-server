'use strict';
const style = require('../../config/style');

// Plusieurs sources : si la premiere est indisponible, on essaie la suivante.
async function pickImage() {
  const sources = [
    async () => {
      const res = await fetch('https://api.waifu.pics/sfw/waifu', { signal: AbortSignal.timeout(10000) });
      const data = await res.json();
      return data && data.url;
    },
    async () => {
      const res = await fetch('https://nekos.best/api/v2/neko', { signal: AbortSignal.timeout(10000) });
      const data = await res.json();
      return data && data.results && data.results[0] && data.results[0].url;
    }
  ];
  for (const source of sources) {
    try {
      const url = await source();
      if (url) return url;
    } catch (e) { /* source suivante */ }
  }
  return null;
}

module.exports = {
  name: 'waifu',
  aliases: ['neko'],
  category: 'fun',
  description: 'Envoie une image waifu/anime aléatoire',
  async execute(sock, m, from) {
    try {
      const url = await pickImage();
      if (!url) throw new Error('services d’images indisponibles');
      await sock.sendMessage(from, { image: { url }, caption: style.renderSuccess([style.tSuccess('commands.cmd_369')]) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_178') + e.message]) });
    }
  }
};
