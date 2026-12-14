'use strict';

/**
 * viewonce-resolver.js — Recovery of WhatsApp view-once media for linked devices.
 *
 * Principle (the structural problem):
 *   A view-once message arrives wrapped:
 *     { message: { viewOnceMessageV2: { message: { imageMessage: { ... } } } } }
 *   and, in the copies WhatsApp (re)delivers to companions (quoted messages,
 *   placeholder resends, history sync), the inner media often arrives as a
 *   STUB: no url, no directPath, sometimes no mediaKey. downloadMediaMessage
 *   then returns an empty buffer — there is nothing to download yet.
 *
 * Recovery procedure:
 *   1. Unwrap the viewOnce wrappers (V2 / V1 / V2Extension, recursively).
 *   2. If the media keys are missing, explicitly ask the sender side for a
 *      resend: placeholder resend (PDO) via sock.requestPlaceholderResend(),
 *      plus a retry receipt via sock.sendRetryRequest() — the same mechanism
 *      WhatsApp linked devices use between themselves.
 *   3. Wait for the server/sender response node (a full copy of the message
 *      carrying mediaKey + directPath) on messages.upsert / messages.update.
 *   4. Download the PATCHED (unwrapped, viewOnce flags cleared) message.
 *
 * Usage:
 *   const { recoverViewOnce } = require('./lib/viewonce-resolver');
 *   const got = await recoverViewOnce(sock, m, { rounds: 3, waitMs: 20000 });
 *   // got === null | { buffer, type, mimetype, caption, message }
 */

const { downloadMediaMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const {
  getCachedMessage,
  getCachedMessageAnyChat,
  getStoredDescriptor,
  findStoredAnyChat,
  buildMessageFromDescriptor,
  isViewOnceMessage,
} = require('../handlers/antidelete-handler');

const WRAPPERS = ['viewOnceMessageV2', 'viewOnceMessage', 'viewOnceMessageV2Extension', 'ephemeralMessage'];

// ---------------------------------------------------------------------------
// 1. Unwrap
// ---------------------------------------------------------------------------
function unwrapViewOnce(content) {
  let c = content;
  for (let i = 0; i < 8 && c && typeof c === 'object'; i++) {
    const inner = WRAPPERS.map(w => c[w] && c[w].message).find(v => v && typeof v === 'object');
    if (inner) { c = inner; continue; }
    break;
  }
  return c || {};
}

function analyzeMedia(m) {
  const raw = (m && m.message) || m || {};
  const content = unwrapViewOnce(raw);
  const type = content.imageMessage ? 'image'
    : content.videoMessage ? 'video'
    : content.audioMessage ? 'audio'
    : content.documentMessage ? 'document'
    : null;
  const media = type ? (content[type + 'Message'] || content.documentMessage || null) : null;
  return {
    type,
    media,
    hasMediaKey: !!(media && media.mediaKey && media.mediaKey.length),
    hasDirectPath: !!(media && (media.directPath || media.url)),
  };
}

function hasDownloadKeys(media) {
  if (!media || typeof media !== 'object') return false;
  const klen = media.mediaKey ? media.mediaKey.length : 0;
  return !!(klen && (media.directPath || media.url));
}

// Clone profond (Buffers preserves) + deballage + flags viewOnce retires.
function patchForDownload(target) {
  try {
    const clone = JSON.parse(JSON.stringify(target, (k, v) => (Buffer.isBuffer(v) ? { __bufB64: v.toString('base64') } : v)));
    const revive = (o) => {
      if (Array.isArray(o)) return o.map(revive);
      if (o && typeof o === 'object') {
        if (o.__bufB64 && Object.keys(o).length === 1) return Buffer.from(o.__bufB64, 'base64');
        const out = {};
        for (const k of Object.keys(o)) out[k] = revive(o[k]);
        return out;
      }
      return o;
    };
    const msg = revive(clone);
    const root = msg.message || msg;
    const inner = unwrapViewOnce(root);
    for (const t of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage']) {
      if (inner[t]) {
        inner[t].viewOnce = false;
        inner[t].viewOnceV2 = false;
        if (!('url' in inner[t])) inner[t].url = '';
      }
    }
    if (inner !== root) msg.message = inner;
    return msg;
  } catch (e) {
    return target;
  }
}

// ---------------------------------------------------------------------------
// 2. Retry explicite vers le serveur / l'expediteur
// ---------------------------------------------------------------------------
function buildRetryNode(key, timestamp) {
  const attrs = {
    id: key && key.id ? String(key.id) : '',
    t: String(Number(timestamp) || Math.floor(Date.now() / 1000)),
    from: (key && (key.remoteJid || key.participant)) || '',
    type: 'text',
  };
  // Groupe : le participant est obligatoire, sinon leAllons decode leve
  // « No participant in group message » et le recu n'est jamais envoye.
  if (key && key.participant) {
    attrs.participant = key.participant;
    if (key.participantAlt) {
      if (String(key.participant).endsWith('@lid')) attrs.participant_pn = key.participantAlt;
      else attrs.participant_lid = key.participantAlt;
      attrs.recipient = key.participantAlt;
    }
  }
  return { tag: 'message', attrs, content: [] };
}

async function requestMediaRetry(sock, m, reason) {
  if (!sock || !m || !m.key) return false;
  const key = m.key;
  const chatId = key.remoteJid;
  const id = key.id;
  if (!chatId || !id) return false;
  let sent = false;

  // a) Placeholder resend (PDO) : demande a l'appareil principal de reexpedier
  //    le contenu complet au lieu du placeholder.
  if (typeof sock.requestPlaceholderResend === 'function') {
    try {
      await sock.requestPlaceholderResend(
        {
          remoteJid: chatId,
          id,
          fromMe: !!key.fromMe,
          participant: key.participant || undefined,
          participantAlt: key.participantAlt || undefined,
          remoteJidAlt: key.remoteJidAlt || undefined,
        },
        {
          key,
          messageTimestamp: m.messageTimestamp,
          pushName: m.pushName,
          participant: key.participant || undefined,
          participantAlt: key.participantAlt || undefined,
          remoteJidAlt: key.remoteJidAlt || undefined,
        },
      );
      sent = true;
    } catch (e) { /* repli sur le recu de retry ci-dessous */ }
  }

  // b) Recu de retry explicite a l'expediteur (inutile pour nos propres envois).
  if (typeof sock.sendRetryRequest === 'function' && !key.fromMe) {
    try {
      await sock.sendRetryRequest(buildRetryNode(key, m.messageTimestamp));
      sent = true;
    } catch (e) { /* ignore */ }
  }
  return sent;
}

// ---------------------------------------------------------------------------
// 3. Attente de la reponse du serveur (noeud complet avec les cles)
// ---------------------------------------------------------------------------
function waitForResend(sock, chatId, id, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      try { sock.ev.off('messages.upsert', onUpsert); } catch (e) {}
      try { sock.ev.off('messages.update', onUpdate); } catch (e) {}
      clearTimeout(timer);
      resolve(value);
    };
    const consider = (m) => {
      if (!m || !m.key || m.key.id !== id) return;
      const info = analyzeMedia(m);
      if (info.type && hasDownloadKeys(info.media)) finish(m);
    };
    const onUpsert = ({ messages }) => { for (const m of messages || []) consider(m); };
    const onUpdate = (updates) => {
      for (const u of updates || []) {
        if (u && u.key && u.key.id === id && u.update && u.update.message) {
          consider({ key: u.key, message: u.update.message });
        }
      }
    };
    const timer = setTimeout(() => finish(null), Math.max(1000, timeoutMs || 20000));
    try {
      sock.ev.on('messages.upsert', onUpsert);
      sock.ev.on('messages.update', onUpdate);
    } catch (e) { finish(null); }
    void chatId;
  });
}

