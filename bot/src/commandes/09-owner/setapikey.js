'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const db = require('../../lib/database');

// Clés API gérées depuis le DM privé du propriétaire : stockées en base sur
// l'appareil (jamais dans l'APK), appliquées à process.env immédiatement.
// Usage : .setapikey (statut) | .setapikey <service> <clé> | .setapikey <service> off
// v5.5.59 : seuls les services testés OK le 12/12/2026 subsistent
// (Gemini, Groq, OpenRouter, ElevenLabs, GNews, OMDb, Serper = HTTP 200).
// Retirés (aucune clé valide / API fermée) : mistral, anthropic, openai,
// removebg (API sunset 403), webz, sportmonks.
const SERVICES = {
  gemini: 'GEMINI_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
  gnews: 'GNEWS_API_KEY',
  omdb: 'OMDB_API_KEY',
  serper: 'SERPER_API_KEY',
  djousseurl: 'DJOUSSE_AI_URL',
  djoussetoken: 'DJOUSSE_AI_TOKEN',
  djoussedtm: 'DJOUSSE_AI_DTM',
  djoussecode: 'DJOUSSE_AI_CODE'
};

function isConfigured(envName) {
  try {
    const v = db.getSetting(envName, null);
    if (v !== null && v !== undefined && String(v).trim() !== '') return true;
  } catch (e) {}
  return !!String(process.env[envName] || '').trim();
}

module.exports = {
  name: 'setapikey',
  aliases: ['apikeys', 'clesapi'],
  category: 'owner',
  description: 'Gère les clés API (IA, voix, news...) en DM privé',
  async execute(sock, m, from, args) {
    if (!require('../../lib/auth').isOwner(sock, m, config, from)) {
      return sock.sendMessage(from, { text: style.renderError(['Reserve au proprietaire.']) });
    }
    const svc = String((args && args[0]) || '').toLowerCase().trim();
    const isGroup = String(from || '').endsWith('@g.us');

    if (!svc || svc === 'status' || svc === 'list' || svc === 'liste') {
      const lines = ['🔑 *Clés API configurées*', ''];
      for (const [name, envName] of Object.entries(SERVICES)) {
        lines.push(`${isConfigured(envName) ? '✅' : '⬜'} ${name}`);
      }
      lines.push('', 'Pose en DM privé : .setapikey <service> <clé>');
      lines.push('Retrait : .setapikey <service> off');
      return sock.sendMessage(from, { text: style.renderInfo(lines) });
    }

    const envName = SERVICES[svc];
    if (!envName) {
      return sock.sendMessage(from, {
        text: style.renderError([`Service inconnu : ${svc}`, 'Services : ' + Object.keys(SERVICES).join(', ')])
      });
    }

    const val = String((args && args[1]) || '').trim();
    if (!val) {
      return sock.sendMessage(from, {
        text: style.renderError([`Usage : .setapikey ${svc} <clé>`, 'En DM privé uniquement.'])
      });
    }
    if (isGroup) {
      return sock.sendMessage(from, {
        text: style.renderError(['⛔ Clé refusée dans un groupe : passe en DM privé avec le bot.'])
      });
    }

    if (val.toLowerCase() === 'off') {
      db.setSetting(envName, '');
      delete process.env[envName];
      return sock.sendMessage(from, {
        text: style.renderSuccess([`Clé ${svc} effacée.`])
      });
    }

    db.setSetting(envName, val);
    process.env[envName] = val;
    return sock.sendMessage(from, {
      text: style.renderSuccess([`Clé ${svc} enregistrée (${val.length} caractères).`])
    });
  }
};
