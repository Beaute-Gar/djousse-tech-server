'use strict';
const style = require('../../config/style');

module.exports = {
  name: 'say',
  aliases: ['tts', 'parle', 'dit'],
  category: 'outils',
  description: 'Convertit un texte en synthèse vocale (audio)',
  async execute(sock, m, from, args) {
    if (!args.length) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_350'), style.tError('commands.cmd_181')]) });
    }

    let lang = 'fr';
    let textToSpeak = args.join(' ');

    if (args[0].length === 2 && ['fr', 'en', 'es', 'de', 'it', 'pt', 'ar', 'ja'].includes(args[0].toLowerCase())) {
      lang = args[0].toLowerCase();
      textToSpeak = args.slice(1).join(' ');
    }

    if (!textToSpeak.trim()) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_357')]) });
    }

    try {
      const encodedText = encodeURIComponent(textToSpeak.slice(0, 200));
      const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodedText}&tl=${lang}&client=tw-ob`;

      await sock.sendMessage(from, {
        audio: { url: ttsUrl },
        mimetype: 'audio/mp4',
        ptt: true
      }, { quoted: m });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_171') + e.message]) });
    }
  }
};
