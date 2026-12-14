'use strict';
const axios = require('axios');
const style = require('../../config/style');

module.exports = {
  name: 'githubstalk',
  aliases: ['ghstalk', 'github'],
  category: 'recherche',
  description: 'Affiche les informations d\'un profil GitHub',
  async execute(sock, m, from, args) {
    const username = args[0];
    if (!username) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_359'), 'Exemple : .githubstalk octocat']) });
    }

    try {
      const res = await axios.get(`https://api.github.com/users/${encodeURIComponent(username)}`, {
        headers: { 'User-Agent': 'DJOUSSE-TECH-MD' },
        timeout: 10000
      });
      const data = res.data;

      const createdDate = data.created_at ? new Date(data.created_at).toLocaleDateString('fr-FR') : 'Inconnue';

      const lines = [
        `👤 Nom / Pseudo : ${data.name || data.login}`,
        `🔗 URL : ${data.html_url}`,
        `📝 Bio : ${data.bio || 'Non renseignée'}`,
        `🏢 Entreprise : ${data.company || 'Aucune'}`,
        `🏙️ Localisation : ${data.location || 'Non spécifiée'}`,
        `📊 Dépôts publics : ${data.public_repos}`,
        `👥 Abonnés : ${data.followers} | Abonnements : ${data.following}`,
        `📅 Créé le : ${createdDate}`
      ];

      const caption = style.box('PROFIL GITHUB - DJOUSSE TECH MD', lines);

      if (data.avatar_url) {
        await sock.sendMessage(from, {
          image: { url: data.avatar_url },
          caption
        });
      } else {
        await sock.sendMessage(from, { text: caption });
      }
    } catch (e) {
      const msg = e.response && e.response.status === 404 ? 'Utilisateur GitHub introuvable.' : e.message;
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_145', { p1: msg })]) });
    }
  }
};
