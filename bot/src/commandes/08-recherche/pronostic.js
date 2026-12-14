'use strict';

// Adaptateur du module ESM plugins/pronostic pour le chargeur CommonJS du bot.
// Aucune nouvelle connexion WhatsApp, aucun envoi automatique : la reponse part
// uniquement dans le chat qui a appele la commande.
const path = require('path');
const { pathToFileURL } = require('url');

const ENGINE_URL = pathToFileURL(path.join(__dirname, '../../../plugins/pronostic/index.js')).href;
let enginePromise = null;

function loadEngine() {
  if (!enginePromise) {
    enginePromise = import(ENGINE_URL).catch(err => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

module.exports = {
  name: 'pronostic',
  aliases: [],
  category: 'recherche',
  description: 'Pronostic football avance : modele Poisson + cotes du marche, sans publication automatique',
  async execute(sock, m, from, args = []) {
    const reply = text => sock.sendMessage(from, { text }, { quoted: m });
    try {
      const { handlePronostic } = await loadEngine();
      await handlePronostic({ args: Array.isArray(args) ? args : [], reply });
    } catch (error) {
      console.error('[PRONOSTIC]', error && error.stack ? error.stack : error);
      await reply('Erreur du module pronostic : ' + (error && error.message ? error.message : 'inconnue'));
    }
  }
};
