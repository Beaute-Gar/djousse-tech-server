const i18n = require('../lib/i18n');
'use strict';
const fs = require('fs');
const path = require('path');
const style = require('../config/style');
const paths = require('../config/paths');
const db = require('../lib/database');
const { downloadMediaMessage, downloadContentFromMessage, extractMessageContent } = require('@whiskeysockets/baileys');
const { getGroupMeta, isAdmin } = require('../lib/helpers');
const { phoneOf, pretty } = require('../lib/phone');

// Caches globaux : ils survivent a un .reload du module.
const messageCache = global.__djousseMessageCache || (global.__djousseMessageCache = new Map());
const mediaStore = global.__djousseMediaStore || (global.__djousseMediaStore = new Map());
const MAX_CACHE = 500;
const MAX_MEDIA = 200;
const MAX_MEDIA_PER_CHAT = 30;
const VV_DIR = path.join(paths.storage, 'vv');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function safeName(value) {
  return String(value || '').replace(/[^a-zA-Z0-9._@-]/g, '_');
}

function vvPaths(chatId, id) {
  const dir = path.join(VV_DIR, safeName(chatId));
  const base = safeName(id);
  return {
    dir,
    meta: path.join(dir, base + '.json'),
    bin: path.join(dir, base + '.bin')
  };
}

function pruneDir(dir, max) {
  try {
    const metas = fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.desc.json'));
    if (metas.length <= max) return;
    const entries = metas
      .map((f) => {
        const full = path.join(dir, f);
        let mtime = 0;
        try { mtime = fs.statSync(full).mtimeMs; } catch (e) {}
        return { f, mtime };
      })
      .sort((a, b) => a.mtime - b.mtime);

    for (const entry of entries.slice(0, entries.length - max)) {
      const base = path.join(dir, entry.f.replace(/\.json$/, ''));
      try { fs.unlinkSync(base + '.json'); } catch (e) {}
      try { fs.unlinkSync(base + '.bin'); } catch (e) {}
      try { fs.unlinkSync(base + '.desc.json'); } catch (e) {}
    }
  } catch (e) {}
}

function saveStoredMedia(chatId, id, data) {
  if (!chatId || !id || !data || !data.buffer) return;
  if (!mediaStore.has(chatId)) mediaStore.set(chatId, new Map());
  const store = mediaStore.get(chatId);
  store.set(id, data);

  if (store.size > MAX_MEDIA) {
    const firstKey = store.keys().next().value;
    store.delete(firstKey);
  }

  const descriptor = data.descriptor || null;
  try {
    const p = vvPaths(chatId, id);
    ensureDir(p.dir);
    fs.writeFileSync(p.bin, data.buffer);
    fs.writeFileSync(p.meta, JSON.stringify({
      chatId,
      id,
      type: data.type,
      mimetype: data.mimetype || null,
      caption: data.caption || '',
      ptt: !!data.ptt,
      savedAt: Date.now(),
      descriptor
    }));
    if (descriptor) {
      try { fs.writeFileSync(descPath(chatId, id), JSON.stringify(Object.assign({}, descriptor, { chatId, id }))); } catch (e) {}
    }
    pruneDir(p.dir, MAX_MEDIA_PER_CHAT);
  } catch (e) {
    console.error('[VV] sauvegarde impossible :', e.message);
  }
}

function loadStoredMedia(chatId, id) {
  try {
    const p = vvPaths(chatId, id);
    if (!fs.existsSync(p.meta) || !fs.existsSync(p.bin)) return null;
    const meta = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
    const buffer = fs.readFileSync(p.bin);
    if (!buffer || !buffer.length) return null;
    return {
      buffer,
      type: meta.type,
      mimetype: meta.mimetype,
      caption: meta.caption || '',
      ptt: !!meta.ptt
    };
  } catch (e) {
    return null;
  }
}

/* ───────── Descripteurs vue unique persistés ─────────
 * Le media d'une vue unique arrive parfois chez le bot SANS mediaKey/directPath
 * (WhatsApp retire ces champs du quotedMessage vue unique). Le seul moyen
 * fiable de retrouver le média plus tard est de persister, dès l'arrivée
 * du message original, son descripteur (mediaKey + directPath + clé du
 * message). Le buffer téléchargé à l'arrivée reste la voie prioritaire ;
 * le descripteur permet un second essai (download direct ou
 * updateMediaMessage, qui exige la mediaKey) après un redémarrage. */
const descriptorStore = global.__djousseVvDescriptors || (global.__djousseVvDescriptors = new Map());

function bufLen(v) {
  try { return v ? v.length : 0; } catch (e) { return 0; }
}
function toB64(v) {
  try {
    if (!v) return null;
    const b = Buffer.isBuffer(v) ? v : Buffer.from(v);
    return b.length ? b.toString('base64') : null;
  } catch (e) { return null; }
}
function fromB64(s) {
  try { return s ? Buffer.from(String(s), 'base64') : null; } catch (e) { return null; }
}

