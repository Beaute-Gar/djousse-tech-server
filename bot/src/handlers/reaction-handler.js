'use strict';
const i18n = require('../lib/i18n');

/**
 * reaction-handler.js — actions par reaction dans les groupes selectionnes.
 *
 * Declencheur : uniquement la session connectee au bot (reaction.key.fromMe,
 * c'est-a-dire un appareil du compte proprietaire). Les reactions des autres
 * membres (meme admins) sont ignorees.
 *
 *  - 🗑️ (defaut, delete_emoji_<chat>) : supprime le message reagit pour tout
 *    le monde ; si ce message est une reponse, c'est le message CITE qui est
 *    supprime (prioritaire). Le bot doit etre admin du groupe pour supprimer
 *    les messages des autres (sinon WhatsApp refuse : reaction ❌ en retour).
 *  - 📌 (defaut, pin_emoji_<chat>) : bascule — epingle le message reagit
 *    (24 h, comme .pin) ou le desepingle s'il est deja epingle par ce biais
 *    (registre pinned_react_<chat>, meme registre alimente par .pin/.unpin).
 *  - ⭐ (defaut, save_emoji_<chat>) : enregistre le message dans le chat
 *    prive de la session (transfert du contenu si le message complet est en
 *    cache memoire, sinon resume texte du cache persistant).
 *  - ⚠️ (defaut, warn_emoji_<chat>) : avertissement a l'auteur (systeme
 *    warns_<chat> / warnlimit_<chat> des protections, expulsion au seuil si
 *    le bot est admin).
 *  - ❤️ (defaut, pardon_emoji_<chat>) : retire un avertissement a l'auteur.
 *  - 🔒 / 🔓 (defaut, lock_emoji_<chat> / unlock_emoji_<chat>) : verrouille /
 *    deverrouille le groupe (mode annonce : seuls les admins parlent).
 *  - ⏰ (defaut, remind_emoji_<chat>) : programme un rappel du message dans
 *    le chat prive de la session apres remind_delay_<chat> ms (defaut 1 h).
 *    Persistant (base `reminders_v1`), execute meme apres redemarrage.
 *  - 🔗 (defaut, link_emoji_<chat>) : envoie le lien d'invitation du groupe
 *    dans le chat prive de la session.
 *  - 🚫 (defaut, kick_emoji_<chat>) : exclut l'auteur du groupe — CONFIRMATION
 *    requise : un premier appui arme l'exclusion (reaction ❓ du bot), un
 *    second appui sur le meme message sous 30 s l'execute.
 *
 * Event Baileys 7 : 'messages.reaction' ->
 *   [{ key: <cle du message cible>, reaction: { text, key: <cle de la reaction> } }]
 *
 * Actif uniquement dans les groupes autorises de l'application
 * (group-allowlist) et lisibles par le bot (group-owner), comme les autres
 * handlers. Persistance via lib/message-cache (apres redemarrage OK).
 */

const db = require('../lib/database');
const msgCache = require('../lib/message-cache');
const style = require('../config/style');

let groupAllowlist = null;
let groupOwner = null;
let getGroupMeta = null;
let phoneOf = null;
let pretty = null;
let getFullCachedMessage = null;
try { groupAllowlist = require('../lib/group-allowlist'); } catch (e) {}
try { groupOwner = require('../core/group-owner'); } catch (e) {}
try { ({ getGroupMeta } = require('../lib/helpers')); } catch (e) {}
try { ({ phoneOf, pretty } = require('../lib/phone')); } catch (e) {}
try {
  const ad = require('./antidelete-handler');
  getFullCachedMessage = (chatId, id) =>
    (ad.getCachedMessage && ad.getCachedMessage(chatId, id)) ||
    (ad.getCachedMessageAnyChat && ad.getCachedMessageAnyChat(id)) ||
    null;
} catch (e) {}

