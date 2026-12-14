'use strict';

const digits = (value) => String(value == null ? '' : value)
  .split('@')[0].split(':')[0].replace(/\D/g, '');

/**
 * Identifie l'expediteur reel d'un message, quel que soit le format WhatsApp
 * utilise (@s.whatsapp.net, @lid, :device, PN / LID alternatifs).
 * Tous les identifiants connus sont exposes dans `ids` pour que les
 * verifications d'admin, de proprietaire de session et de dedupe restent
 * fiables quand deux sessions differentes voient le meme utilisateur.
 */
const resolveSender = (sock, msg) => {
  const key = (msg && msg.key) || {};
  const fromMe = !!key.fromMe;
  const chatJid = key.remoteJid || '';

  const candidates = [
    key.participant,
    key.participantPn,
    key.participantAlt,
    key.senderPn,
    key.remoteJidAlt,
    msg && msg.participant
  ];
  // En discussion privee, WhatsApp ne renseigne pas toujours `participant` :
  // dans ce cas seulement, le remoteJid identifie l'expediteur.
  // En groupe, remoteJid est le groupe : ne jamais l'ajouter aux IDs expediteur,
  // sinon deux utilisateurs differents partagent la meme cle de dedupe.
  if (!chatJid.endsWith('@g.us') && !candidates.some(Boolean)) candidates.push(chatJid);

  const ids = [];
  const seen = new Set();
  for (const value of candidates) {
    if (!value) continue;
    for (const id of [String(value), digits(value)]) {
      if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
    }
  }

  // Priorise un numero téléphonique lisible quand WhatsApp fournit un PN.
  const number = digits(key.participantPn || key.senderPn || key.remoteJidAlt || key.participant || chatJid);
  const jid = String(key.participant || chatJid || '');

  return {
    jid,
    number,
    chatJid,
    isGroup: chatJid.endsWith('@g.us'),
    isFromMe: fromMe,
    ids,
    isOwner: false,
    isBotAdmin: false,
    isAdmin: false
  };
};

const botIdentities = (sock) => {
  const u = (sock && sock.user) || {};
  const values = [u.id, u.lid, u.phoneNumber, u.pn];
  const out = [];
  const seen = new Set();
  for (const value of values) {
    if (!value) continue;
    for (const id of [String(value), digits(value)]) {
      if (id && !seen.has(id)) { seen.add(id); out.push(id); }
    }
  }
  return out;
};

module.exports = { resolveSender, botIdentities };