function descPath(chatId, id) {
  const p = vvPaths(chatId, id);
  // p.meta est un chemin absolu : ne pas le repasser dans path.join(dir, ...)
  // (cela concatènerait les deux chemins sur Android).
  return p.meta.replace(/\.json$/, '.desc.json');
}

function saveDescriptor(chatId, id, desc) {
  if (!chatId || !id || !desc) return null;
  const full = Object.assign({}, desc, { chatId, id, savedAt: desc.savedAt || Date.now() });
  if (!descriptorStore.has(chatId)) descriptorStore.set(chatId, new Map());
  descriptorStore.get(chatId).set(id, full);
  try {
    const p = vvPaths(chatId, id);
    ensureDir(p.dir);
    fs.writeFileSync(descPath(chatId, id), JSON.stringify(full));
    pruneDir(p.dir, MAX_MEDIA_PER_CHAT);
  } catch (e) {
    console.error('[VV-DESC] sauvegarde descripteur impossible :', e && e.message);
  }
  return full;
}

function loadDescriptor(chatId, id) {
  try {
    const f = descPath(chatId, id);
    if (fs.existsSync(f)) {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (d && d.type) return d;
    }
    const p = vvPaths(chatId, id);
    if (fs.existsSync(p.meta)) {
      const meta = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
      if (meta && meta.descriptor && meta.descriptor.type) return Object.assign({ chatId, id }, meta.descriptor);
    }
  } catch (e) {}
  return null;
}

function getStoredDescriptor(chatId, id) {
  if (!chatId || !id) return null;
  const store = descriptorStore.get(chatId);
  if (store && store.get(id)) return store.get(id);
  const disk = loadDescriptor(chatId, id);
  if (disk) {
    if (!descriptorStore.has(chatId)) descriptorStore.set(chatId, new Map());
    descriptorStore.get(chatId).set(id, disk);
    return disk;
  }
  return null;
}

function descriptorFromMessage(m, info) {
  if (!m || !m.key) return null;
  const inf = info || describeMedia(m);
  if (!inf || !inf.type || !inf.media) return null;
  const media = inf.media;
  return {
    chatId: m.key.remoteJid,
    id: m.key.id,
    type: inf.type,
    mimetype: media.mimetype || null,
    caption: media.caption || '',
    fileName: media.fileName || '',
    ptt: !!media.ptt,
    participant: m.key.participant || null,
    participantPn: m.key.participantPn || m.key.senderPn || null,
    participantAlt: m.key.participantAlt || m.key.remoteJidAlt || null,
    fromMe: !!m.key.fromMe,
    mediaKeyB64: toB64(media.mediaKey),
    directPath: media.directPath || null,
    url: media.url || null,
    fileSha256B64: toB64(media.fileSha256),
    fileLength: media.fileLength != null ? String(media.fileLength) : null,
    width: media.width || null,
    height: media.height || null,
    seconds: media.seconds || null,
    savedAt: Date.now(),
  };
}

function mediaFromDescriptor(desc) {
  if (!desc || !desc.type) return null;
  const media = {
    mimetype: desc.mimetype || undefined,
    caption: desc.caption || undefined,
    fileName: desc.fileName || undefined,
    ptt: desc.ptt || undefined,
    viewOnce: true,
    viewOnceV2: true,
  };
  const mk = fromB64(desc.mediaKeyB64);
  if (mk) media.mediaKey = mk;
  const sha = fromB64(desc.fileSha256B64);
  if (sha) media.fileSha256 = sha;
  if (desc.directPath) media.directPath = desc.directPath;
  // Baileys exige la présence de la propriété `url` pour accepter le média :
  // on la pose toujours (vide si absente), directPath reste prioritaire.
  media.url = desc.url || '';
  if (desc.fileLength) { try { media.fileLength = Number(desc.fileLength); } catch (e) {} }
  if (desc.width) media.width = desc.width;
  if (desc.height) media.height = desc.height;
  if (desc.seconds) media.seconds = desc.seconds;
  return media;
}

function buildMessageFromDescriptor(desc) {
  if (!desc || !desc.type || !desc.chatId || !desc.id) return null;
  const media = mediaFromDescriptor(desc);
  if (!media) return null;
  return {
    key: {
      remoteJid: desc.chatId,
      id: desc.id,
      participant: desc.participant || undefined,
      participantPn: desc.participantPn || undefined,
      participantAlt: desc.participantAlt || undefined,
      fromMe: !!desc.fromMe,
    },
    message: {
      viewOnceMessageV2: {
        message: { [desc.type + 'Message']: media },
      },
    },
  };
}

/* Recherche multi-chat par stanzaId : le même contact peut arriver sous
 * sa forme PN (1367…@s.whatsapp.net) à la capture et sous sa forme LID
 * (…@lid) lors d'une recuperation (ou l'inverse). L'id de message est globalement unique,
 * on cherche donc partout avant d'abandonner. */
