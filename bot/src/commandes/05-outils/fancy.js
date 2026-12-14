'use strict';
const style = require('../../config/style');

const fontStyles = [
  { name: 'Gothique', transform: text => text.replace(/[a-zA-Z]/g, c => String.fromCodePoint(c.charCodeAt(0) + (c >= 'a' ? 120172 : 120120))) },
  { name: 'Bulle', transform: text => text.replace(/[a-zA-Z]/g, c => String.fromCodePoint(c.charCodeAt(0) + (c >= 'a' ? 124019 : 123967))) },
  { name: 'Gras Script', transform: text => text.replace(/[a-zA-Z]/g, c => String.fromCodePoint(c.charCodeAt(0) + (c >= 'a' ? 120003 : 119951))) },
  { name: 'Double Ligne', transform: text => text.replace(/[a-zA-Z]/g, c => String.fromCodePoint(c.charCodeAt(0) + (c >= 'a' ? 120081 : 120029))) },
  { name: 'Monospace', transform: text => text.replace(/[a-zA-Z0-9]/g, c => String.fromCodePoint(c.charCodeAt(0) + (c >= 'a' ? 120367 : c >= 'A' ? 120315 : 120778))) }
];

module.exports = {
  name: 'fancy',
  aliases: ['font', 'styletext', 'police'],
  category: 'outils',
  description: 'Convertit un texte en plusieurs styles typographiques artistiques',
  async execute(sock, m, from, args) {
    const text = args.join(' ').trim();
    if (!text) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_353'), 'Exemple : .fancy Djousse Tech']) });
    }

    const lines = [
      `🔤 Texte d'origine : ${text}`,
      ''
    ];

    fontStyles.forEach((fs, i) => {
      try {
        lines.push(`✨ ${i + 1}. ${fs.name} :`);
        lines.push(`   ${fs.transform(text)}`);
        lines.push('');
      } catch (e) {}
    });

    const output = style.box('CONVERTISSEUR DE STYLE - DJOUSSE TECH MD', lines);
    await sock.sendMessage(from, { text: output });
  }
};
