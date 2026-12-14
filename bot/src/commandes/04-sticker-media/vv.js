'use strict';

/**
 * .love (ex-.vv) — deverrouillage d'une vue unique, renvoi en DM privé
 * au numéro du bot (jamais dans la discussion), réaction œil sur l'original.
 *
 * Cascade courte et bornee :
 *   1. buffer deja capture (antidelete / autovv / .vv precedent),
 *   2. capture directe du message cible (telechargement + repli patche),
 *   3. recuperation serveur (placeholder resend + retry receipt) sur la
 *      meilleure copie connue (cache, descripteur persiste, citation).
 *
 * Une seule attente visible, puis succes ou echec honnete. Aucun blocage de
 * 60-80 s : le budget total reste inferieur a ~30 s.
 */

const style = require('../../config/style');
const {
  getStoredMedia,
  findStoredAnyChat,
  captureViewOnce,
} = require('../../handlers/antidelete-handler');
const {
  resolveViewOnceTarget,
  recoverViewOnce,
} = require('../../lib/viewonce-resolver');

const RECOVER_ROUNDS = 3;
const RECOVER_WAIT_MS = 20000; // jusqu'a ~40 s d'attente silencieuse (le serveur repond parfois lentement)

function normalize(data) {
  if (!data || !data.buffer || !data.buffer.length) return null;
  return {
    buffer: data.buffer,
    type: data.type || 'image',
    mimetype: data.mimetype || null,
    caption: data.caption || '',
    ptt: !!data.ptt,
    fileName: data.fileName || null,
    thumbnailOnly: !!data.thumbnailOnly,
  };
}

function readStored(target) {
  if (!target || !target.id) return null;
  let data = null;
  try { data = getStoredMedia(target.chatId, target.id); } catch (e) {}
  if (!data) {
    try {
      const hit = findStoredAnyChat(target.id);
      data = hit && hit.bufferData;
    } catch (e) {}
  }
  return normalize(data);
}

function buildPayload(result) {
  // Dernier recours MON-BOT-VV : seule la vignette a ete livree.
  if (result.thumbnailOnly) {
    return { image: result.buffer, mimetype: 'image/jpeg', caption: style.tError('errors.vv_thumbnail_only') };
  }
  const caption = result.caption
    ? `${result.caption}\n\n📥 *Vue unique déverrouillée*`
    : '📥 *Vue unique déverrouillée*';
  const mimetype = result.mimetype || undefined;

  if (result.type === 'video') {
    return { video: result.buffer, mimetype: mimetype || 'video/mp4', caption };
  }
  if (result.type === 'audio') {
    return {
      audio: result.buffer,
      mimetype: mimetype || 'audio/ogg; codecs=opus',
      ptt: !!result.ptt,
    };
  }
  if (result.type === 'document') {
    return {
      document: result.buffer,
      mimetype: mimetype || 'application/octet-stream',
      fileName: result.fileName || `vue_unique_${Date.now()}`,
      caption,
    };
  }
  if (result.type === 'sticker') {
    return { sticker: result.buffer };
  }
  return { image: result.buffer, mimetype: mimetype || 'image/jpeg', caption };
}

module.exports = {
  // Renommée .love (discrétion) : plus d'alias .vv/.rvo/.viewonce.
  name: 'love',
  aliases: [],
  category: 'sticker-media',
  description: 'Récupère et déverrouille une photo ou vidéo à vue unique',

  async execute(sock, m, from) {
    // Silence total dans la discussion : aucun texte (ni attente, ni erreur),
    // seuls des réactions (œil sur la vue unique, ✅/❌ sur la commande) et
    // le média en DM privé. Les échecs vont au journal uniquement.
    const target = resolveViewOnceTarget(m, from);
    if (!target) {
      console.log('[LOVE] aucune vue unique en citation');
      return;
    }

    // Signal immédiat : œil sur la vue unique des le départ (comme l'antiview).
    try {
      const tKey0 = target.message && target.message.key;
      const tChat0 = (tKey0 && tKey0.remoteJid) || target.chatId || from;
      if (tKey0) await sock.sendMessage(tChat0, { react: { text: '👁️', key: tKey0 } });
    } catch (e) {}

    try {
      // 1. Deja capture ?
      let result = readStored(target);

      // 2. Capture directe de la meilleure copie connue.
      if (!result && target.message) {
        try {
          result = normalize(await captureViewOnce(sock, target.message));
        } catch (e) {
          console.log('[VV] capture directe échouée:', String((e && e.message) || e).slice(0, 160));
        }
      }

      // 3. Recuperation serveur silencieuse (plusieurs tours, sans message).
      if (!result) {
        try {
          const recovered = await recoverViewOnce(sock, target.message, {
            rounds: RECOVER_ROUNDS,
            waitMs: RECOVER_WAIT_MS,
          });
          result = normalize(recovered);
        } catch (e) {
          console.log('[VV] récupération serveur échouée:', String((e && e.message) || e).slice(0, 160));
        }
      }

      // 4. Un tour de capture a pu aboutir pendant l'attente serveur.
      if (!result) result = readStored(target);

      if (!result) {
        console.log('[LOVE] récupération impossible pour', target.id);
        try { await sock.sendMessage(from, { react: { text: '❌', key: m.key } }); } catch (e) {}
        return;
      }

      // Réaction œil sur la vue unique d'origine : même signal automatique
      // que l'antiview (la discussion sait que c'est intercepté, sans média).
      try {
        const tKey = target.message && target.message.key;
        const tChat = (tKey && tKey.remoteJid) || target.chatId || from;
        if (tKey) await sock.sendMessage(tChat, { react: { text: '👁️', key: tKey } });
      } catch (e) {}

      // Renvoi PRIVÉ : conversation avec le numéro du bot (comme l'antiview),
      // jamais de média dans la discussion d'origine.
      const botNum = String((sock.user && sock.user.id) || '').split(':')[0].split('@')[0].replace(/\D/g, '');
      const dest = botNum ? botNum + '@s.whatsapp.net' : from;
      await sock.sendMessage(dest, buildPayload(result));
      try { await sock.sendMessage(from, { react: { text: '✅', key: m.key } }); } catch (e) {}
    } catch (err) {
      console.error('[LOVE ERROR]', err);
      try { await sock.sendMessage(from, { react: { text: '❌', key: m.key } }); } catch (e) {}
      return;
    }
  },
};