// Emojis "faisant autorite" : le selecteur de variation ne change pas le sens.
const canon = (emoji) => String(emoji || '').replace(/\uFE0F/g, '').trim();
const num = (jid) => String(jid || '').split('@')[0].split(':')[0];
const sameNum = (a, b) => num(a) !== '' && num(a) === num(b);
const idsOf = (p) => [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean);
const REMIND_DEFAULT_MS = 3600000; // 1 h
const KICK_CONFIRM_MS = 30000;

// Exclusions armees en attente du second appui : cle -> timestamp d'armement.
const pendingKicks = new Map();

function isBotAdminNow(sock, meta) {
  if (!meta || !Array.isArray(meta.participants)) return false;
  const ids = [sock && sock.user && sock.user.id, sock && sock.user && sock.user.lid].filter(Boolean);
  return meta.participants.some((p) => p.admin && idsOf(p).some((i) => ids.some((b) => sameNum(b, i))));
}

function ownJid(sock) {
  const id = sock && sock.user && sock.user.id;
  if (!id) return null;
  const user = String(id).split('@')[0].split(':')[0];
  const server = (String(id).split('@')[1] || 's.whatsapp.net').replace(/:\d+$/, '');
  return user ? `${user}@${server}` : null;
}

async function reactSafe(sock, chatId, key, text) {
  try {
    await sock.sendMessage(chatId, { react: { text, key } });
  } catch (e) { /* best effort */ }
}

// Journal de modération privé : rapport envoyé dans le chat privé de la session.
async function journalModo(sock, text) {
  try {
    const selfJid = ownJid(sock);
    if (!selfJid) return;
    await sock.sendMessage(selfJid, { text });
  } catch (e) { /* best effort */ }
}

// Contexte lisible pour le journal : nom du groupe, aperçu du message, auteur affiché.
async function journalContext(sock, chatId, targetKey) {
  let subject = chatId;
  let meta = null;
  try {
    meta = getGroupMeta ? await getGroupMeta(sock, chatId) : null;
    if (meta && meta.subject) subject = meta.subject;
  } catch (e) {}
  let author = (targetKey && targetKey.participant) || '-';
  let full = null;
  try { full = getFullCachedMessage && getFullCachedMessage(chatId, targetKey && targetKey.id); } catch (e) {}
  try {
    const phone = phoneOf && meta ? phoneOf(sock, meta, author) : null;
    author = (full && full.pushName) || (pretty ? pretty(phone || author) : null) || author;
  } catch (e) {}
  let preview = '';
  try {
    const m = (full && full.message) || {};
    const inner = m.ephemeralMessage?.message || m.viewOnceMessageV2?.message || m.viewOnceMessage?.message || m;
    preview = inner.conversation || inner.extendedTextMessage?.text || inner.imageMessage?.caption || inner.videoMessage?.caption || '';
    if (!preview && inner.audioMessage) preview = '[Audio]';
    else if (!preview && inner.documentMessage) preview = '[Document] ' + (inner.documentMessage.fileName || '');
    else if (!preview && inner.stickerMessage) preview = '[Sticker]';
    else if (!preview && inner.imageMessage) preview = '[Image]';
    else if (!preview && inner.videoMessage) preview = '[Vidéo]';
  } catch (e) {}
  if (!preview) {
    try {
      const entry = msgCache.get(chatId, targetKey && targetKey.id);
      preview = (entry && entry.text) || '(média sans texte)';
    } catch (e) { preview = '(média sans texte)'; }
  }
  if (preview.length > 120) preview = preview.slice(0, 117) + '…';
  return { subject, author, preview };
}

function getPins(chatId) {
  try { return db.getSetting(`pinned_react_${chatId}`, {}) || {}; } catch (e) { return {}; }
}
function setPins(chatId, pins) {
  try { db.setSetting(`pinned_react_${chatId}`, pins); } catch (e) {}
}

function isBotSender(sock, sender) {
  if (!sender) return false;
  const nums = [sock && sock.user && sock.user.id, sock && sock.user && sock.user.lid]
    .filter(Boolean).map(num);
  return nums.includes(num(sender));
}

