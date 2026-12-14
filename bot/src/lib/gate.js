'use strict';

// Décision centrale des permissions (gate)
// Détermine si une commande peut s'exécuter en fonction du mode, des permissions, etc.

function gate({ mode, isOwner, isGroup, isAdmin, isBotAdmin, cmd }) {
  // Par défaut : accepter
  let action = 'execute';
  let reason = '';

  // 1. Vérification ownerOnly
  if (cmd.ownerOnly && !isOwner) {
    action = 'deny';
    reason = 'ownerOnly';
  }

  // 2. Vérification adminOnly : contexte de groupe REEL + admin effectif.
  // Un administrateur de groupe n'est pas pour autant propriétaire du bot.
  if (cmd.adminOnly && !isGroup) {
    action = 'deny';
    reason = 'adminOnly';
  } else if (cmd.adminOnly && !isAdmin) {
    action = 'deny';
    reason = 'adminOnly';
  }

  // 3. Vérification botAdmin (le bot doit être admin du groupe)
  if (cmd.botAdmin && !isGroup) {
    action = 'deny';
    reason = 'botAdmin';
  } else if (cmd.botAdmin && !isBotAdmin) {
    action = 'deny';
    reason = 'botAdmin';
  }

  // 4. Vérification groupOnly (uniquement en groupe)
  if (cmd.groupOnly && !isGroup) {
    action = 'deny';
    reason = 'groupOnly';
  }

  // 5. Vérification privateOnly (uniquement en privé)
  if (cmd.privateOnly && isGroup) {
    action = 'deny';
    reason = 'privateOnly';
  }

  // 6. Mode .self : si la session est en .self et ce n'est pas le propriétaire,
  // on ignore (sauf si c'est ownerOnly qui a déjà été vérifié ci-dessus)
  if (mode === 'self' && !isOwner && action !== 'deny') {
    action = 'ignore';
    reason = 'selfMode';
  }

  return { action, reason };
}

const i18n = require('./i18n');

const DENIED_KEYS = {
  ownerOnly: 'errors.owner_only',
  adminOnly: 'errors.admin_only',
  botAdmin: 'errors.bot_not_admin',
  groupOnly: 'errors.group_only',
  privateOnly: 'errors.private_only',
  selfMode: 'errors.self_mode',
  unknown: 'errors.access_denied'
};

function deniedText(reason, number) {
  return i18n.t(DENIED_KEYS[reason] || DENIED_KEYS.unknown);
}

module.exports = { gate, deniedText };