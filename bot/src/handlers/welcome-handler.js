'use strict';
const config = require('../config/config');
const db = require('../lib/database');
const i18n = require('../lib/i18n');
const { phoneOf, pretty } = require('../lib/phone');

async function handleGroupJoin(sock, update) {
  const { id, participants, action } = update;
  const settings = db.getSetting(`protection_${id}`, {});
  if (settings.welcome !== true) return; // Bienvenue/au revoir désactivés par défaut (opt-in explicite par groupe)

  let groupMetadata;
  try { groupMetadata = await sock.groupMetadata(id); } catch (e) { return; }

  for (const participant of (participants || [])) {
    const jid = typeof participant === 'string' ? participant : participant.id;
    if (!jid) continue;
    const phone = phoneOf(sock, groupMetadata, jid, participant && participant.phoneNumber, participant && participant.pn, participant && participant.lid);
    const label = pretty(phone || jid);
    const phoneDigits = (phone || String(jid).split('@')[0].split(':')[0]);
    const memberCount = (groupMetadata.participants || []).length;
    const subject = String(groupMetadata.subject || 'le groupe').replace(/\s+/g, ' ').trim();
    const prefix = (config && config.prefix) || '.';

    try {
      if (action === 'add') {
        const text = [
          `╭┄┄『 ${i18n.t('moderation.welcome_title')} 』┄❍`,
          '│',
          `│✦ ${i18n.t('moderation.welcome_member')} : @${phoneDigits}`,
          `│✦ ${i18n.t('moderation.welcome_group')} : ${subject}`,
          `│✦ ${i18n.t('moderation.welcome_members')} : ${memberCount}`,
          `│✦ ${i18n.t('moderation.welcome_help', { prefix })}`,
          '│',
          '╰┄┄┄┄┄┄┄┄┄┄┄┄⪼'
        ].join('\n');
        await sock.sendMessage(id, { text, mentions: [jid] });
      } else if (action === 'remove') {
        const text = [
          `╭┄┄『 ${i18n.t('moderation.goodbye_title')} 』┄❍`,
          '│',
          `│✦ ${i18n.t('moderation.welcome_member')} : @${phoneDigits}`,
          `│✦ ${i18n.t('moderation.welcome_group')} : ${subject}`,
          `│✦ ${i18n.t('moderation.welcome_members')} : ${Math.max(0, memberCount)}`,
          `│✦ ${i18n.t('moderation.goodbye_status')}`,
          '│',
          '╰┄┄┄┄┄┄┄┄┄┄┄┄⪼'
        ].join('\n');
        await sock.sendMessage(id, { text, mentions: [jid] });
      }
    } catch (error) {
      console.error(`[WELCOME ERROR] ${jid}:`, error.message);
    }
  }
}

module.exports = { handleGroupJoin };