function findStoredAnyChat(id) {
  if (!id) return null;
  for (const [chatId, store] of mediaStore.entries()) {
    const hit = store.get(id);
    if (hit) return { chatId, bufferData: hit, descriptor: getStoredDescriptor(chatId, id) };
  }
  for (const chatId of descriptorStore.keys()) {
    const hit = getStoredDescriptor(chatId, id);
    if (hit) return { chatId, bufferData: getStoredMedia(chatId, id), descriptor: hit };
  }
  try {
    if (fs.existsSync(VV_DIR)) {
      for (const dir of fs.readdirSync(VV_DIR)) {
        const data = getStoredMedia(dir, id);
        const desc = getStoredDescriptor(dir, id);
        if (data || desc) return { chatId: dir, bufferData: data, descriptor: desc };
      }
    }
  } catch (e) {}
  return null;
}

function getCachedMessageAnyChat(id) {
  if (!id) return null;
  for (const chatCache of messageCache.values()) {
    const hit = chatCache.get(id);
    if (hit) return hit;
  }
  return null;
}

function listStoredViewOnce(chatIdFilter) {
  const byKey = new Map();
  const add = (chatId, id, patch) => {
    if (!chatId || !id) return;
    if (chatIdFilter && chatId !== chatIdFilter) return;
    const k = chatId + '|' + id;
    const cur = byKey.get(k) || { chatId, id, type: null, hasBuffer: false, bufferSize: 0, hasDescriptor: false, hasMediaKey: false, hasDirectPath: false, savedAt: 0, participant: null, fromMe: false };
    Object.assign(cur, patch || {});
    byKey.set(k, cur);
  };
  for (const [chatId, store] of mediaStore.entries()) {
    for (const [id, data] of store.entries()) {
      add(chatId, id, { type: data.type || null, hasBuffer: !!data.buffer, bufferSize: data.buffer ? data.buffer.length : 0, savedAt: data.savedAt || 0 });
    }
  }
  for (const [chatId, store] of descriptorStore.entries()) {
    for (const [id, d] of store.entries()) {
      add(chatId, id, { type: d.type || null, hasDescriptor: true, hasMediaKey: !!d.mediaKeyB64, hasDirectPath: !!d.directPath, savedAt: d.savedAt || 0, participant: d.participant || null, fromMe: !!d.fromMe });
    }
  }
  try {
    if (fs.existsSync(VV_DIR)) {
      const dirs = chatIdFilter ? [chatIdFilter] : fs.readdirSync(VV_DIR);
      for (const dir of dirs) {
        const full = path.join(VV_DIR, dir);
        if (!fs.existsSync(full)) continue;
        for (const f of fs.readdirSync(full)) {
          if (f.endsWith('.desc.json')) {
            const id = f.slice(0, -'.desc.json'.length);
            try {
              const d = JSON.parse(fs.readFileSync(path.join(full, f), 'utf8'));
              add(dir, id, { type: d.type || null, hasDescriptor: true, hasMediaKey: !!d.mediaKeyB64, hasDirectPath: !!d.directPath, savedAt: d.savedAt || 0, participant: d.participant || null, fromMe: !!d.fromMe });
            } catch (e) {}
          } else if (f.endsWith('.json') && !f.endsWith('.desc.json')) {
            const id = f.slice(0, -'.json'.length);
            try {
              const meta = JSON.parse(fs.readFileSync(path.join(full, f), 'utf8'));
              const d = (meta && meta.descriptor) || null;
              add(dir, id, {
                type: (d && d.type) || (meta && meta.type) || null,
                hasDescriptor: !!d,
                hasMediaKey: !!(d && d.mediaKeyB64),
                hasDirectPath: !!(d && d.directPath),
                savedAt: (d && d.savedAt) || (meta && meta.savedAt) || 0,
                participant: (d && d.participant) || null,
                fromMe: !!(d && d.fromMe)
              });
            } catch (e) {}
          } else if (f.endsWith('.bin')) {
            const id = f.slice(0, -'.bin'.length);
            try {
              const st = fs.statSync(path.join(full, f));
              add(dir, id, { hasBuffer: true, bufferSize: st.size, savedAt: st.mtimeMs || 0 });
            } catch (e) {}
          }
        }
      }
    }
  } catch (e) {}
  return Array.from(byKey.values()).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

function hasViewOnceFlag(obj, depth) {
  if (!obj || typeof obj !== 'object' || depth < 0) return false;
  if (Buffer.isBuffer(obj) || obj instanceof Uint8Array) return false;
  if (Array.isArray(obj)) return obj.some((v) => hasViewOnceFlag(v, depth - 1));
  for (const k of Object.keys(obj)) {
    // Ne pas confondre un message cité (contenant une vue unique) avec le message lui-même.
    if (k === 'quotedMessage' || k === 'contextInfo' || k === 'messageContextInfo') continue;
    if (/viewonce/i.test(k)) return true;
    const v = obj[k];
    if (v && typeof v === 'object' && hasViewOnceFlag(v, depth - 1)) return true;
  }
  return false;
}

function isViewOnceMessage(m) {
  if (!m) return false;
  // Placeholder explicite du serveur (<unavailable type="view_once">) : fiable.
  if (m.key && m.key.isViewOnce) return true;
  // Détection stricte sur la seule chaîne d'enveloppes (ephemeralMessage,
  // deviceSentMessage, editedMessage...). L'ancien balayage profond de toutes
  // les clés produisait des faux positifs sur des photos normales.
  let c = m.message || m;
  for (let i = 0; i < 8 && c && typeof c === 'object' && !Buffer.isBuffer(c); i++) {
    if (c.viewOnceMessageV2 || c.viewOnceMessage || c.viewOnceMessageV2Extension) return true;
    // Marqueur sur le média lui-même : tester la VALEUR (truthy), jamais le
    // nom de la clé — une photo normale peut contenir viewOnce=false.
    if (c.imageMessage?.viewOnce || c.videoMessage?.viewOnce || c.audioMessage?.viewOnce || c.documentMessage?.viewOnce) return true;
    const inner =
      c.ephemeralMessage?.message ||
      c.deviceSentMessage?.message ||
      c.editedMessage?.message ||
      c.secretEncryptedMessage?.secretEncOrIntroMessage?.message ||
      c.secretEncOrIntroMessage?.message;
    if (inner && typeof inner === 'object') { c = inner; continue; }
    const keys = Object.keys(c).filter((k) => k !== 'messageContextInfo');
    if (keys.length === 1) {
      const v = c[keys[0]];
      if (v && typeof v === 'object' && v.message && typeof v.message === 'object' && !Buffer.isBuffer(v)) { c = v.message; continue; }
    }
    break;
  }
  return false;
}

function cacheMessage(msg) {
  if (!msg.message || !msg.key) return;
  const chatId = msg.key.remoteJid;
  if (!chatId) return;

  if (!messageCache.has(chatId)) {
    messageCache.set(chatId, new Map());
  }
  const chatCache = messageCache.get(chatId);
  chatCache.set(msg.key.id, msg);

  if (chatCache.size > MAX_CACHE) {
    const firstKey = chatCache.keys().next().value;
    chatCache.delete(firstKey);
  }

  // Vue unique : persister IMMÉDIATEMENT le descripteur (mediaKey/directPath).
  // Le quotedMessage d'une future recuperation n'aura pas ces champs ; sans ce fichier,
  // la récupération après redémarrage de l'app est impossible.
  try {
    if (isViewOnceMessage(msg) && msg.key.id) {
      const desc = descriptorFromMessage(msg);
      if (desc) saveDescriptor(chatId, msg.key.id, desc);
    }
  } catch (e) {}
}

async function handleAntiDelete(sock, updates) {
  for (const update of updates) {
    const isRevoke = update.update?.messageStubType === 1 ||
                     update.update?.message?.protocolMessage?.type === 0;
    if (!isRevoke) continue;

    const deletedKey = update.key;
    if (!deletedKey || !deletedKey.id) continue;

    const chatId = deletedKey.remoteJid;
    const chatCache = messageCache.get(chatId);
    if (!chatCache) continue;

    const originalMsg = chatCache.get(deletedKey.id);
    if (!originalMsg) continue;

    // Jamais sur nos propres messages : ni ceux envoyés par le bot, ni ceux
    // envoyés depuis le téléphone principal du compte (vus en fromMe sur le
    // compagnon). Si le propriétaire supprime son message, le bot ne le
    // renvoie pas. Seules les suppressions des AUTRES sont restaurées
    // (groupe comme conversation privée).
    if (originalMsg.key && originalMsg.key.fromMe) continue;

    // cle unifiee : antidelete_<chat> (active par defaut), compat avec ancien protection_<chat>.antidelete
    const settings = db.getSetting(`protection_${chatId}`, {});
    const enabled = db.getSetting(`antidelete_${chatId}`, settings.antidelete !== false);
    if (!enabled) continue;

    // Qui a supprimé ? Plusieurs alias possibles selon le format LID/PN du groupe.
    const deleterCandidates = [
      update.update?.key?.participant,
      update.update?.key?.participantAlt,
      update.update?.key?.participantPn,
      deletedKey.participant,
      deletedKey.participantAlt,
    ].filter(Boolean);
    const deleterJid = deleterCandidates[0] || update.update?.key?.remoteJid;
    // Suppression initiee par le bot lui-meme (ex. reaction 🗑️) : ne jamais reposter,
    // meme si la suppression n'a pas été appliquée par le serveur.
    try {
      // Suppression faite par ce compte (téléphone principal ou bot) : en
      // DM le participant est absent, seul fromMe trahit l'auteur du retrait.
      if (update.update?.key?.fromMe) continue;
      const botNums = [sock.user && sock.user.id, sock.user && sock.user.lid].filter(Boolean)
        .map((j) => String(j).split('@')[0].split(':')[0]);
      const deleterNums = [
        update.update?.key?.participant,
        update.update?.key?.participantAlt,
        update.update?.key?.participantPn,
      ].filter(Boolean).map((c) => String(c).split('@')[0].split(':')[0]);
      if (deleterNums.some((n) => n && botNums.includes(n))) continue;
    } catch (e) {}

    let meta = null;
    if (String(chatId).endsWith('@g.us')) {
      try { meta = await getGroupMeta(sock, chatId); } catch (e) {}
      if (!meta) {
        try { meta = await getGroupMeta(sock, chatId); } catch (e) {}
      }
      if (!meta) {
        // Statut admin inconnu : ne pas restaurer. Une suppression par un
        // administrateur ne doit JAMAIS déclencher l'antidelete.
        console.log('[ANTIDELETE] métadonnées du groupe indisponibles — restauration abandonnée par sécurité:', chatId, deletedKey.id);
        continue;
      }
      // Suppression par un administrateur (n'importe lequel de ses alias) : jamais de restauration.
      if (deleterCandidates.some((c) => isAdmin(meta, c))) continue;
    }

    try {
      const sender = originalMsg.key.participant || originalMsg.key.remoteJid;
      if (!meta) { try { meta = await getGroupMeta(sock, chatId); } catch (e) {} }
      const pushName = originalMsg.pushName || originalMsg.key?.pushName || '';
      const phone = phoneOf(sock, meta, sender);
      const label = pushName || pretty(phone || sender) || sender;
      const caption = `🛡️ *ANTI-DELETE*\n\n` +
                            `👤 Auteur : ${label}\n` +
                            `🗑️ Message supprimé :\n\n`;

      const text = originalMsg.message.conversation ||
                   originalMsg.message.extendedTextMessage?.text ||
                   originalMsg.message.imageMessage?.caption ||
                   originalMsg.message.videoMessage?.caption;

      if (text) {
        await sock.sendMessage(chatId, {
          text: caption + `"${text}"`,
          mentions: [sender]
        });
      } else if (originalMsg.message.imageMessage || originalMsg.message.videoMessage || originalMsg.message.stickerMessage || originalMsg.message.audioMessage || originalMsg.message.documentMessage) {
        const buffer = await downloadMediaMessage(originalMsg, 'buffer', {});
        if (originalMsg.message.audioMessage) {
          await sock.sendMessage(chatId, {
            audio: buffer,
            mimetype: originalMsg.message.audioMessage.mimetype || 'audio/ogg; codecs=opus',
            ptt: !!originalMsg.message.audioMessage.ptt,
            mentions: [sender]
          });
        } else if (originalMsg.message.documentMessage) {
          await sock.sendMessage(chatId, {
            document: buffer,
            fileName: originalMsg.message.documentMessage.fileName || 'fichier',
            mimetype: originalMsg.message.documentMessage.mimetype || undefined,
            caption: caption,
            mentions: [sender]
          });
        } else {
          const type = originalMsg.message.imageMessage ? 'image' :
                       originalMsg.message.videoMessage ? 'video' : 'sticker';
          await sock.sendMessage(chatId, {
            [type]: buffer,
            caption: type !== 'sticker' ? caption : undefined,
            mentions: [sender]
          });
        }
      }
    } catch (e) {
      console.error('[ANTIDELETE] Erreur envoi :', e.message);
    }
  }
}

function getCachedMessage(chatId, id) {
  const chatCache = messageCache.get(chatId);
  if (!chatCache) return null;
  return chatCache.get(id) || null;
}

// Conversion Buffer / base64 -> Buffer (comme MON-BOT-VV viewonce.js toBuffer).
function mediaToBuffer(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    const clean = value.includes(',') ? value.slice(value.indexOf(',') + 1) : value;
    try { return Buffer.from(clean, 'base64'); } catch (e) { return null; }
  }
  if (Buffer.isBuffer(value)) return value;
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

// mediaKey valide = exactement 32 octets (MON-BOT-VV viewonce.js getMediaKey).
function validMediaKey(media) {
  const key = mediaToBuffer(media && media.mediaKey);
  return key && key.length === 32 ? key : null;
}

function hasDownloadKeys(media) {
  if (!media || typeof media !== 'object') return false;
  const location = media.directPath || media.url || media.thumbnailDirectPath;
  return !!(validMediaKey(media) && location);
}

function isZeroHash(value) {
  if (!value) return true;
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  return buf.length === 0 || buf.every((b) => b === 0);
}

function unwrapDeep(raw) {
  let c = raw;
  for (let i = 0; i < 8 && c && typeof c === 'object'; i++) {
    const inner =
      c.viewOnceMessageV2?.message ||
      c.viewOnceMessage?.message ||
      c.viewOnceMessageV2Extension?.message ||
      c.ephemeralMessage?.message ||
      c.documentWithCaptionMessage?.message ||
      c.associatedChildMessage?.message ||
      c.deviceSentMessage?.message ||
      c.secretEncryptedMessage?.secretEncOrIntroMessage?.message ||
      c.secretEncOrIntroMessage?.message ||
      c.editedMessage?.message;
    if (inner && typeof inner === 'object') { c = inner; continue; }
    const keys = Object.keys(c).filter((k) => k !== 'messageContextInfo');
    if (keys.length === 1) {
      const v = c[keys[0]];
      if (v && typeof v === 'object' && v.message && typeof v.message === 'object' && !Buffer.isBuffer(v)) { c = v.message; continue; }
    }
    break;
  }
  return c;
}

function describeMedia(messageOrContent) {
  const raw = messageOrContent && messageOrContent.message
    ? messageOrContent.message
    : messageOrContent;
  let content = unwrapDeep(raw) || {};
  if (!content.imageMessage && !content.videoMessage && !content.audioMessage && !content.documentMessage) {
    try {
      const ex = extractMessageContent(raw);
      if (ex && (ex.imageMessage || ex.videoMessage || ex.audioMessage || ex.documentMessage || ex.stickerMessage)) content = ex;
      else if (ex) content = unwrapDeep(ex) || content;
    } catch (e) {}
  }
  const type = content.imageMessage ? 'image'
    : content.videoMessage ? 'video'
    : content.audioMessage ? 'audio'
    : content.documentMessage ? 'document'
    : content.stickerMessage ? 'sticker'
    : null;
  if (!type) return { type: null, media: null, hasMediaKey: false, hasDirectPath: false, zeroHash: true };
  const media = content[type + 'Message'] || content.stickerMessage || content.documentMessage || null;
  return {
    type,
    media,
    hasMediaKey: !!(media && media.mediaKey && media.mediaKey.length),
    hasDirectPath: !!(media && (media.directPath || media.url)),
    zeroHash: isZeroHash(media && media.fileSha256)
  };
}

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
    const inner =
      root.viewOnceMessageV2?.message ||
      root.viewOnceMessage?.message ||
      root.viewOnceMessageV2Extension?.message ||
      root.documentWithCaptionMessage?.message ||
      root.associatedChildMessage?.message;
    const content = inner || root;
    for (const t of ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage']) {
      if (content[t]) {
        content[t].viewOnce = false;
        content[t].viewOnceV2 = false;
        if (!('url' in content[t])) content[t].url = '';
      }
    }
    if (msg.message?.viewOnceMessageV2?.message) msg.message = msg.message.viewOnceMessageV2.message;
    else if (msg.message?.viewOnceMessage?.message) msg.message = msg.message.viewOnceMessage.message;
    else if (msg.message?.viewOnceMessageV2Extension?.message) msg.message = msg.message.viewOnceMessageV2Extension.message;
    else if (msg.message?.documentWithCaptionMessage?.message) msg.message = msg.message.documentWithCaptionMessage.message;
    else if (msg.message?.associatedChildMessage?.message) msg.message = msg.message.associatedChildMessage.message;
    return msg;
  } catch (e) {
    return target;
  }
}

