'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'define',
  aliases: ['definition', 'dico', 'dict'],
  category: 'outils',
  description: 'Recherche la définition et la prononciation d\'un mot',
  async execute(sock, m, from, args) {
    const word = args.join(' ').trim();
    if (!word) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_355'), 'Exemple : .define hello']) });
    }

    try {
      const res = await axios.get(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, { timeout: 10000 });
      const data = res.data[0];

      if (!data || !data.meanings || !data.meanings.length) {
        return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_080', { p1: word })]) });
      }

      const meaning = data.meanings[0];
      const defObj = meaning.definitions[0] || {};
      const definition = defObj.definition || 'Non disponible';
      const example = defObj.example || null;
      const phonetics = data.phonetics?.find(p => p.text)?.text || 'Non disponible';
      const audioUrl = data.phonetics?.find(p => p.audio)?.audio || null;

      const lines = [
        `📖 Mot : ${data.word}`,
        `🗣️ Phonétique : ${phonetics}`,
        `📚 Classe : ${meaning.partOfSpeech || 'N/A'}`,
        `💡 Définition : ${definition}`
      ];

      if (example) lines.push(`✍️ Exemple : ${example}`);

      const text = style.box('DICTIONNAIRE - DJOUSSE TECH MD', lines);
      await sock.sendMessage(from, { text });

      if (audioUrl) {
        try {
          await sock.sendMessage(from, { audio: { url: audioUrl }, mimetype: 'audio/mpeg', ptt: true });
        } catch (audioErr) {}
      }
    } catch (e) {
      const msg = e.response && e.response.status === 404 ? `Mot "${word}" introuvable.` : e.message;
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_135', { p1: msg })]) });
    }
  }
};