async function requireBotAdmin(sock, chatId) {
  let meta = null;
  try { meta = getGroupMeta ? await getGroupMeta(sock, chatId) : null; } catch (e) {}
  if (!isBotAdminNow(sock, meta)) throw new Error(i18n.t('commands.cmd_092'));
  return meta;
}

async function handleTrash(sock, chatId, targetKey) {
  // Message d'un tiers : le bot doit être admin du groupe, sinon WhatsApp
  // ignore la suppression (mais le bot enverrait quand même l'avis, qui
  // déclencherait un repost antidelete trompeur). On refuse avant l'envoi.
  if (!targetKey.fromMe) await requireBotAdmin(sock, chatId);
  await sock.sendMessage(chatId, { delete: targetKey });
  const pins = getPins(chatId);
  if (pins[targetKey.id]) { delete pins[targetKey.id]; setPins(chatId, pins); }
  await reactSafe(sock, chatId, targetKey, '✅');
  const jcTrash = await journalContext(sock, chatId, targetKey);
  await journalModo(sock, `🗑️ Suppression par réaction\nGroupe : ${jcTrash.subject}\nMessage : ${jcTrash.preview}\nAuteur : ${jcTrash.author}`);
  console.log('[REACT] message supprimé par réaction 🗑️:', chatId, targetKey.id);
}

async function handlePinToggle(sock, chatId, targetKey) {
  await requireBotAdmin(sock, chatId);
  const pins = getPins(chatId);
  const now = Date.now();
  const pinned = (pins[targetKey.id] || 0) > now;
  const pinKey = {
    id: targetKey.id,
    remoteJid: chatId,
    fromMe: !!targetKey.fromMe,
    participant: targetKey.participant || undefined,
  };
  if (pinned) {
    await sock.sendMessage(chatId, { pin: { type: 2, time: 0, message: { key: pinKey } } });
    delete pins[targetKey.id];
    setPins(chatId, pins);
    await reactSafe(sock, chatId, targetKey, '✅');
    const jcUnpin = await journalContext(sock, chatId, targetKey);
    await journalModo(sock, `📌 Message désépinglé\nGroupe : ${jcUnpin.subject}\nMessage : ${jcUnpin.preview}\nAuteur : ${jcUnpin.author}`);
    console.log('[REACT] message désépinglé par réaction 📌:', chatId, targetKey.id);
  } else {
    await sock.sendMessage(chatId, { pin: { type: 1, time: 86400, message: { key: pinKey } } });
    pins[targetKey.id] = now + 86400000;
    setPins(chatId, pins);
    await reactSafe(sock, chatId, targetKey, '✅');
    const jcPin = await journalContext(sock, chatId, targetKey);
    await journalModo(sock, `📌 Message épinglé (24 h)\nGroupe : ${jcPin.subject}\nMessage : ${jcPin.preview}\nAuteur : ${jcPin.author}`);
    console.log('[REACT] message épinglé par réaction 📌:', chatId, targetKey.id);
  }
}

async function handleSave(sock, chatId, targetKey, reactedEntry) {
  const selfJid = ownJid(sock);
  if (!selfJid) throw new Error(i18n.t('commands.cmd_023'));
  let full = null;
  try { full = getFullCachedMessage && getFullCachedMessage(chatId, targetKey.id); } catch (e) {}
  if (full && full.message) {
    await sock.sendMessage(selfJid, { forward: full, force: true });
    await reactSafe(sock, chatId, targetKey, '✅');
    console.log('[REACT] message enregistré (transfert complet):', chatId, targetKey.id);
    return;
  }
  const author = (reactedEntry && reactedEntry.sender) || targetKey.participant || '-';
  const text = (reactedEntry && reactedEntry.text) || '(media, contenu complet indisponible)';
  await sock.sendMessage(selfJid, {
    text: i18n.t('commands.cmd_043', { p1: chatId, p2: author, p3: text, p4: targetKey.id }),
  });
  await reactSafe(sock, chatId, targetKey, '✅');
  console.log('[REACT] message enregistré (texte seul, cache mémoire absent):', chatId, targetKey.id);
}