function buildRetryNode(key, timestamp) {
  const attrs = {
    id: key && key.id ? String(key.id) : '',
    t: String(Number(timestamp) || Math.floor(Date.now() / 1000)),
    from: (key && (key.remoteJid || key.participant)) || '',
    type: 'text',
  };
  // Un message de groupe exige le participant (et son équivalent PN/LID) :
  // sans lui, decodeMessageNode lève « No participant in group message » et
  // le reçu de retry n'est jamais envoyé.
  if (key && key.participant) {
    attrs.participant = key.participant;
    if (key.participantAlt) {
      if (String(key.participant).endsWith('@lid')) attrs.participant_pn = key.participantAlt;
      else attrs.participant_lid = key.participantAlt;
      // Reçu de retry en groupe LID : recipient (PN de l'expéditeur) aide
      // l'application de l'expéditeur (surtout Android) à retrouver le message.
      attrs.recipient = key.participantAlt;
    }
  }
  return { tag: 'message', attrs, content: [] };
}

// Tours de réexpédition par message : la réponse à une demande PDO/retry peut
// arriver sans clé (copie « stub » du serveur) ou après plusieurs secondes,
// surtout quand l'expéditeur est le téléphone principal (Android). On relance
// la demande par tours espacés (le cache Baileys déduplique à 8 s), au lieu
// d'abandonner dès le premier échec.
const resendAttempts = new Map(); // id -> { count, lastAt }
const tsMemoryById = new Map(); // id -> timestamp du message d'origine
const fromMeMemoryById = new Map(); // id -> fromMe de la première arrivée

