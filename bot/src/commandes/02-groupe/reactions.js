'use strict';
const style = require('../../config/style');
const db = require('../../lib/database');
const { isGroup, getGroupMeta, isAdmin } = require('../../lib/helpers');

const ACTIONS = [
  { action: 'trash', label: 'Supprimer', emojiKey: 'delete_emoji', def: '🗑️' },
  { action: 'pin', label: 'Épingler', emojiKey: 'pin_emoji', def: '📌' },
  { action: 'save', label: 'Enregistrer', emojiKey: 'save_emoji', def: '⭐' },
  { action: 'warn', label: 'Avertir', emojiKey: 'warn_emoji', def: '⚠️' },
  { action: 'pardon', label: 'Pardonner', emojiKey: 'pardon_emoji', def: '❤️' },
  { action: 'lock', label: 'Verrouiller', emojiKey: 'lock_emoji', def: '🔒' },
  { action: 'unlock', label: 'Déverrouiller', emojiKey: 'unlock_emoji', def: '🔓' },
  { action: 'remind', label: 'Rappeler', emojiKey: 'remind_emoji', def: '⏰' },
  { action: 'link', label: 'Lien du groupe', emojiKey: 'link_emoji', def: '🔗' },
  { action: 'kick', label: 'Exclure (double appui)', emojiKey: 'kick_emoji', def: '🚫' },
];
const FR = {
  supprimer: 'trash', supprime: 'trash', trash: 'trash',
  epingler: 'pin', pin: 'pin',
  enregistrer: 'save', save: 'save', star: 'save',
  avertir: 'warn', warn: 'warn',
  pardonner: 'pardon', pardon: 'pardon',
  verrouiller: 'lock', lock: 'lock',
  deverrouiller: 'unlock', unlock: 'unlock',
  rappeller: 'remind', rappeler: 'remind', remind: 'remind',
  lien: 'link', link: 'link',
  exclure: 'kick', kick: 'kick', expulser: 'kick',
};
const normWord = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const findAction = (word) => ACTIONS.find((a) => a.action === FR[normWord(word)]);

module.exports = {
  name: 'reactions',
  aliases: ['react', 'reaction'],
  category: 'groupe',
  description: 'Gère les réactions d\'action du groupe (activer/couper, emoji, délai de rappel)',
  async execute(sock, m, from, args) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    const isOwner = !!(m.key && m.key.fromMe);
    if (!isOwner && !isAdmin(meta, m.key.participant)) {
      return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    }
    const words = (args || []).slice();
    const stateOf = (a) => db.getSetting(`react_${a.action}_${from}`, true) !== false;
    const emojiOf = (a) => db.getSetting(`${a.emojiKey}_${from}`, a.def) || a.def;

    const sub = normWord(words[0] || '');
    if (!sub) {
      const lines = ['Réactions de ce groupe :'];
      for (const a of ACTIONS) lines.push(`${emojiOf(a)} ${a.label} : ${stateOf(a) ? 'ON' : 'OFF'}`);
      lines.push('', 'Usage : .reactions on|off · .reactions <action> on|off · .reactions emoji <action> <emoji> · .reactions delai <minutes>');
      return sock.sendMessage(from, { text: style.renderInfo(lines) });
    }
    if (sub === 'on' || sub === 'off') {
      const val = sub === 'on';
      for (const a of ACTIONS) db.setSetting(`react_${a.action}_${from}`, val);
      return sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_267', { p1: (val ? style.tInfo('commands.on_fp') : style.tInfo('commands.off_fp')) })]) });
    }
    if (sub === 'emoji') {
      const target = findAction(words[1]);
      const emoji = (words.slice(2).join('') || '').trim();
      if (!target || !emoji) {
        return sock.sendMessage(from, { text: style.renderError(['Usage : .reactions emoji <action> <emoji> — ex. .reactions emoji trash 🧹']) });
      }
      db.setSetting(`${target.emojiKey}_${from}`, emoji);
      return sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_120', { p1: target.label, p2: emoji })]) });
    }
    if (sub === 'delai' || sub === 'délai') {
      const minutes = Number(words[1]);
      if (!Number.isFinite(minutes) || minutes <= 0) {
        return sock.sendMessage(from, { text: style.renderError(['Usage : .reactions delai <minutes> — ex. .reactions delai 30']) });
      }
      db.setSetting(`remind_delay_${from}`, Math.round(minutes * 60000));
      return sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_115', { p1: minutes })]) });
    }
    const target = findAction(sub);
    const mode = normWord(words[1] || '');
    if (target && (mode === 'on' || mode === 'off')) {
      db.setSetting(`react_${target.action}_${from}`, mode === 'on');
      return sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_060', { p1: emojiOf(target), p2: target.label, p3: mode.toUpperCase() })]) });
    }
    return sock.sendMessage(from, { text: style.renderError(['Usage : .reactions · .reactions on|off · .reactions <action> on|off · .reactions emoji <action> <emoji> · .reactions delai <minutes>']) });
  },
};
