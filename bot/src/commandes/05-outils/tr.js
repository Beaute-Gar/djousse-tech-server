'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'tr',
  aliases: ['translate', 'traduction', 'traduire'],
  category: 'outils',
  description: 'Traduit un texte dans la langue choisie',
  async execute(sock, m, from, args) {
    if (!args.length) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_343'), 'Exemple : .tr en Bonjour comment vas-tu ?']) });
    }

    let targetLang = 'fr';
    let textToTranslate = '';

    if (args[0].length === 2 || args[0].length === 3) {
      targetLang = args[0].toLowerCase();
      textToTranslate = args.slice(1).join(' ');
    } else {
      textToTranslate = args.join(' ');
    }

    const quotedText = m.message?.extendedTextMessage?.contextInfo?.quotedMessage?.conversation ||
                       m.message?.extendedTextMessage?.contextInfo?.quotedMessage?.extendedTextMessage?.text;

    if (!textToTranslate && quotedText) {
      textToTranslate = quotedText;
    }

    if (!textToTranslate.trim()) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_354')]) });
    }

    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(textToTranslate)}`;
      const res = await axios.get(url, { timeout: 8000 });
      const translatedText = res.data[0]?.map(item => item[0]).join('') || 'Échec de traduction';
      const detectedLang = res.data[2] || 'auto';

      const lines = [
        `🌐 Langue source : ${detectedLang.toUpperCase()} ➡️ Cible : ${targetLang.toUpperCase()}`,
        '',
        `📝 Texte original : ${textToTranslate}`,
        `✨ Traduction : ${translatedText}`
      ];

      const output = style.box('TRADUCTION - DJOUSSE TECH MD', lines);
      await sock.sendMessage(from, { text: output });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_155') + e.message]) });
    }
  }
};
