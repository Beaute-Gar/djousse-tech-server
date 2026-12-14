'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'npm',
  aliases: ['npmsearch', 'package'],
  category: 'outils',
  description: 'Recherche un paquet sur le registre NPM',
  async execute(sock, m, from, args) {
    const pkgName = args.join(' ').trim();
    if (!pkgName) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_352'), 'Exemple : .npm express']) });
    }

    try {
      const res = await axios.get(`https://registry.npmjs.org/${encodeURIComponent(pkgName)}`, { timeout: 10000 });
      const data = res.data;

      const latestVersion = data['dist-tags']?.latest || 'Inconnue';
      const description = data.description || 'Aucune description fournie.';
      const license = data.license || 'Non spécifiée';
      const homepage = data.homepage || `https://www.npmjs.com/package/${pkgName}`;
      const repoUrl = data.repository?.url ? String(data.repository.url).replace(/^git\+/, '') : 'Non disponible';

      const lines = [
        `📦 Paquet : ${pkgName}`,
        `📌 Version actuelle : ${latestVersion}`,
        `📄 Description : ${description}`,
        `📜 Licence : ${license}`,
        `🔗 NPM : https://www.npmjs.com/package/${pkgName}`,
        `💻 Dépôt : ${repoUrl}`
      ];

      const text = style.box('RECHERCHE NPM - DJOUSSE TECH MD', lines);
      await sock.sendMessage(from, { text });
    } catch (e) {
      const msg = e.response && e.response.status === 404 ? 'Paquet NPM introuvable.' : e.message;
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_160', { p1: msg })]) });
    }
  }
};
