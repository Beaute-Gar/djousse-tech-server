'use strict';

/**
 * Mode SELF/PUBLIC par session.
 *
 * La source de verite est la meme que celle utilisee par les commandes
 * .self / .public (lib/mode.js) : la cle "mode:<numero>" dans settings.json.
 * Le handler recoit un identifiant de session qui peut etre :
 *   - "13679903363:47@s.whatsapp.net" (sock.user.id)
 *   - "13679903363" (nom de dossier / numero)
 * On extrait donc toujours les chiffres avant "@" et avant ":".
 */
const db = require('./database');

const digits = (value) => {
  // Accepte un numero brut, un JID, une entree de session {number|key}
  // ou un socket Baileys (cas des commandes .self/.public qui passent sock).
  let cand = value;
  if (cand && typeof cand === 'object') {
    cand = (cand.user && cand.user.id) || cand.number || cand.key || '';
  }
  return String(cand == null ? '' : cand).split('@')[0].split(':')[0].replace(/\D/g, '');
};

function getMode(sessionId) {
  const n = digits(sessionId);
  return (n && db.getSetting('mode:' + n)) || db.getSetting('mode') || 'public';
}

function setMode(sessionId, mode) {
  if (mode !== 'self' && mode !== 'public') throw new Error('Mode invalide : ' + mode);
  const n = digits(sessionId);
  db.setSetting(n ? 'mode:' + n : 'mode', mode);
  return mode;
}

module.exports = { getMode, setMode, digits };
