'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const { isGroup, getGroupMeta, isAdmin, isBotAdmin } = require('../../lib/helpers');
const { phoneOf, pretty } = require('../../lib/phone');

/**
 * joinrequests.js — validation des demandes d'adhesion au groupe.
 * .join                 → liste des demandes en attente
 * .join accept|refuse   → accepte / refuse TOUTES les demandes
 * .join accept|refuse @membre|numéro → traite une seule demande
 */
module.exports = {
  name: 'join',
  category: 'groupe',
  description: 'Gère les demandes d’adhésion au groupe (.join list|accept|refuse)',
  adminOnly: true,
  botAdmin: true,
  aliases: ['joinrequests', 'demandes'],
  async execute(sock, m, from, args) {
    if (!isGroup(from)) return sock.sendMessage(from, { text: style.tError('errors.group_only') });
    const meta = await getGroupMeta(sock, from);
    if (!meta) return sock.sendMessage(from, { text: style.tError('errors.group_unavailable') });
    if (!isAdmin(meta, m.key.participant || from)) return sock.sendMessage(from, { text: style.tError('errors.admin_only') });
    if (!isBotAdmin(meta, sock)) return sock.sendMessage(from, { text: style.tError('errors.bot_not_admin_kick') });

    const action = (args[0] || 'list').toLowerCase();
    const digitsOf = (v) => String(v || '').split('@')[0].replace(/\D/g, '');

    let pending;
    try {
      pending = await sock.groupRequestParticipantsList(from);
    } catch (e) {
      return sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }

    const jids = (pending || []).map((p) => p.jid || p.id || p.phoneNumber).filter(Boolean);
    if (!jids.length) {
      return sock.sendMessage(from, { text: i18n.t('commands.cmd_195') });
    }

    if (action === 'list' || action === 'liste') {
      const lines = jids.map((j) => `• ${pretty(phoneOf(sock, meta, j) || j)}`);
      return sock.sendMessage(from, { text: `📋 Demandes en attente (${jids.length}) :\n${lines.join('\n')}` });
    }

    const accept = action === 'accept' || action === 'accepter' || action === 'ok' || action === 'approuve';
    const reject = action === 'reject' || action === 'refuse' || action === 'refuser' || action === 'rejete';
    if (!accept && !reject) {
      return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_335')]) });
    }

    // Filtre optionnel : une seule demande (mention ou numero).
    const wanted = digitsOf(args[1] || '') || digitsOf(m.message?.extendedTextMessage?.contextInfo?.participant || '');
    const targets = wanted ? jids.filter((j) => digitsOf(j) === wanted) : jids;

    if (!targets.length) {
      return sock.sendMessage(from, { text: i18n.t('commands.cmd_041') });
    }

    try {
      await sock.groupRequestParticipantsUpdate(from, targets, accept ? 'approve' : 'reject');
      const verb = accept ? 'acceptée(s)' : 'refusée(s)';
      const lines = targets.map((j) => `${accept ? '✅' : '🚫'} ${pretty(phoneOf(sock, meta, j) || j)} : demande ${verb}.`);
      await sock.sendMessage(from, { text: lines.join('\n') });
    } catch (e) {
      await sock.sendMessage(from, { text: style.tErrorFrom(e) });
    }
  }
};