async function requestViewOnceResend(sock, m, reason) {
  if (!sock || !m || !m.key) return false;
  const chatId = m.key.remoteJid;
  const id = m.key.id;
  if (!chatId || !id) return false;
  // Les copies « stub » réexpédiées arrivent sans horodatage (et parfois avec
  // un fromMe reconstruit) : enrichir depuis le message d'origine en cache
  // pour garder le vrai timestamp (reçu de retry) et le vrai fromMe.
  let effKey = m.key;
  let effTs = m.messageTimestamp;
  try {
    const orig = getCachedMessage(chatId, id);
    if (orig && orig.key) {
      effKey = { ...orig.key };
      for (const k of Object.keys(m.key)) if (m.key[k] !== undefined) effKey[k] = m.key[k];
      if (!effTs && orig.messageTimestamp) effTs = orig.messageTimestamp;
    }
  } catch (e) {}
  if (!effTs && tsMemoryById.has(id)) effTs = tsMemoryById.get(id);
  // Mémoriser UNE seule fois, depuis la première arrivée (les copies stub
  // réexpédiées portent un autre timestamp et un fromMe reconstruit) :
  // les tours suivants doivent garder l'original.
  if (!tsMemoryById.has(id) && effTs) tsMemoryById.set(id, effTs);
  if (tsMemoryById.has(id)) effTs = tsMemoryById.get(id);
  if (!fromMeMemoryById.has(id)) fromMeMemoryById.set(id, !!effKey.fromMe);
  effKey = { ...effKey, fromMe: fromMeMemoryById.get(id) };
  const now = Date.now();
  let prev = resendAttempts.get(id) || { count: 0, lastAt: 0 };
  // Épisode de demandes terminé depuis > 2 min : un .vv manuel ultérieur doit
  // pouvoir relancer de vrais tours au lieu de se voir opposer « épuisé ».
  if (prev.lastAt && now - prev.lastAt > 120000) prev = { count: 0, lastAt: 0 };
  if (prev.count >= 4) {
    console.log('[VV-CAPTURE] resend abandonné (4 tours épuisés):', id, reason);
    return false;
  }
  if (now - prev.lastAt < 10000) return false; // Baileys déduplique à 8 s : espacer à 10 s
  resendAttempts.set(id, { count: prev.count + 1, lastAt: now });
  console.log('[VV-CAPTURE] round resend #' + (prev.count + 1) + ' (' + reason + '):', chatId, id,
    'fromMe=' + !!effKey.fromMe, 'ts=' + (effTs || '-'));

  if (typeof sock.requestPlaceholderResend === 'function') {
    try {
      const rid = await sock.requestPlaceholderResend({
        remoteJid: chatId,
        id,
        fromMe: !!effKey.fromMe,
        participant: effKey.participant || undefined,
        participantAlt: effKey.participantAlt || undefined,
        remoteJidAlt: effKey.remoteJidAlt || undefined,
      }, {
        key: effKey,
        messageTimestamp: effTs,
        pushName: m.pushName,
        participant: effKey.participant || undefined,
        participantAlt: effKey.participantAlt || undefined,
        remoteJidAlt: effKey.remoteJidAlt || undefined,
      });
      console.log('[VV-CAPTURE] placeholder resend demandé:', rid || '-', '(' + reason + ')');
    } catch (e) {
      console.log('[VV-CAPTURE] placeholder resend échoué :', String((e && e.message) || e).slice(0, 160));
    }
  }
  // Reçu de retry à l'expéditeur : son appareil réexpédie le message complet.
  // Sans effet pour nos propres envois (fromMe) : on ne se le demande pas.
  if (typeof sock.sendRetryRequest === 'function' && !effKey.fromMe) {
    try {
      const node = buildRetryNode(effKey, effTs);
      await sock.sendRetryRequest(node);
      console.log('[VV-CAPTURE] retry receipt envoyé à l\'expéditeur pour', id, '(' + reason + ')');
    } catch (e) {
      console.log('[VV-CAPTURE] retry receipt échoué :', String((e && e.message) || e).slice(0, 160));
    }
  }
  return true;
}

