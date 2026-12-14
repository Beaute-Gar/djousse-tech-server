'use strict';

const style = require('../../config/style');
const auth = require('../../lib/auth');
const db = require('../../lib/database');
const antiview = require('../../handlers/antiview-handler');

// Seul le proprietaire de CETTE session peut activer l'interception :
// sans ce garde, n'importe quel membre pourrait recevoir en DM les vues
// uniques des autres. Meme garde que .self/.public (lib/session-mode).
function isSessionOwner(sock, m) {
  if (sock && typeof sock.isSessionOwner === 'boolean') return sock.isSessionOwner;
  if (m && m.key && m.key.fromMe) return true;
  const bot = auth.getBotNumber(sock);
  if (!bot) return false;
  return auth.senderCandidates(m, m && m.key && m.key.remoteJid).includes(bot);
}

function numOf(jid) {
  return String(jid || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}

// Qui peut (des)activer antiview et choisir le DM destinataire :
// - le proprietaire de la session (fromMe / identite du bot) ;
// - le destinataire deja enregistre (antiview_owner) ;
// - en DM PRIVE uniquement : le premier interlocuteur, quand aucun
//   destinataire n'est encore enregistre (ou que l'ancien est l'auto-chat
//   du bot) — c'est le reglage initial de l'operateur depuis son propre DM.
// Jamais depuis un groupe par un tiers : personne ne peut detourner les
// vues uniques des autres vers son DM.
function canManageAntiview(sock, m, from) {
  if (isSessionOwner(sock, m)) return true;
  let stored = null;
  try { stored = db.getSetting('antiview_owner', null); } catch (e) {}
  const storedNum = numOf(stored);
  if (storedNum) {
    try {
      const cands = auth.senderCandidates(m, from).map(numOf);
      if (cands.includes(storedNum)) return true;
    } catch (e) {}
  }
  const isGroup = String(from || '').endsWith('@g.us');
  if (!isGroup) {
    const botNum = numOf(auth.getBotNumber(sock) || '');
    if (!storedNum || (botNum && storedNum === botNum)) return true;
  }
  return false;
}

module.exports = {
  name: 'antiview',
  aliases: ['antivue', 'spyview'],
  category: 'sticker-media',
  description: 'Active/désactive l\'interception des vues uniques → renvoi en DM au propriétaire',

  async execute(sock, m, from, args) {
    if (!canManageAntiview(sock, m, from)) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_022')]) });
    }

    // Le proprietaire destinataire = l'expediteur de la commande :
    // depuis un groupe : participant ; en DM : remoteJid.
    const isGroup = String(from).endsWith('@g.us');
    const rawOwner = isGroup
      ? ((m.key && m.key.participant) || (m.message && m.message.extendedTextMessage && m.message.extendedTextMessage.contextInfo && m.message.extendedTextMessage.contextInfo.participant) || from)
      : from;
    const ownerJid = String(rawOwner || '').split(':')[0];

    // Destination = le DM prive de l'operateur (conversation privee avec
    // le bot). Si la commande part de l'auto-chat du bot lui-meme (ou de
    // l'UI), ne pas ecraser un destinataire DM deja enregistre.
    const botNum = numOf(auth.getBotNumber(sock) || '');
    let storedOwner = null;
    try { storedOwner = db.getSetting('antiview_owner', null); } catch (e) {}
    const ownerIsSelf = !!(botNum && numOf(ownerJid) === botNum);
    const storedIsUsable = !!(storedOwner && numOf(storedOwner) && numOf(storedOwner) !== botNum);
    const effectiveOwner = (ownerIsSelf && storedIsUsable) ? null : ownerJid;
    const displayJid = effectiveOwner || storedOwner || ownerJid;
    const ownerNum = String(displayJid || '').split('@')[0].split(':')[0].replace(/\D/g, '');

    const sub = String((args && args[0]) || '').toLowerCase();

    if (sub === 'off' || sub === 'stop' || sub === '0') {
      antiview.setEnabled(false, effectiveOwner);
      // Réaction seule, aucun texte dans la discussion.
      await sock.sendMessage(from, { react: { text: '⭕', key: m.key } });
      return;
    }

    // Activer (par defaut, et aussi si .antiview on)
    antiview.setEnabled(true, effectiveOwner);
    antiview.attach(sock);

    // Réaction seule : aucun message de confirmation dans la discussion.
    await sock.sendMessage(from, { react: { text: '✅', key: m.key } });
    return;
  },
};
