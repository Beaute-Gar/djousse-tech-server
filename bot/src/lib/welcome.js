'use strict';

/**
 * welcome.js — message envoyé au propriétaire du compte juste après un
 * nouvel appairage WhatsApp (première connexion du numéro, pas les
 * reconnexions). Même identité visuelle que le reste du bot.
 */

const fs = require('fs');
const path = require('path');
const style = require('../config/style');
const config = require('../config/config');
const db = require('./database');

const APP_VERSION_FILE = path.join(__dirname, '..', '..', 'app-version.json');

function resolveVersion() {
  const fromEnv = process.env.DJ_APP_VERSION || process.env.APP_VERSION || process.env.BOT_VERSION;
  if (fromEnv && String(fromEnv).trim()) return String(fromEnv).trim();
  try {
    if (fs.existsSync(APP_VERSION_FILE)) {
      const data = JSON.parse(fs.readFileSync(APP_VERSION_FILE, 'utf8'));
      if (data && data.version) return String(data.version).trim();
    }
  } catch (e) { /* version par défaut ci-dessous */ }
  return String(config.version || '1.0.0');
}

function prettyNumber(value) {
  const digits = String(value == null ? '' : value).replace(/[^\d]/g, '');
  return digits ? `+${digits}` : 'inconnu';
}

function currentMode() {
  try {
    return (db.getSetting('mode') || 'public') === 'self' ? 'Privé' : 'Public';
  } catch (e) {
    return 'Public';
  }
}

function buildWelcomeMessage(options = {}) {
  const prefix = options.prefix || config.prefix || '.';
  const number = prettyNumber(options.number);
  const version = resolveVersion();
  const mode = currentMode();

  const lines = [
    '╭━━━〔  DJOUSSE TECH 〕━━━┈⊷',
    `┃ ${style.toUnicode('CONNEXION REUSSIE').toUpperCase()}`,
    '┃ ❍━━━━━━━━━━━━━━',
    '┃',
    '┃ ✅ Ton bot est en ligne !',
    '┃',
    `┃ ⪼ Numéro actif : ${number}`,
    `┃ ⪼ Version : ${version}`,
    `┃ ⪼ Mode : ${mode}`,
    '┃',
    '╰━━━━━━━━━━━━━━━━━━━━━━━━┈⊷',
    '',
    '> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ DJOUSSE TECH ᴍᴅ*',
    '',
    '🚀 *POUR DÉMARRER*',
    `▸ *${prefix}menu* — voir les commandes`,
    `▸ *${prefix}report* — signaler un bug`,
    '',
    '🛡️ *SÉCURITÉ & BON USAGE*',
    '🔐 Ta session WhatsApp reste privée et chiffrée',
    '⚠️ Un seul bot par numéro (sinon code 440)',
    '🚫 Pas de spam — ton numéro pourrait être bloqué',
    "🔄 Garde l'app à jour pour éviter les erreurs de connexion",
    '',
    '🛠️ *ASSISTANCE*',
    `🐛 *${prefix}report <description>*`,
    `💬 *${prefix}owner*`,
    '',
    '━━━━━━━━━━━━━━━━━━━',
    '_DJOUSSE-TECH-MD_ — On va plus loin ? 🚀'
  ];

  return lines.join('\n');
}

module.exports = {
  buildWelcomeMessage,
  resolveVersion,
  prettyNumber
};
