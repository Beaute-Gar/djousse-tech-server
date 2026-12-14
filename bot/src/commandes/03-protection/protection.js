'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const db = require('../../lib/database');
const bw = require('../../lib/badwords');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin } = require('../../lib/helpers');
const { sendNativeButtons } = require('../../lib/interactive');

// Les 16 filtres du moteur de protection, dans l'ordre d'affichage.
const FILTERS = [
  ['antilink', 'Antilink'],
  ['antispam', 'Antispam'],
  ['antiflood', 'Antiflood'],
  ['antibadword', 'Antibadword'],
  ['antimedia', 'Antimedia'],
  ['antisticker', 'Antisticker'],
  ['antitag', 'Antitag'],
  ['antivirtex', 'Antivirtex'],
  ['antivoice', 'Antivocal'],
  ['antipoll', 'Antisondage'],
  ['anticontact', 'Anticontact'],
  ['antiforward', 'Antitransfert'],
  ['antistatus', 'Antistatut'],
  ['antibot', 'Antibot'],
  ['antidocument', 'Antidocument'],
  ['antilive', 'Antilive']
];

const ON_WORDS = ['on', 'all', 'tout', 'toutes', 'activer', 'active'];
const OFF_WORDS = ['off', 'stop', 'desactiver', 'desactive', 'couper'];
const STATUS_WORDS = ['status', 'etat', 'voir', 'liste'];
const MENU_WORDS = ['menu', 'boutons'];

const status = (val) => (val ? '✅ ON' : '❌ OFF');
const yesNo = (val) => (val ? 'OUI' : 'NON');

const filterKeys = () => FILTERS.map(([key]) => key);
const findFilter = (arg) => FILTERS.find(([key]) => key === arg) || null;

/* ─────────── Logique partagee commande texte / boutons ─────────── */

// Applique un toggle (global ou par filtre). Retourne la note a afficher.
function applyProtectionAction(chatId, action, enable) {
  const settings = db.getSetting(`protection_${chatId}`, {});

  if (action === 'all') {
    for (const [key] of FILTERS) settings[key] = enable;
    if (!Number.isInteger(settings.taglimit) || settings.taglimit < 1) settings.taglimit = 5;
    settings.antidelete = enable;
    db.setSetting(`protection_${chatId}`, settings);
    db.setSetting(`antidelete_${chatId}`, enable);
    if (!db.getSetting(`warnlimit_${chatId}`)) db.setSetting(`warnlimit_${chatId}`, 3);
    return enable ? 'Toutes les protections ACTIVEES' : 'Toutes les protections DESACTIVEES';
  }

  // Toggle d'un seul filtre
  const setting = db.getSetting(`protection_${chatId}`, {});
  setting[action] = enable;
  db.setSetting(`protection_${chatId}`, setting);
  if (action === 'antidelete') db.setSetting(`antidelete_${chatId}`, enable);
  const label = (FILTERS.find(([k]) => k === action) || [null, action])[1];
  return `${label} ${enable ? 'ACTIVE' : 'DESACTIVE'}`;
}

/* ─────────── Panneau ─────────── */

function panelLines(chatId, meta, sock) {
  const settings = db.getSetting(`protection_${chatId}`, {});
  const warnLimit = db.getSetting(`warnlimit_${chatId}`, 3);
  const badWords = db.getSetting(`badwords_${chatId}`, []);
  const blacklist = db.getSetting(`blacklist_${chatId}`, []);
  const antidelete = db.getSetting(`antidelete_${chatId}`, settings.antidelete === true);
  const botAdmin = isBotAdmin(meta, sock);

  const active = FILTERS.filter(([key]) => settings[key]).length;

  const generalStatus = active === 0
    ? 'Toutes protections DÉSACTIVÉES'
    : active === FILTERS.length
      ? 'Toutes protections ACTIVES'
      : 'Protections PARTIELLES';

  // ── Cadre compact : une ligne par protection, colonnes alignées ──
  const all = [...FILTERS, ['antidelete', 'Antidelete']];
  const maxLabel = Math.max(...all.map(([, label]) => label.length));
  const rule = '❍━━━━━━━━━━━━━━━━━━━━━';

  const out = [
    '╭━━━━〔  DJOUSSE TECH 〕━━━━┈⊷',
    `┃ ${style.toUnicode('PROTECTIONS DU GROUPE')}`,
    `┃ ${rule}`,
    `┃ ⪼ Statut : ${generalStatus}`,
    `┃ ⪼ Filtres : ${active}/${FILTERS.length} actifs`,
    `┃ ⪼ Bot admin : ${yesNo(botAdmin)}`,
    `┃ ${rule}`
  ];

  for (const [key, label] of all) {
    const st = key === 'antidelete' ? antidelete : settings[key];
    const dots = '·'.repeat(Math.max(3, maxLabel - label.length + 1));
    out.push(`┃ ⪼ ${label} ${dots} ${status(st)}`);
  }

  out.push(
    `┃ ${rule}`,
    '┃ ⪼ Sanction : suppression → avert. → expulsion',
    `┃ ⪼ Limite avert. : ${warnLimit}`,
    `┃ ⪼ Mots perso : ${badWords.length}`,
    `┃ ⪼ Blacklist : ${blacklist.length}`,
    '╰━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷',
    '',
    '> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ DJOUSSE TECH ᴍᴅ*'
  );

  if (settings.antimedia) {
    out.push('', 'ℹ️ Antimedia coupe photos, videos, audio et documents.');
  }

  if (settings.antibadword) {
    out.push('', `ℹ️ Liste intégrée : ${bw.all().length} mots (7 catégories).`);
  }

  if (!botAdmin) {
    out.push('', '⚠️ Promos le bot admin pour supprimer et expulser.');
  }

  return out.join('\n');
}

