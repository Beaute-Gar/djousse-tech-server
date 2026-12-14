'use strict';

/**
 * agent-autonomous.js — initiative autonome du bot, sans commande.
 *
 * Le bot observe ses groupes et publie, de sa propre initiative :
 *  1. une synthèse de bienvenue contextuelle quand il est ajouté à un groupe
 *     (il analyse le nom et la description, cherche des informations
 *     pertinentes sur le web, publie une synthèse naturelle) ;
 *  2. une brève quotidienne par groupe (heure réglable par groupe via la
 *     setting brief_hour_<chat>, par défaut 8h).
 *
 * Aucune commande : tout est événementiel. Désactivation par groupe via
 * la setting brief_<chat> = false. Toute l'IA passe par lib/ai-text.js
 * (AV_AI=off coupe la boucle proprement).
 */

const ai = require('./ai-text');
const webSearch = require('./web-search');
const db = require('./database');
const { sendWithTyping } = require('./presence');

const CHECK_INTERVAL_MS = 15 * 60 * 1000; // verif des horaires toutes les 15 min
const DEFAULT_HOUR = 8;

const inflight = new Set();  // chatId en cours de synthese (anti-doublon)
const timers = new Map();    // socket -> interval

const todayKey = () => new Date().toISOString().slice(0, 10);

/* ------------------------------ Pipeline ------------------------------ */

// Genere des requetes de recherche adaptees au theme du groupe.
async function buildQueries(subject, desc) {
  const fallback = [subject].filter(Boolean);
  if (!ai.enabled()) return fallback;
  try {
    const out = await ai.ask(
      `Un groupe WhatsApp s'appelle "${subject}"` +
      (desc ? ` et a pour description : "${desc.slice(0, 300)}"` : '') +
      `.\nPropose 2 requetes de recherche web courtes, en français, pour trouver des informations utiles et actuelles sur ce theme.\n` +
      `Reponds UNIQUEMENT avec les 2 requetes, une par ligne, sans numérotation.`,
      { maxTokens: 100 }
    );
    const lines = String(out).split('\n').map((l) => l.replace(/^[\d.\-•*]+\s*/, '').trim()).filter((l) => l.length > 2 && l.length < 120);
    return lines.length ? lines.slice(0, 2) : fallback;
  } catch (e) {
    return fallback;
  }
}

// Recherche web + redaction de la synthese finale.
async function research(subject, desc) {
  const queries = await buildQueries(subject, desc);
  const sources = await webSearch.search(queries, 4);
  if (!sources.length) return null;

  const sourceBlock = sources
    .map((s, i) => `[${i + 1}] ${s.title}\n${s.snippet}\nSource : ${s.url}`)
    .join('\n\n');

  let text = null;
  if (ai.enabled()) {
    try {
      text = await ai.ask(
        `Tu es le bot d'un groupe WhatsApp nommé "${subject}"` +
        (desc ? ` (description : "${desc.slice(0, 300)}")` : '') +
        `.\nRédige, à partir UNIQUEMENT des sources ci-dessous, une synthèse naturelle et utile pour les membres de ce groupe.\n` +
        `Consignes : français naturel, 120 à 180 mots, pas de listes à puces, pas de titre, adapte le ton au theme du groupe, cite les sources entre crochets [1] [2] quand tu les utilises, ne rien inventer au-dela des sources.\n\nSOURCES :\n${sourceBlock}`,
        { maxTokens: 600 }
      );
    } catch (e) { /* repli : synthese mecanique */ }
  }

  if (!text) {
    // Repli sans IA : synthese mecanique honnete.
    text = `Quelques informations sur « ${subject} » trouvées en ligne :\n\n` +
      sources.slice(0, 3).map((s, i) => `${i + 1}. ${s.snippet.slice(0, 200)}\n(${s.url})`).join('\n\n');
  }

  return { text, sources };
}

// Publie la synthese dans le groupe, avec mention discrete des sources.
async function publishTo(sock, chatId, result) {
  const footer = '\n\n' + result.sources.slice(0, 3).map((s) => `🔗 ${s.url}`).join('\n');
  await sendWithTyping(sock, chatId, { text: result.text + footer });
}

/* ------------------------------ Déclencheurs ------------------------------ */

// Synthese de bienvenue : le bot vient d'etre ajoute a un groupe.
async function groupIntroduce(sock, meta) {
  const chatId = meta.id;
  if (!chatId || inflight.has(chatId)) return;
  if (db.getSetting(`brief_${chatId}`, true) === false) return;
  if (!ai.enabled()) return;

  inflight.add(chatId);
  try {
    const subject = meta.subject || '';
    if (!subject) return;
    const desc = meta.desc || '';
    const result = await research(subject, desc);
    if (result) await publishTo(sock, chatId, result);
  } catch (e) {
    console.error('[AGENT] synthese d\'arrivée impossible :', (e && e.message) || e);
  } finally {
    inflight.delete(chatId);
  }
}

// Breve quotidienne : programmee par groupe sur l'heure brief_hour_<chat>.
async function dailyCheck(sock, knownGroups) {
  const now = new Date();
  const hour = now.getHours();
  for (const meta of knownGroups) {
    const chatId = meta.id;
    if (!chatId || !chatId.endsWith('@g.us')) continue;
    if (db.getSetting(`brief_${chatId}`, true) === false) continue;
    if (!ai.enabled()) return;

    const wanted = Number(db.getSetting(`brief_hour_${chatId}`, DEFAULT_HOUR));
    if (hour !== wanted) continue;
    if (db.getSetting(`brief_last_${chatId}`, '') === todayKey()) continue;

    if (inflight.has(chatId)) continue;
    inflight.add(chatId);
    try {
      db.setSetting(`brief_last_${chatId}`, todayKey());
      const subject = meta.subject || '';
      if (!subject) continue;
      const result = await research(subject, meta.desc || '');
      if (result) await publishTo(sock, chatId, result);
    } catch (e) {
      console.error('[AGENT] breve quotidienne impossible :', (e && e.message) || e);
    } finally {
      inflight.delete(chatId);
    }
  }
}

/* ------------------------------ Câblage ------------------------------ */

// Demarre la surveillance pour une session : liste des groupes + verif horaire.
async function initSession(sock) {
  if (timers.has(sock)) return;

  const known = new Map(); // chatId -> meta
  const refresh = async () => {
    try {
      const groups = await sock.groupFetchAllParticipating();
      for (const meta of Object.values(groups || {})) known.set(meta.id, meta);
    } catch (e) { /* reseau : on garde l'ancien liste */ }
  };

  await refresh();

  const interval = setInterval(() => {
    dailyCheck(sock, known.values()).catch((e) =>
      console.error('[AGENT] erreur de planification :', (e && e.message) || e));
  }, CHECK_INTERVAL_MS);
  if (interval.unref) interval.unref();
  timers.set(sock, interval);

  // Rafraichit la liste des groupes quand WhatsApp signale un changement.
  const onGroupsUpdate = () => { refresh().catch(() => {}); };
  sock.ev.on('groups.upsert', onGroupsUpdate);
  sock.ev.on('groups.update', onGroupsUpdate);
}

module.exports = { initSession, groupIntroduce, research, buildQueries };
