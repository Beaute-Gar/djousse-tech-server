'use strict';
// Gestion de la presence (online, typing, recording)

async function setPresence(sock, jid, type = 'available') {
  try {
    await sock.sendPresenceUpdate(type, jid);
  } catch (e) {
    // Ignore silencieusement
  }
}

// Attend un delai humanise (min-max ms) sans bloquer en cas d'erreur.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Simule la frappe ("composing...") avant d'envoyer, pour un comportement
 * plus naturel. Le delai est proportionnel a la longueur du texte.
 * @returns le resultat de l'envoi.
 */
async function sendWithTyping(sock, jid, content, opts) {
  const text = (content && (content.text || content.caption)) || '';
  const delay = Math.min(3000, 400 + text.length * 15) + Math.floor(Math.random() * 400);
  try { await sock.sendPresenceUpdate('composing', jid); } catch (e) {}
  await sleep(delay);
  try {
    const res = await sock.sendMessage(jid, content, opts);
    try { await sock.sendPresenceUpdate('paused', jid); } catch (e) {}
    return res;
  } catch (e) {
    try { await sock.sendPresenceUpdate('paused', jid); } catch (_) {}
    throw e;
  }
}

module.exports = { setPresence, sendWithTyping };