async function handlePardon(sock, chatId, targetKey) {
  const sender = targetKey.participant;
  if (!sender) throw new Error(i18n.t('commands.cmd_008'));
  if (isBotSender(sock, sender)) throw new Error(i18n.t('commands.cmd_009'));
  const warns = db.getSetting(`warns_${chatId}`, {});
  const count = warns[sender] || 0;
  if (count <= 0) {
    await reactSafe(sock, chatId, targetKey, '❌');
    console.log('[REACT] ❤️ aucun avertissement à retirer pour:', chatId, sender);
    return;
  }
  if (count <= 1) delete warns[sender];
  else warns[sender] = count - 1;
  db.setSetting(`warns_${chatId}`, warns);
  await reactSafe(sock, chatId, targetKey, '✅');
  const jcPardon = await journalContext(sock, chatId, targetKey);
  await journalModo(sock, `❤️ Avertissement retiré — ${jcPardon.author} (restent : ${count - 1})\nGroupe : ${jcPardon.subject}\nMessage : ${jcPardon.preview}`);
  console.log('[REACT] ❤️ avertissement retiré:', chatId, sender, (count - 1) + ' restant(s)');
}

async function handleLock(sock, chatId, targetKey, lock) {
  const meta = await requireBotAdmin(sock, chatId);
  if (meta && typeof meta.announce === 'boolean') {
    if (lock && meta.announce) {
      await reactSafe(sock, chatId, targetKey, '✅');
      await journalModo(sock, `🔒 Groupe déjà verrouillé — ${meta.subject || chatId}`);
      console.log('[REACT] groupe déjà verrouillé (🔒):', chatId);
      return;
    }
    if (!lock && !meta.announce) {
      await reactSafe(sock, chatId, targetKey, '✅');
      await journalModo(sock, `🔓 Groupe déjà déverrouillé — ${meta.subject || chatId}`);
      console.log('[REACT] groupe déjà déverrouillé (🔓):', chatId);
      return;
    }
  }
  await sock.groupSettingUpdate(chatId, lock ? 'announcement' : 'not_announcement');
  await reactSafe(sock, chatId, targetKey, '✅');
  await journalModo(sock, lock ? `🔒 Groupe verrouillé — ${meta.subject || chatId}` : `🔓 Groupe déverrouillé — ${meta.subject || chatId}`);
  console.log(lock ? '[REACT] groupe verrouillé (🔒):' : '[REACT] groupe déverrouillé (🔓):', chatId);
}

async function handleRemind(sock, chatId, targetKey, reactedEntry) {
  const delay = Number(db.getSetting(`remind_delay_${chatId}`, REMIND_DEFAULT_MS)) || REMIND_DEFAULT_MS;
  const list = db.getSetting('reminders_v1', []) || [];
  list.push({
    chatId,
    targetId: targetKey.id,
    sender: targetKey.participant || (reactedEntry && reactedEntry.sender) || '-',
    text: (reactedEntry && reactedEntry.text) || '',
    dueAt: Date.now() + delay,
    createdAt: Date.now(),
  });
  db.setSetting('reminders_v1', list);
  await reactSafe(sock, chatId, targetKey, '✅');
  console.log('[REACT] ⏰ rappel programmé dans', Math.round(delay / 60000), 'min:', chatId, targetKey.id);
}

