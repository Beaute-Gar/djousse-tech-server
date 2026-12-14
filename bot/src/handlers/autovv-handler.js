'use strict';
const db = require('../lib/database');
const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const {
  getStoredMedia,
  findStoredAnyChat,
  buildMessageFromDescriptor,
  describeMedia,
  hasDownloadKeys,
  isViewOnceMessage,
} = require('./antidelete-handler');

async function handleAutoViewOnce(sock, m) {
  if (!m || !m.message) return;
  if (!isViewOnceMessage(m)) return;

  const from = m.key && m.key.remoteJid;
  if (!from) return;

  // Auto-vv ÉTEINT par défaut (v5.5.62) : aucun renvoi dans la discussion
  // sauf activation explicite .autovv on dans ce chat (vv_auto_<chat>=true).
  // Exception : quand l'antiview est actif, il intercepte en silence et
  // renvoie en DM privé — l'auto-vv ne doit alors RIEN afficher dans la
  // discussion d'origine (la capture reste conservée pour .vv).
  let isEnabled = db.getSetting('vv_auto_' + from) === true;
  try {
    if (db.getSetting('antiview_enabled', true)) {
      console.log('[AUTO-VV] antiview actif : renvoi dans la discussion supprimé (capture conservée):', m.key.id);
      return;
    }
  } catch (e) {}

  // Interrupteur global « Vue unique automatique » (app + .autoview) :
  // éteint = aucun renvoi automatique, quel que soit le réglage du chat.
  // (La capture reste active : .love manuel continue de fonctionner.)
  if (db.getSetting('autoview', true) === false) {
    console.log('[AUTO-VV] vue unique automatique désactivée (réglage global):', m.key.id);
    return;
  }

  const info = describeMedia(m);
  if (!info.type || !info.media) {
    console.log('[AUTO-VV] vue unique illisible:', from, m.key && m.key.id);
    return;
  }

  let buffer = null;
  let stored = getStoredMedia(from, m.key.id);
  if (!stored) {
    const hit = findStoredAnyChat(m.key.id);
    stored = hit && hit.bufferData;
  }
  if (stored && stored.buffer) {
    buffer = stored.buffer;
  }

  if (!buffer && hasDownloadKeys(info.media)) {
    try {
      buffer = await downloadMediaMessage(m, 'buffer', {}, {
        reuploadRequest: typeof sock.updateMediaMessage === 'function'
          ? (target) => sock.updateMediaMessage(target)
          : undefined
      });
    } catch (e) {
      console.log('[AUTO-VV] téléchargement direct échoué:', String((e && e.message) || e).slice(0, 160));
    }
  }

  if (!buffer || !buffer.length) {
    console.log('[AUTO-VV]', isEnabled ? 'activé mais média pas encore récupérable :' : 'désactivé pour ce chat, média conservé en capture :', info.type, m.key.id,
      'mediaKey=' + (info.media.mediaKey && info.media.mediaKey.length ? 'oui' : 'ABSENT'));
    return;
  }

  if (!isEnabled) {
    console.log('[AUTO-VV] capture conservée, renvoi auto désactivé:', info.type, m.key.id, buffer.length + ' octets');
    return;
  }

  const type = info.type;
  const mimetype = info.media.mimetype || (stored && stored.mimetype);
  const caption = info.media.caption || '';
  const payload = { mimetype: mimetype || undefined };

  if (type === 'document') {
    payload.document = buffer;
    payload.fileName = info.media.fileName || 'fichier';
    payload.caption = caption ? caption + '\n\n📥 Vue unique interceptée' : '📥 Vue unique interceptée';
  } else if (type === 'audio') {
    payload.audio = buffer;
    payload.ptt = !!(stored && stored.ptt) || !!info.media.ptt;
  } else {
    payload[type] = buffer;
    payload.caption = caption
      ? caption + '\n\n📥 Vue unique interceptée'
      : '📥 Vue unique interceptée';
  }

  try {
    await sock.sendMessage(from, payload, { quoted: m });
    console.log('[AUTO-VV] vue unique renvoyée:', type, m.key.id, buffer.length + ' octets');
  } catch (e) {
    console.error('[AUTO-VV] Erreur envoi:', e.message);
  }
}

module.exports = { handleAutoViewOnce };