async function captureViewOnce(sock, m) {
  if (!m || !m.key) return null;
  if (!isViewOnceMessage(m)) return null;

  const chatId = m.key.remoteJid;
  const id = m.key.id;
  if (!chatId || !id) return null;

  const existing = getStoredMedia(chatId, id);
  if (existing) return existing;

  const info = describeMedia(m);
  if (!info.type || !info.media) {
    // Placeholder vue unique (unavailable) : le contenu n'est pas dans le
    // message reçu. On demande à l'appareil principal de le réexpédier
    // (placeholder resend Baileys) ; la réponse arrivera en upsert/update
    // et repassera par cette capture avec le contenu complet.
    console.log('[VV-CAPTURE] vue unique placeholder sans contenu:', chatId, id,
      'isViewOnceKey=' + !!m.key.isViewOnce, 'stub=' + (m.messageStubType || ''), 'topKeys=' + Object.keys(m.message || {}).join(','));
    await requestViewOnceResend(sock, m, 'placeholder');
    return null;
  }

  const desc = descriptorFromMessage(m, info);
  if (desc) saveDescriptor(chatId, id, desc);
  console.log('[VV-CAPTURE] arrivée vue unique:', info.type, id, 'chat=' + chatId,
    'mediaKey=' + (bufLen(info.media.mediaKey) ? bufLen(info.media.mediaKey) + 'o' : 'ABSENT'),
    'directPath=' + (info.media.directPath ? 'oui' : 'ABSENT'),
    'url=' + (info.media.url ? 'oui' : 'ABSENT'),
    'zeroHash=' + info.zeroHash,
    'fromMe=' + !!(m.key && m.key.fromMe),
    'topKeys=' + Object.keys(m.message || {}).join(','));

  // Média présent mais sans clé téléchargeable (copie « stub » reçue après une
  // réexpédition, typique expéditeur Android) : les essais directs échoueraient
  // à coup sûr. On redemande la réexpédition par tours plutôt que d'abandonner.
  if (!hasDownloadKeys(info.media)) {
    console.log('[VV-CAPTURE] arrivée sans clé téléchargeable → nouvelle demande de réexpédition:', id);
    await requestViewOnceResend(sock, m, 'stub-sans-cle');
    return null;
  }

  const tryDownload = async (target) => downloadMediaMessage(target, 'buffer', {}, {
    reuploadRequest: sock && typeof sock.updateMediaMessage === 'function'
      ? (msg) => sock.updateMediaMessage(msg)
      : undefined
  });

  const hasMk = bufLen(info.media.mediaKey) > 0;
  let buffer = null;
  const attempts = [];
  attempts.push(['direct', () => tryDownload(m)]);
  attempts.push(['patch', () => tryDownload(patchForDownload(m))]);
  if (hasMk && sock && typeof sock.updateMediaMessage === 'function') {
    attempts.push(['update', async () => {
      const updated = await sock.updateMediaMessage(m);
      if (!updated) throw new Error(i18n.t('commands.cmd_325'));
      return tryDownload(updated);
    }]);
    attempts.push(['update+patch', async () => {
      const updated = await sock.updateMediaMessage(patchForDownload(m));
      if (!updated) throw new Error(i18n.t('commands.cmd_326'));
      return tryDownload(updated);
    }]);
  }

  for (let round = 1; round <= 2 && !buffer; round++) {
    for (const [label, fn] of attempts) {
      try {
        const got = await fn();
        if (got && got.length) { buffer = got; break; }
      } catch (e) {
        console.log('[VV-CAPTURE] essai ' + label + ' (tour ' + round + ') échoué :', String((e && e.message) || e).slice(0, 160));
      }
    }
    if (!buffer && round === 1) await new Promise((r) => setTimeout(r, 600));
  }

  let thumbnailOnly = false;

  // Etape 2 (MON-BOT-VV downloadOnce) : telechargement direct avec la cle
  // valide (32 octets), pour les messages qui n'ont que directPath.
  const directKey = validMediaKey(info.media);
  if (!buffer && directKey && (info.media.directPath || info.media.url)) {
    try {
      const stream = await downloadContentFromMessage(
        { mediaKey: directKey, directPath: info.media.directPath, url: info.media.url },
        info.type,
        {}
      );
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const got = Buffer.concat(chunks);
      if (got && got.length) buffer = got;
    } catch (e) {
      console.log('[VV-CAPTURE] téléchargement direct échoué :', String((e && e.message) || e).slice(0, 160));
    }
  }

  // Etape 3 (MON-BOT-VV) : vignette jpegThumbnail en dernier recours.
  if (!buffer) {
    const thumb = mediaToBuffer(info.media && info.media.jpegThumbnail);
    if (thumb && thumb.length) {
      buffer = thumb;
      thumbnailOnly = true;
      console.log('[VV-CAPTURE] seule la vignette est disponible pour', id, '(' + thumb.length + ' octets)');
    }
  }

  if (!buffer) {
    console.log('[VV-CAPTURE] téléchargement impossible pour le moment, descripteur conservé:', id,
      hasMk ? '(les clés sont là : une recuperation pourra réessayer)' : '(sans mediaKey : récupération impossible sans le message original)');
    return null;
  }

  const data = {
    buffer,
    type: thumbnailOnly ? 'image' : info.type,
    mimetype: thumbnailOnly ? 'image/jpeg' : info.media.mimetype,
    caption: info.media.caption || info.media.fileName || '',
    ptt: !!info.media.ptt,
    thumbnailOnly,
    descriptor: desc,
    savedAt: Date.now(),
  };
  saveStoredMedia(chatId, id, data);
  if (desc) saveDescriptor(chatId, id, desc);
  resendAttempts.delete(id);
  tsMemoryById.delete(id);
  fromMeMemoryById.delete(id);
  console.log('[VV-CAPTURE] vue unique capturée:', info.type, id, buffer.length + ' octets');
  return data;
}

function getStoredMedia(chatId, id) {
  const store = mediaStore.get(chatId);
  if (store && store.get(id)) return store.get(id);

  const disk = loadStoredMedia(chatId, id);
  if (disk) {
    if (!mediaStore.has(chatId)) mediaStore.set(chatId, new Map());
    mediaStore.get(chatId).set(id, disk);
    return disk;
  }
  return null;
}

module.exports = {
  cacheMessage,
  handleAntiDelete,
  getCachedMessage,
  getCachedMessageAnyChat,
  messageCache,
  mediaStore,
  captureViewOnce,
  getStoredMedia,
  saveStoredMedia,
  saveDescriptor,
  getStoredDescriptor,
  findStoredAnyChat,
  descriptorFromMessage,
  buildMessageFromDescriptor,
  mediaFromDescriptor,
  listStoredViewOnce,
  isViewOnceMessage,
  patchForDownload,
  unwrapDeep,
  buildRetryNode,
  describeMedia,
  hasDownloadKeys,
  isZeroHash
};