// ---------------------------------------------------------------------------
// 4. Orchestration : deballer -> (retry serveur) -> attendre -> telecharger
// ---------------------------------------------------------------------------
async function tryDownload(sock, m) {
  const attempts = [
    () => downloadMediaMessage(m, 'buffer', {}, {
      logger: undefined,
      reuploadRequest: typeof sock.updateMediaMessage === 'function'
        ? (target) => sock.updateMediaMessage(target)
        : undefined,
    }),
    () => downloadMediaMessage(patchForDownload(m), 'buffer', {}, {
      logger: undefined,
      reuploadRequest: typeof sock.updateMediaMessage === 'function'
        ? (target) => sock.updateMediaMessage(patchForDownload(target))
        : undefined,
    }),
  ];
  for (const fn of attempts) {
    try {
      const buf = await fn();
      if (buf && buf.length) return buf;
    } catch (e) { /* essai suivant */ }
  }
  return null;
}

async function recoverViewOnce(sock, m, opts) {
  const options = opts || {};
  const rounds = Math.max(1, options.rounds || 3);
  const waitMs = Math.max(1000, options.waitMs || 20000);
  if (!sock || !m || !m.key) return null;
  const chatId = m.key.remoteJid;
  const id = m.key.id;
  if (!chatId || !id) return null;

  let current = m;
  for (let round = 1; round <= rounds; round++) {
    const info = analyzeMedia(current);

    // Cles presentes : telecharger directement le message deballé/patché.
    if (info.type && hasDownloadKeys(info.media)) {
      const buffer = await tryDownload(sock, current);
      if (buffer) {
        return {
          buffer,
          type: info.type,
          mimetype: info.media.mimetype || '',
          caption: info.media.caption || info.media.fileName || '',
          message: current,
        };
      }
    }

    // Stub ou placeholder (ni url, ni mediaKey, ni directPath) :
    // retry explicite aupres du serveur/expediteur, puis attente de la reponse.
    if (round >= rounds) break;
    // Ecouter AVANT d'envoyer la demande : une reponse tres rapide du serveur
    // ne doit pas etre manquee entre l'envoi et l'enregistrement du listener.
    const waiting = waitForResend(sock, chatId, id, waitMs);
    await requestMediaRetry(sock, current, 'stub-round-' + round);
    const resent = await waiting;
    // Pas de réponse dans ce tour : réessayer au tour suivant (nouvelle
    // demande) plutôt qu'abandonner — les réponses PDO peuvent être lentes.
    if (!resent) continue;
    current = resent;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 5. Resolution de la cible d'une commande .vv
// ---------------------------------------------------------------------------
function contextOf(msg) {
  const content = (msg && msg.message) || {};
  return content.extendedTextMessage?.contextInfo
    || content.imageMessage?.contextInfo
    || content.videoMessage?.contextInfo
    || content.audioMessage?.contextInfo
    || content.documentMessage?.contextInfo
    || content.stickerMessage?.contextInfo
    || content.buttonsResponseMessage?.contextInfo
    || content.listResponseMessage?.contextInfo
    || content.templateButtonReplyMessage?.contextInfo
    || null;
}

function cacheHasKeys(msg) {
  if (!msg || !msg.message) return false;
  const info = analyzeMedia(msg);
  return !!(info.type && hasDownloadKeys(info.media));
}

/**
 * Retrouve le message a vue unique vise par une reponse (.vv).
 * Cascade : cache du chat -> cache global -> descripteur persiste
 * (mediaKey/directPath d'origine) -> quotedMessage -> message lui-meme.
 *
 * Retourne null si aucun message ne peut etre identifie, sinon :
 *   { id, chatId, message, descriptorMessage }
 * ou `message` est la meilleure copie connue (celle qui porte les cles quand
 * une copie « stub » sans cle est aussi presente).
 */
function resolveViewOnceTarget(msg, chatJid) {
  if (!msg) return null;
  const chatId = chatJid || (msg.key && msg.key.remoteJid) || null;
  const ctx = contextOf(msg);
  const quotedId = ctx && ctx.stanzaId;
  const quotedMsg = ctx && ctx.quotedMessage;
  const selfId = msg.key && msg.key.id;

  // Le message de commande est lui-meme la vue unique (envoi puis .vv).
  if (!quotedId && !quotedMsg) {
    if (isViewOnceMessage(msg) && selfId) {
      return { id: selfId, chatId, message: msg, descriptorMessage: null };
    }
    return null;
  }

  const id = quotedId || (isViewOnceMessage(msg) ? selfId : null);
  if (!id) return null;

  const chatCache = chatId ? getCachedMessage(chatId, id) : null;
  const anyCache = getCachedMessageAnyChat(id);
  let stored = null;
  let descriptor = chatId ? getStoredDescriptor(chatId, id) : null;
  if (!descriptor) {
    stored = findStoredAnyChat(id);
    descriptor = stored && stored.descriptor;
  }
  const descriptorMessage = descriptor ? buildMessageFromDescriptor(descriptor) : null;

  const fromCache = [chatCache, anyCache].filter((c) => c && c.message);
  // Une copie en cache AVEC les cles est la meilleure source. Une copie stub
  // sans cle ne doit pas masquer le descripteur persiste (qui a les cles).
  let chosen = fromCache.find(cacheHasKeys) || null;
  if (!chosen && descriptorMessage) chosen = descriptorMessage;
  if (!chosen && fromCache.length) chosen = fromCache[0];
  if (!chosen && quotedMsg) {
    chosen = {
      key: {
        remoteJid: chatId,
        id,
        participant: (ctx && ctx.participant) || undefined,
      },
      message: quotedMsg,
    };
  }
  if (!chosen && isViewOnceMessage(msg)) chosen = msg;
  if (!chosen) return null;

  return {
    id,
    chatId: (chosen.key && chosen.key.remoteJid) || chatId,
    message: chosen,
    descriptorMessage,
  };
}

function senderLabel(m) {
  try {
    const jid = (m && m.key && (m.key.participant || m.key.remoteJid)) || '';
    return jidNormalizedUser(jid).split('@')[0];
  } catch (e) { return ''; }
}

module.exports = {
  unwrapViewOnce,
  analyzeMedia,
  hasDownloadKeys,
  patchForDownload,
  buildRetryNode,
  requestMediaRetry,
  waitForResend,
  recoverViewOnce,
  resolveViewOnceTarget,
  senderLabel,
};