async function sendPanel(sock, chatId) {
  const meta = await getGroupMeta(sock, chatId);
  await sock.sendMessage(chatId, { text: panelLines(chatId, meta, sock) });
}

/* ─────────── Menu interactif (boutons natifs) ─────────── */

// Boutons du menu : liste de selection par filtre + actions globales.
function protectionButtons() {
  const rows = (keys) => keys.map(([key, label]) => ({
    title: label,
    rowId: `protection:${key}:toggle`,
    description: 'Activer / désactiver'
  }));

  return [
    { label: '🛡️ Choisir un filtre à basculer', sections: [{
      title: 'Protections du groupe',
      rows: [...rows(FILTERS.slice(0, 9)), ...rows(FILTERS.slice(9)), { title: 'Antidelete', rowId: 'protection:antidelete:toggle', description: 'Activer / désactiver' }]
    }] },
    { label: '✅ Tout activer', id: 'protection:all:on' },
    { label: '❌ Tout désactiver', id: 'protection:all:off' }
  ];
}

async function sendProtectionMenu(sock, chatId) {
  await sendNativeButtons(sock, chatId, {
    text: i18n.t('commands.cmd_058'),
    footer: 'DJOUSSE TECH — admin uniquement',
    buttons: protectionButtons()
  });
}

/* ─────────── Commande texte ─────────── */

module.exports = {
  name: 'protection',
  aliases: ['secu', 'securite'],
  category: 'protection',
  description: 'Active les protections du groupe, par filtre ou en bloc',
  applyProtectionAction,
  protectionButtons,
  sendProtectionMenu,
  sendPanel,
  filterKeys,
  async execute(sock, m, from, args) {
    if (!isGroup(from)) {
      return sock.sendMessage(from, { text: style.renderError(['Reserve aux groupes.']) });
    }

    const meta = await getGroupMeta(sock, from);
    if (!meta) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_212')]) });
    }
    if (!m.key.fromMe && !isAdmin(meta, m.key.participant || from)) {
      return sock.sendMessage(from, { text: style.renderError(['Admin uniquement.']) });
    }

    const arg = (args[0] || '').toLowerCase();
    const arg2 = (args[1] || '').toLowerCase();

    // .protection menu : boutons natifs
    if (MENU_WORDS.includes(arg)) {
      return sendProtectionMenu(sock, from);
    }

    // .protection status : panneau seul
    if (STATUS_WORDS.includes(arg) || !arg) {
      return sock.sendMessage(from, { text: panelLines(from, meta, sock) });
    }

    // .protection on | off : tout activer / desactiver
    if (ON_WORDS.includes(arg) || OFF_WORDS.includes(arg)) {
      const enable = !OFF_WORDS.includes(arg);
      applyProtectionAction(from, 'all', enable);
      return sock.sendMessage(from, { text: panelLines(from, meta, sock) });
    }

    // .protection <filtre> [on|off] : toggle d'un filtre (toggle si absent)
    const filter = findFilter(arg) || (arg === 'antidelete' ? ['antidelete', 'Antidelete'] : null);
    if (!filter) {
      return sock.sendMessage(from, {
        text: style.renderInfo([
          'Usage : .protection on | off | status | menu',
          '.protection <filtre> [on|off] — ex : .protection antilink off',
          `Filtres : ${filterKeys().join(', ')}`
        ])
      });
    }

    let enable;
    if (ON_WORDS.includes(arg2) || OFF_WORDS.includes(arg2)) {
      enable = !OFF_WORDS.includes(arg2);
    } else {
      const settings = db.getSetting(`protection_${from}`, {});
      enable = filter[0] === 'antidelete'
        ? !db.getSetting(`antidelete_${from}`, settings.antidelete === true)
        : !settings[filter[0]];
    }

    applyProtectionAction(from, filter[0], enable);
    return sock.sendMessage(from, { text: panelLines(from, meta, sock) });
  }
};