async function runDueReminders(sock) {
  const list = db.getSetting('reminders_v1', []) || [];
  if (!Array.isArray(list) || !list.length) return;
  const now = Date.now();
  const due = list.filter((r) => r && r.dueAt && r.dueAt <= now);
  if (!due.length) return;
  const selfJid = ownJid(sock);
  if (!selfJid) return; // on réessaiera au prochain passage
  db.setSetting('reminders_v1', list.filter((r) => !r || !r.dueAt || r.dueAt > now));
  for (const r of due) {
    try {
      let full = null;
      try { full = getFullCachedMessage && getFullCachedMessage(r.chatId, r.targetId); } catch (e) {}
      if (full && full.message) {
        await sock.sendMessage(selfJid, { text: i18n.t('commands.cmd_034', { p1: r.sender, p2: r.chatId }) });
        await sock.sendMessage(selfJid, { forward: full, force: true });
      } else {
        await sock.sendMessage(selfJid, {
          text: i18n.t('commands.cmd_033', { p1: r.chatId, p2: r.sender, p3: r.text || '(média)', p4: r.targetId }),
        });
      }
      console.log('[REACT] ⏰ rappel envoyé:', r.chatId, r.targetId);
    } catch (e) {
      console.log('[REACT] ⏰ rappel échoué:', r.chatId, r.targetId, String((e && e.message) || e).slice(0, 160));
    }
  }
}

async function handleLink(sock, chatId, targetKey) {
  const selfJid = ownJid(sock);
  if (!selfJid) throw new Error(i18n.t('commands.cmd_023'));
  const code = await sock.groupInviteCode(chatId);
  if (!code) throw new Error(i18n.t('commands.cmd_229'));
  await sock.sendMessage(selfJid, { text: i18n.t('commands.cmd_055', { p1: chatId, p2: code }) });
  await reactSafe(sock, chatId, targetKey, '✅');
  console.log('[REACT] 🔗 lien du groupe envoyé en privé:', chatId);
}

async function handleKick(sock, chatId, targetKey) {
  const sender = targetKey.participant;
  if (!sender) throw new Error(i18n.t('commands.cmd_008'));
  if (isBotSender(sock, sender)) throw new Error(i18n.t('commands.cmd_009'));
  await requireBotAdmin(sock, chatId);
  const key = `${chatId}|${targetKey.id}|${sender}`;
  const now = Date.now();
  const armedAt = pendingKicks.get(key) || 0;
  if (!armedAt || now - armedAt > KICK_CONFIRM_MS) {
    pendingKicks.set(key, now);
    await reactSafe(sock, chatId, targetKey, '❓');
    console.log('[REACT] 🚫 exclusion armée (second appui sous 30 s pour confirmer):', chatId, sender);
    return;
  }
  pendingKicks.delete(key);
  await sock.groupParticipantsUpdate(chatId, [sender], 'remove');
  await reactSafe(sock, chatId, targetKey, '✅');
  const jcKick = await journalContext(sock, chatId, targetKey);
  await journalModo(sock, `🚫 Membre exclu (double appui)\nGroupe : ${jcKick.subject}\nMembre : ${jcKick.author}\nMessage : ${jcKick.preview}`);
  console.log('[REACT] 🚫 auteur exclu après double confirmation:', chatId, sender);
}

