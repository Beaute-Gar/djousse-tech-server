'use strict';

/**
 * antiview-handler.js — Intercepteur global des messages "vue unique".
 *
 * Quand il est active (.antiview on), chaque vue unique recue sur la session
 * est capturee (meme machinerie que .vv : cache antidelete, captureViewOnce
 * avec tours PDO/retry, telechargement patche) puis RENVOYEE en DM au
 * proprietaire du bot, avec l'expediteur, le chat d'origine et le type.
 *
 * Etat persistant en base (settings) : antiview_enabled / antiview_owner.
 * Le listener est branche une fois par socket au demarrage (index.js) et
 * ne fait rien tant que l'etat n'est pas active.
 */

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const db = require('../lib/database');
const i18n = require('../lib/i18n');
const {
  getStoredMedia,
  findStoredAnyChat,
  captureViewOnce,
  describeMedia,
  patchForDownload,
  isViewOnceMessage,
} = require('./antidelete-handler');

const state = {
  loaded: false,
  enabled: false,
  ownerJid: null,
  processedIds: new Set(),
  maxCache: 500,
};

function loadState() {
  if (state.loaded) return;
  state.loaded = true;
  try {
    state.enabled = !!(db && db.getSetting('antiview_enabled', true)); // v5.5.62 : actif par défaut (off explicite respecté)
    state.ownerJid = (db && db.getSetting('antiview_owner', null)) || null;
  } catch (e) { /* base indisponible au premier demarrage */ }
}

function setEnabled(on, ownerJid) {
  loadState();
  state.enabled = !!on;
  if (ownerJid) state.ownerJid = String(ownerJid);
  try {
    if (db) {
      db.setSetting('antiview_enabled', state.enabled);
      if (state.ownerJid) db.setSetting('antiview_owner', state.ownerJid);
    }
  } catch (e) {}
  return state.enabled;
}

function rememberId(id) {
  if (!id) return;
  state.processedIds.add(id);
  if (state.processedIds.size > state.maxCache) {
    const it = state.processedIds.values();
    for (let i = 0; i < 100; i++) state.processedIds.delete(it.next().value);
  }
}

