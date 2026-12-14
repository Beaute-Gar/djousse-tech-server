'use strict';
let style = {};
try { style = require('../../config/style'); } catch (e) { style = {}; }
const store = require('../../lib/numstore');
const i18n = require('../../lib/i18n');

// Extrait les numeros d'une vCard (contact WhatsApp partage)
function phonesFromVcard(vcard) {
  const out = [];
  if (typeof vcard !== 'string') return out;
  const matches = vcard.match(/TEL[^:]*:([^\r\n]+)/gi) || [];
  for (const m of matches) {
    const num = m.split(':').slice(1).join(':').replace(/[^\d+]/g, '');
    const cleaned = store.clean(num);
    if (cleaned) out.push(cleaned);
  }
  // fallback : tout bloc de 8-15 chiffres
  const all = vcard.match(/\d{8,15}/g) || [];
  for (const d of all) {
    const c = store.clean(d);
    if (c) out.push(c);
  }
  return out;
}

// Extrait les numeros d'un message (contact, contactsArray, ou texte)
function collectFromMessage(msg) {
  const out = [];
  if (!msg) return out;
  const m = msg.message || msg;
  if (!m) return out;

  // contactMessage
  if (m.contactMessage && m.contactMessage.vcard) {
    out.push(...phonesFromVcard(m.contactMessage.vcard));
  }
  // contactsArrayMessage
  if (m.contactsArrayMessage && Array.isArray(m.contactsArrayMessage.contacts)) {
    for (const c of m.contactsArrayMessage.contacts) {
      if (c.vcard) out.push(...phonesFromVcard(c.vcard));
    }
  }
  // quoted message
  const quoted = m.extendedTextMessage && m.extendedTextMessage.contextInfo && m.extendedTextMessage.contextInfo.quotedMessage;
  if (quoted) out.push(...collectFromMessage({ message: quoted }));

  // texte : numeros de 8 a 15 chiffres
  const text = m.conversation || (m.extendedTextMessage && m.extendedTextMessage.text) || '';
  const nums = String(text).match(/\d{8,15}/g) || [];
  for (const d of nums) {
    const c = store.clean(d);
    if (c) out.push(c);
  }

  return out;
}

module.exports = {
  name: 'num',
  aliases: ['numeros', 'contacts'],
  category: 'groupe',
  description: 'Collecte les numeros (groupe ou discussion) et les memorise. Options : count, clear',
  async execute(sock, m, from, args) {
    const say = (kind, lines) =>
      sock.sendMessage(from, { text: store.reply(style, kind, lines) }, { quoted: m }).catch(() => {});

    try {
      if (!store.isOwner(sock, m)) {
        return say('Error', [style.tError ? style.tError('errors.owner_only') : '❌ Cette commande est réservée au propriétaire du bot.']);
      }

      const arg = (store.getArgs(m, args)[0] || '').toLowerCase();

      if (arg === 'count') {
        return say('Info', [i18n.t('automations.numbers_count', { count: store.load().length })]);
      }
      if (arg === 'clear' || arg === 'reset') {
        store.clear();
        return say('Success', [i18n.t('automations.numbers_cleared')]);
      }

      const found = new Map(); // numero -> nom
      let unresolved = 0;
      const me = store.botNumber(sock);

      if (store.isGroupJid(from)) {
        // Collecte depuis les participants du groupe
        const meta = await sock.groupMetadata(from);
        for (const p of meta.participants || []) {
          const n = store.numberOf(p);
          if (!n) { unresolved++; continue; }
          if (n === me) continue;
          found.set(n, p.notify || p.name || 'Inconnu');
        }
        // + contacts partages / texte dans le message
        for (const n of collectFromMessage(m)) {
          if (n !== me && !found.has(n)) found.set(n, 'Contact partage');
        }

        if (found.size === 0) {
          return say('Error', [style.tError ? style.tError('errors.no_numbers') : '❌ Aucun numéro exploitable n’a été trouvé ici.']);
        }

        const numbers = [...found.keys()];
        const { all, added } = store.merge(numbers);

        const content =
          i18n.t('automations.numbers_file_title', { group: meta.subject || 'groupe' }) + '\n' +
          i18n.t('automations.numbers_extracted', { count: numbers.length }) + '\n' +
          i18n.t('automations.numbers_new', { count: added }) + '\n' +
          i18n.t('automations.numbers_total', { count: all.length }) + '\n' +
          (unresolved ? i18n.t('automations.numbers_ignored', { count: unresolved }) + '\n' : '') +
          '\n' +
          numbers.map((n) => '+' + n + ' - ' + found.get(n)).join('\n');

        const safeName = String(meta.subject || 'groupe').replace(/[^\w\-]+/g, '_').slice(0, 40) || 'groupe';
        const ownerJid = me + '@s.whatsapp.net';

        try {
          await sock.sendMessage(ownerJid, {
            document: Buffer.from(content, 'utf8'),
            fileName: 'contacts_' + safeName + '.txt',
            mimetype: 'text/plain',
            caption: i18n.t('automations.numbers_caption', { count: numbers.length, added, total: all.length })
          });
        } catch (err) {
          console.error('[NUM] Envoi prive impossible :', err && err.message);
          return say('Error', [style.tError ? style.tError('errors.numbers_private_failed') : '❌ Les numéros sont mémorisés, mais l’envoi du fichier en privé a échoué.']);
        }

        return say('Success', [i18n.t('automations.numbers_private_sent', { added })]);
      }

      // Discussion privee : on memorise le contact de la conversation
      const remote = from; // jid de la discussion
      const num = store.clean(String(remote).split('@')[0]);
      // + contacts partages / texte
      const extra = collectFromMessage(m);
      const toMerge = [];
      if (num && num !== me) { toMerge.push(num); found.set(num, 'Discussion'); }
      for (const n of extra) {
        if (n !== me && !found.has(n)) { found.set(n, 'Contact partage'); toMerge.push(n); }
      }
      if (toMerge.length === 0) {
        return say('Error', [style.tError ? style.tError('errors.no_numbers') : '❌ Aucun numéro exploitable n’a été trouvé ici.']);
      }
      const { all, added } = store.merge(toMerge);
      return say('Success', [
        i18n.t('automations.numbers_dm_saved', { count: toMerge.length, added, total: all.length })
      ]);
    } catch (err) {
      console.error('[NUM ERROR]', err);
      return say('Error', [style.tErrorFrom ? style.tErrorFrom(err) : '❌ Impossible d’effectuer cette action pour le moment. Réessayez.']);
    }
  }
};