async function handleWarn(sock, chatId, targetKey) {
  const sender = targetKey.participant;
  if (!sender) throw new Error(i18n.t('commands.cmd_008'));
  if (isBotSender(sock, sender)) throw new Error(i18n.t('commands.cmd_009'));
  let meta = null;
  try { meta = getGroupMeta ? await getGroupMeta(sock, chatId) : null; } catch (e) {}
  const botAdmin = isBotAdminNow(sock, meta);
  let label = sender;
  try {
    const phone = phoneOf && meta ? phoneOf(sock, meta, sender) : null;
    label = (pretty ? pretty(phone || sender) : null) || sender;
  } catch (e) {}
  const violation = 'réaction ⚠️ du propriétaire';

  const warns = db.getSetting(`warns_${chatId}`, {});
  warns[sender] = (warns[sender] || 0) + 1;
  db.setSetting(`warns_${chatId}`, warns);
  const limit = db.getSetting(`warnlimit_${chatId}`, 3);

  if (warns[sender] >= limit) {
    if (botAdmin) {
      try {
        await sock.groupParticipantsUpdate(chatId, [sender], 'remove');
        delete warns[sender];
        db.setSetting(`warns_${chatId}`, warns);
        await sock.sendMessage(chatId, {
          text: style.tWarn('moderation.removed_after_warnings', { member: label, limit, violation }),
          mentions: [sender],
        });
        await journalModo(sock, `🚫➡️⚠️ Expulsion après avertissements — ${label}\nGroupe : ${(meta && meta.subject) || chatId}`);
        console.log('[REACT] ⚠️ auteur expulsé après avertissements:', chatId, sender);
        return;
      } catch (e) {
        await sock.sendMessage(chatId, { text: style.tError('moderation.removal_failed') });
        throw e;
      }
    }
    await sock.sendMessage(chatId, {
      text: style.tWarn('moderation.warn_limit_no_admin', { member: label, count: warns[sender], limit }),
      mentions: [sender],
    });
    await reactSafe(sock, chatId, targetKey, '✅');
    await journalModo(sock, `⚠️ Avertissement ${warns[sender]}/${limit} (limite atteinte, bot non-admin) — ${label}\nGroupe : ${(meta && meta.subject) || chatId}`);
    return;
  }

  await sock.sendMessage(chatId, {
    text: style.tWarn('moderation.warning_count', { member: label, violation, count: warns[sender], limit }),
    mentions: [sender],
  });
  await reactSafe(sock, chatId, targetKey, '✅');
  const jcWarn = await journalContext(sock, chatId, targetKey);
  await journalModo(sock, `⚠️ Avertissement ${warns[sender]}/${limit} — ${label}\nGroupe : ${jcWarn.subject}\nMessage : ${jcWarn.preview}`);
  console.log('[REACT] ⚠️ avertissement donné:', chatId, sender, warns[sender] + '/' + limit);
}

