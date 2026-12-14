'use strict';

/**
 * Anti-doublon et identification de la session proprietaire d'un expediteur.
 *
 * - `claim` empeche qu'un meme evenement WhatsApp declenche deux fois la meme
 *   commande, y compris entre sessions differentes.
 * - le registre des sessions permet de reconnaitre qu'un message vient du
 *   compte d'une autre session connectee : dans ce cas, seule cette session
 *   doit le traiter.
 *
 * WhatsApp utilise des PN et des LID : un meme compte peut donc etre vu sous
 * plusieurs identifiants. Le registre conserve TOUS ces identifiants et les
 * rattache a la session qui les possede, sinon le proprietaire d'une session
 * n'est pas reconnu quand le message arrive avec un LID.
 */

const claimed = new Map();
const activeSessions = new Set();
const identityOwner = new Map(); // identifiant normalise -> numero de session
const TTL = 120_000;

const digits = (value) => String(value == null ? '' : value)
  .split('@')[0].split(':')[0].replace(/\D/g, '');

const asList = (value) => Array.isArray(value) ? value : (value == null || value === '' ? [] : [value]);

/** Identifiants connus d'un socket connecte (PN, LID, device...). */
const socketIdentities = (sock, extra = []) => {
  const out = [...asList(extra)];
  if (sock && typeof sock === 'object') {
    try {
      const { botIdentities } = require('./sender');
      out.push(...botIdentities(sock));
    } catch (e) { /* socket sans metadonnees */ }
  }
  return out;
};

const addAliases = (sessionId, identities) => {
  const n = digits(sessionId);
  if (!n) return;
  activeSessions.add(n);
  identityOwner.set(n, n);
  for (const value of asList(identities)) {
    const id = digits(value);
    if (id) identityOwner.set(id, n);
  }
};

/**
 * Reserve un evenement pour une session.
 * `extraKeys` permet d'ajouter des cles de repli quand l'ID WhatsApp n'est pas
 * identique entre deux sessions (ex. representations LID / PN differentes).
 * La premiere session qui obtient le claim traite ; les autres ignorent.
 */
const claim = (chatJid, msgId, sessionId, extraKeys = []) => {
  const keys = [...new Set([
    `${chatJid || ''}:${msgId || ''}`,
    ...(Array.isArray(extraKeys) ? extraKeys : [extraKeys])
  ].filter((k) => k && k !== ':'))];
  if (!keys.length) return true;

  const now = Date.now();
  for (const [k, v] of claimed.entries()) {
    if (now - v.time > TTL) claimed.delete(k);
  }
  if (keys.some((k) => claimed.has(k))) return false;
  for (const k of keys) claimed.set(k, { sessionId, time: now });
  return true;
};

/**
 * Numero de la session connectee qui correspond a l'un des IDs de l'expediteur.
 * Les PN et les LID des sessions connectees sont tous pris en compte.
 */
const sessionOwning = (ids) => {
  if (!Array.isArray(ids)) return null;
  for (const id of ids) {
    const n = digits(id);
    if (!n) continue;
    if (identityOwner.has(n)) return identityOwner.get(n);
    if (activeSessions.has(n)) return n;
  }
  return null;
};

/**
 * Enregistre une session. Accepte soit un numero, soit directement le socket
 * connecte : dans ce dernier cas, tous ses identifiants sont enregistres.
 */
const registerSession = (sessionOrSock, identities = []) => {
  if (sessionOrSock && typeof sessionOrSock === 'object') {
    const sock = sessionOrSock;
    const id = digits((sock.user && sock.user.id) || asList(identities)[0] || '');
    addAliases(id, socketIdentities(sock, identities));
    return [...activeSessions];
  }
  addAliases(sessionOrSock, identities);
  return [...activeSessions];
};

const unregisterSession = (sessionOrSock, identities = []) => {
  const isSock = Boolean(sessionOrSock && typeof sessionOrSock === 'object');
  const fromSock = isSock ? digits((sessionOrSock.user && sessionOrSock.user.id) || '') : '';
  const n = fromSock || digits(sessionOrSock) || digits(asList(identities)[0]);
  if (!n) return [...activeSessions];
  activeSessions.delete(n);
  for (const [id, owner] of identityOwner.entries()) {
    if (owner === n) identityOwner.delete(id);
  }
  return [...activeSessions];
};

module.exports = { claim, sessionOwning, registerSession, unregisterSession, digits };
