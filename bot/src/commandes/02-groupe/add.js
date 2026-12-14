'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin } = require('../../lib/helpers');
const { phoneOf, pretty } = require('../../lib/phone');

// Normalise "22576666777", "+225 76 66 67 77" ou un JID en JID WhatsApp.
function toJid(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return null;
  if (raw.includes('@')) return raw;
  return `${digits}@s.whatsapp.net`;
}

module.exports = {
  name: 'add',
  category: 'groupe',
  description: 'Ajoute un ou plusieurs membres au groupe (.add 22576666777)',
  adminOnly: true,
  botAdmin: true,
  async execute(sock, m, from, args) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!meta) return sock.sendMessage(from, { text: style.tError('errors.group_unavailable') });
    if (!isAdmin(meta, m.key.participant || from)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_kick') });

    // Cible : arguments numeriques, ou membres cites dans le message.
    const targets = [...new Set(args.map(toJid).filter(Boolean))];
    const ctx = m.message?.extendedTextMessage?.contextInfo;
    if (ctx && ctx.participant) targets.push(ctx.participant);

    if (!targets.length) {
      return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_328'), style.tInfo('commands.cmd_250')]) });
    }

    try {
      const result = await sock.groupParticipantsUpdate(from, targets, 'add');
      const lines = [];
      for (const r of result) {
        const jid = r.jid || '';
        const label = pretty(phoneOf(sock, meta, jid) || jid);
        const code = String(r.status || '');
        if (code === '200') lines.push(i18n.t('commands.cmd_039', { p1: label }));
        else if (code === '403') {
          lines.push(i18n.t('commands.cmd_057', { p1: label }));
          try {
            const code = await sock.groupInviteCode(from);
            await sock.sendMessage(jid, { text: i18n.t('commands.cmd_367', { p1: code }) });
          } catch (e) { /* le bot ne peut pas écrire à ce numéro */ }
        }
        else if (code === '408') lines.push(i18n.t('commands.cmd_037', { p1: label }));
        else if (code === '409') lines.push(i18n.t('commands.cmd_194', { p1: label }));
        else lines.push(`❓ ${label} : statut ${code || 'inconnu'}.`);
      }
      await sock.sendMessage(from, { text: lines.join('\n') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