async function handleReactionUpdates(sock, updates, sessionName) {
  for (const entry of updates || []) {
    try {
      const targetKeyIn = entry && entry.key;
      const reaction = entry && entry.reaction;
      if (!targetKeyIn || !targetKeyIn.id || !reaction) continue;

      const emoji = canon(reaction.text);
      if (!emoji) continue; // retrait de reaction : ignore

      const chatId = targetKeyIn.remoteJid;
      if (!chatId || !chatId.endsWith('@g.us')) continue; // groupes uniquement

      // Session connectee au bot uniquement (reaction.key.fromMe).
      const reactionKey = reaction.key || {};
      if (!reactionKey.fromMe) continue;

      // Groupes selectionnes dans l'application uniquement.
      if (sessionName && groupAllowlist) {
        let authorized = false;
        try { authorized = groupAllowlist.isGroupAuthorized(sessionName, chatId); } catch (e) {}
        if (!authorized) continue;
      }
      if (groupOwner) {
        try { if (!groupOwner.canRead(sock, chatId)) continue; } catch (e) {}
      }

      const trashEmoji = canon(db.getSetting(`delete_emoji_${chatId}`, '🗑️'));
      const pinEmoji = canon(db.getSetting(`pin_emoji_${chatId}`, '📌'));
      const saveEmoji = canon(db.getSetting(`save_emoji_${chatId}`, '⭐'));
      const warnEmoji = canon(db.getSetting(`warn_emoji_${chatId}`, '⚠️'));
      const pardonEmoji = canon(db.getSetting(`pardon_emoji_${chatId}`, '❤️'));
      const lockEmoji = canon(db.getSetting(`lock_emoji_${chatId}`, '🔒'));
      const unlockEmoji = canon(db.getSetting(`unlock_emoji_${chatId}`, '🔓'));
      const remindEmoji = canon(db.getSetting(`remind_emoji_${chatId}`, '⏰'));
      const linkEmoji = canon(db.getSetting(`link_emoji_${chatId}`, '🔗'));
      const kickEmoji = canon(db.getSetting(`kick_emoji_${chatId}`, '🚫'));
      const action =
        emoji === trashEmoji ? 'trash' :
        emoji === pinEmoji ? 'pin' :
        emoji === saveEmoji ? 'save' :
        emoji === warnEmoji ? 'warn' :
        emoji === pardonEmoji ? 'pardon' :
        emoji === lockEmoji ? 'lock' :
        emoji === unlockEmoji ? 'unlock' :
        emoji === remindEmoji ? 'remind' :
        emoji === linkEmoji ? 'link' :
        emoji === kickEmoji ? 'kick' : null;
      if (!action) continue;
      // Interrupteur par action et par groupe (APK ou commande .reactions).
      if (db.getSetting(`react_${action}_${chatId}`, true) === false) continue;

      // Cible : le message cite en priorite si le message reagit est une reponse.
      const reactedEntry = msgCache.get(chatId, targetKeyIn.id);
      let targetKey = null;
      const quotedId = reactedEntry && reactedEntry.quotedId;
      if (quotedId) {
        const quotedEntry = msgCache.get(chatId, quotedId);
        if (quotedEntry && quotedEntry.key) targetKey = quotedEntry.key;
      }
      if (!targetKey && reactedEntry && reactedEntry.key) targetKey = reactedEntry.key;
      if (!targetKey) {
        targetKey = {
          remoteJid: chatId,
          id: targetKeyIn.id,
          fromMe: !!targetKeyIn.fromMe,
          participant: targetKeyIn.participant || reactionKey.participant || undefined,
        };
      }
      // Fusion des alias LID/PN de la clé de réaction (souvent plus complète
      // que l'entrée de cache) : la suppression exige le participant exact
      // du message d'origine, sinon WhatsApp peut l'ignorer silencieusement.
      try {
        if (!targetKey.participantAlt && targetKeyIn.participantAlt) targetKey.participantAlt = targetKeyIn.participantAlt;
        if (!targetKey.participantPn && targetKeyIn.participantPn) targetKey.participantPn = targetKeyIn.participantPn;
        if (!targetKey.remoteJidAlt && targetKeyIn.remoteJidAlt) targetKey.remoteJidAlt = targetKeyIn.remoteJidAlt;
        if (!targetKey.participant && targetKeyIn.participant) targetKey.participant = targetKeyIn.participant;
      } catch (e) {}

      try {
        if (action === 'trash') await handleTrash(sock, chatId, targetKey);
        else if (action === 'pin') await handlePinToggle(sock, chatId, targetKey);
        else if (action === 'save') await handleSave(sock, chatId, targetKey, reactedEntry);
        else if (action === 'warn') await handleWarn(sock, chatId, targetKey);
        else if (action === 'pardon') await handlePardon(sock, chatId, targetKey);
        else if (action === 'lock') await handleLock(sock, chatId, targetKey, true);
        else if (action === 'unlock') await handleLock(sock, chatId, targetKey, false);
        else if (action === 'remind') await handleRemind(sock, chatId, targetKey, reactedEntry);
        else if (action === 'link') await handleLink(sock, chatId, targetKey);
        else await handleKick(sock, chatId, targetKey);
      } catch (e) {
        await reactSafe(sock, chatId, targetKey, '❌');
        console.log('[REACT] action ' + action + ' échouée:', chatId, targetKey.id, String((e && e.message) || e).slice(0, 160));
      }
    } catch (e) {
      console.error('[REACT] erreur de traitement de reaction :', (e && e.message) || e);
    }
  }
}

function attachReactionHandler(sock, sessionName) {
  if (!sock || sock.__djReactionAttached) return;
  sock.__djReactionAttached = true;
  sock.ev.on('messages.reaction', (updates) => {
    handleReactionUpdates(sock, updates, sessionName).catch((e) =>
      console.error('[REACT] erreur:', (e && e.message) || e));
  });
  // Rappels différés : passage immédiat (rattrapage après redémarrage) puis toutes les 60 s.
  runDueReminders(sock).catch(() => {});
  sock.__djRemindTimer = setInterval(() => {
    runDueReminders(sock).catch(() => {});
  }, 60000);
  if (sock.__djRemindTimer.unref) sock.__djRemindTimer.unref();
}

module.exports = { handleReactionUpdates, attachReactionHandler, runDueReminders, _pendingKicks: pendingKicks };