function numOfJid(j) {
  return String(j || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}

function normalizeDest(jid) {
  if (!jid) return null;
  const s = String(jid);
  if (!s.includes('@')) return s.replace(/\D/g, '') + '@s.whatsapp.net';
  return s.split(':')[0];
}

// Destination des renvois : le DM prive de l'operateur (la conversation
// privee avec le bot), JAMAIS l'auto-chat du bot ni le chat d'origine.
// Priorite : destinataire enregistre explicite (.antiview on en DM),
// sinon le dernier DM prive vu (antiview_last_dm).
function ownerDestination(sock) {
  const botIds = new Set();
  try {
    if (sock && sock.user) {
      if (sock.user.id) botIds.add(numOfJid(sock.user.id));
      if (sock.user.lid) botIds.add(numOfJid(sock.user.lid));
    }
  } catch (e) {}
  const isSelf = (j) => { const n = numOfJid(j); return !!(n && botIds.has(n)); };
  let owner = state.ownerJid;
  try { owner = (db && db.getSetting('antiview_owner', owner)) || owner; } catch (e) {}
  if (owner && !isSelf(owner)) return normalizeDest(owner);
  let lastDm = null;
  try { lastDm = db && db.getSetting('antiview_last_dm', null); } catch (e) {}
  if (lastDm && !isSelf(lastDm)) return normalizeDest(lastDm);
  return owner ? normalizeDest(owner) : null;
}

// Destination prioritaire : le numéro de la session (le bot lui-même) —
// les renvois arrivent dans la conversation privée avec le bot sur le
// téléphone principal du compte. Repli : destinataire enregistré / dernier
// DM (LID résolu en PN quand le mapping est connu).
async function resolveDestination(sock) {
  try {
    const myId = sock && sock.user && sock.user.id;
    const myNum = numOfJid(myId);
    if (myNum) return myNum + '@s.whatsapp.net';
  } catch (e) {}
  const dest = ownerDestination(sock);
  if (!dest || !dest.endsWith('@lid')) return dest;
  try {
    const mapping = sock && sock.signalRepository && sock.signalRepository.lidMapping;
    if (mapping && typeof mapping.getPNForLID === 'function') {
      const pn = await mapping.getPNForLID(dest);
      if (pn) return normalizeDest(String(pn));
    }
  } catch (e) {}
  return dest;
}

async function handleIncomingMessage(sock, m) {
  loadState();
  // Relire la base a chaque message : l'etat peut avoir ete change via
  // l'interface ou un redemarrage sans recharger ce module.
  try {
    state.enabled = !!(db && db.getSetting('antiview_enabled', state.enabled));
    state.ownerJid = (db && db.getSetting('antiview_owner', state.ownerJid)) || state.ownerJid;
  } catch (e) {}
  if (!state.enabled) return;
  // Interrupteur global « Vue unique automatique » (app + .autoview) :
  // éteint = AUCUNE interception automatique, antiview inclus.
  // (.love manuel reste fonctionnel : il ne passe pas par ce handler.)
  try {
    if (db.getSetting('autoview', true) === false) return;
  } catch (e) {}
  if (!m || !m.message) return;
  if (m.key && m.key.fromMe) {
    // fromMe via le bot lui-meme (.toviewonce) : ne pas re-intercepter.
    // fromMe depuis le telephone principal du compte (companion) : a
    // intercepter comme les vues uniques des autres — sinon l'antiview
    // ne voit jamais les vues uniques envoyees par le proprietaire.
    const sentByBot = !!(sock && sock._botSentViewOnce && m.key.id && sock._botSentViewOnce.has(m.key.id));
    if (sentByBot) return;
  }
  if (!isViewOnceMessage(m)) return;

  const info = describeMedia(m);
  if (!info.type) return; // vue unique texte : rien a renvoyer

  const msgId = m.key && m.key.id;
  if (!msgId || state.processedIds.has(msgId)) return;
  rememberId(msgId);

  const chatJid = (m.key && m.key.remoteJid) || '';
  const isGroup = chatJid.endsWith('@g.us');
  const sender = isGroup ? ((m.key && m.key.participant) || chatJid) : chatJid;
  const senderName = m.pushName || String(sender).split('@')[0];
  const where = i18n.t(isGroup ? 'commands.antiview_group' : 'commands.antiview_dm');
  const dest = await resolveDestination(sock);
  if (!dest) return;

  try {
    // Signal automatique d'interception : réaction 👁️ sur la vue unique
    // d'origine (aucun autre message dans la discussion, le média part
    // uniquement dans le DM du proprietaire).
    try { await sock.sendMessage(chatJid, { react: { text: '👁️', key: m.key } }); } catch (e) {}
    let buffer = null;
    let type = info.type;
    let mimetype = info.media && info.media.mimetype;
    let captionBase = (info.media && (info.media.caption || info.media.fileName)) || '';
    let ptt = !!(info.media && info.media.ptt);

    // 1) Cache des captures precedentes (autovv / .vv deja passes).
    let stored = null;
    try { stored = getStoredMedia(chatJid, msgId); } catch (e) {}
    if (!stored) {
      try {
        const hit = findStoredAnyChat(msgId);
        stored = hit && hit.bufferData;
      } catch (e) {}
    }
    if (stored && stored.buffer) {
      buffer = stored.buffer;
      type = stored.type || type;
      mimetype = stored.mimetype || mimetype;
      captionBase = stored.caption || captionBase;
      if (stored.ptt !== undefined) ptt = !!stored.ptt;
    }

    // 2) Capture complete (deballage + tours PDO/retry + download patche).
    if (!buffer) {
      const captured = await captureViewOnce(sock, m).catch(() => null);
      if (captured && captured.buffer) {
        buffer = captured.buffer;
        type = captured.type || type;
        mimetype = captured.mimetype || mimetype;
        captionBase = captured.caption || captionBase;
        if (captured.ptt !== undefined) ptt = !!captured.ptt;
      }
    }

    // 3) Dernier recours : telechargement direct du message patche.
    if (!buffer) {
      try {
        const buf = await downloadMediaMessage(patchForDownload(m), 'buffer', {}, {
          reuploadRequest: typeof sock.updateMediaMessage === 'function'
            ? (target) => sock.updateMediaMessage(target)
            : undefined,
        });
        if (buf && buf.length) buffer = buf;
      } catch (e) { /* captureViewOnce a deja tente ses tours */ }
    }

    if (!buffer || !buffer.length) {
      await sock.sendMessage(dest, {
        text: i18n.t('commands.antiview_notfound', { sender: senderName, where, id: msgId }),
      }).catch(() => {});
      return;
    }

    console.log('[ANTIVIEW] renvoi en DM:', dest, '| type=' + type + ' | de=' + sender + ' | chat=' + chatJid + ' | id=' + msgId + ' | ' + buffer.length + ' octets');
    const caption = i18n.t('commands.antiview_caption', {
      sender: senderName,
      where,
      type: mimetype || type,
      id: msgId,
    });

    if (type === 'video') {
      await sock.sendMessage(dest, { video: buffer, mimetype: mimetype || 'video/mp4', caption });
    } else if (type === 'audio') {
      await sock.sendMessage(dest, { audio: buffer, mimetype: mimetype || 'audio/ogg; codecs=opus', ptt });
      await sock.sendMessage(dest, { text: caption }).catch(() => {});
    } else if (type === 'document') {
      await sock.sendMessage(dest, {
        document: buffer,
        mimetype: mimetype || 'application/octet-stream',
        fileName: (info.media && info.media.fileName) || ('viewonce_' + Date.now()),
        caption,
      });
    } else if (type === 'sticker') {
      await sock.sendMessage(dest, { sticker: buffer });
      await sock.sendMessage(dest, { text: caption }).catch(() => {});
    } else {
      await sock.sendMessage(dest, { image: buffer, mimetype: mimetype || 'image/jpeg', caption });
    }
    void captionBase;
  } catch (err) {
    console.error('[ANTIVIEW Error]', err && err.message);
  }
}

function attach(sock) {
  if (!sock || sock._antiviewAttached) return;
  sock._antiviewAttached = true;
  loadState();
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages || []) {
      // Memoriser le dernier DM prive vu (conversation de l'operateur avec
      // le bot) : c'est la destination des renvois antiview quand aucun
      // destinataire explicite n'est enregistre.
      try {
        const rjid = msg.key && msg.key.remoteJid;
        const fromMe = !!(msg.key && msg.key.fromMe);
        if (rjid && !fromMe && !rjid.endsWith('@g.us') && rjid !== 'status@broadcast' && !rjid.endsWith('@newsletter')) {
          const botNum = sock.user && sock.user.id ? numOfJid(sock.user.id) : '';
          const botLid = sock.user && sock.user.lid ? numOfJid(sock.user.lid) : '';
          const dmNum = numOfJid(rjid);
          if (dmNum && dmNum !== botNum && dmNum !== botLid) {
            if (!db || db.getSetting('antiview_last_dm', null) !== rjid) {
              if (db) db.setSetting('antiview_last_dm', rjid);
            }
          }
        }
      } catch (e) {}
      handleIncomingMessage(sock, msg).catch(() => {});
    }
  });
}

module.exports = {
  state,
  attach,
  handleIncomingMessage,
  setEnabled,
  loadState,
};
