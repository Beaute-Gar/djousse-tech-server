'use strict';
const style = require('../../config/style');

module.exports = {
  name: 'fetch',
  aliases: ['get', 'curl'],
  category: 'outils',
  description: 'Récupère le contenu d\'une URL (texte/JSON)',
  async execute(sock, m, from, args) {
    const url = (args[0] || '').trim();
    if (!/^https?:\/\//i.test(url)) return sock.sendMessage(from, { text: style.renderInfo(['Usage : .fetch <https://...>']) });
    if (/^https?:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/i.test(url)) {
      return sock.sendMessage(from, { text: style.renderError(['URL locale interdite.']) });
    }
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'DJOUSSE-TECH-MD/1.0' }, signal: AbortSignal.timeout(15000) });
      const type = res.headers.get('content-type') || '';
      const body = type.includes('application/json') ? JSON.stringify(await res.json(), null, 2) : await res.text();
      const out = body.length > 3500 ? body.slice(0, 3500) + '\n... (tronqué)' : body;
      await sock.sendMessage(from, { text: style.renderInfo([`URL: ${url}`, `Status: ${res.status}`, '', out]) });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_137') + e.message]) });
    }
  }
};
