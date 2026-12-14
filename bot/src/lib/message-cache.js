'use strict';

/**
 * message-cache.js — cache persistant des derniers messages par discussion.
 * Sert a deux choses :
 *  1. la suppression par reaction (reagir 🗑️ sur un message pour le supprimer),
 *     y compris apres un redemarrage du bot ;
 *  2. la suppression du message CITE par une reaction.
 * Persistance : JSON via lib/database, ecriture differree pour ne pas
 * solliciter le disque a chaque message.
 */

const db = require('./database');

const MAX_PER_CHAT = 200;
const STORE_NAME = 'message_cache';

// { [chatId]: { [msgId]: { key, sender, text, ts } } }
let store = db.get(STORE_NAME) || {};
let dirty = false;
let flushTimer = null;

function scheduleFlush() {
  if (dirty) return;
  dirty = true;
  flushTimer = setTimeout(flush, 5000);
  if (flushTimer.unref) flushTimer.unref();
}

function flush() {
  if (!dirty) return;
  dirty = false;
  try { db.set(STORE_NAME, store); } catch (e) { /* disque indisponible : on continue */ }
}

function prune(chatCache) {
  const ids = Object.keys(chatCache);
  if (ids.length <= MAX_PER_CHAT) return;
  ids.sort((a, b) => (chatCache[a].ts || 0) - (chatCache[b].ts || 0));
  for (const id of ids.slice(0, ids.length - MAX_PER_CHAT)) delete chatCache[id];
}

// Id du message cite par ce message (reply), utile pour la suppression par reaction.
function quotedIdOf(msg) {
  try {
    const c = msg.message || {};
    const ctx =
      c.extendedTextMessage?.contextInfo ||
      c.imageMessage?.contextInfo ||
      c.videoMessage?.contextInfo ||
      c.documentMessage?.contextInfo ||
      null;
    return (ctx && ctx.stanzaId) || null;
  } catch (e) {
    return null;
  }
}

function remember(msg) {
  if (!msg || !msg.key || !msg.key.id || !msg.key.remoteJid) return;
  if (msg.key.remoteJid === 'status@broadcast') return;
  const chatId = msg.key.remoteJid;
  if (!store[chatId]) store[chatId] = {};
  store[chatId][msg.key.id] = {
    key: {
      remoteJid: chatId,
      id: msg.key.id,
      fromMe: !!msg.key.fromMe,
      participant: msg.key.participant || undefined,
      participantAlt: msg.key.participantAlt || undefined,
      participantPn: msg.key.participantPn || undefined,
      remoteJidAlt: msg.key.remoteJidAlt || undefined
    },
    sender: msg.key.participant || (chatId.endsWith('@g.us') ? null : chatId),
    text: (msg.body || msg.text || '').slice(0, 200),
    quotedId: quotedIdOf(msg),
    ts: Number(msg.messageTimestamp || 0)
  };
  prune(store[chatId]);
  scheduleFlush();
}

function get(chatId, id) {
  return (store[chatId] && store[chatId][id]) || null;
}

process.on('exit', flush);

module.exports = { remember, get, flush };
