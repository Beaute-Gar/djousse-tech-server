const i18n = require('./i18n');
'use strict';

/**
 * auto-status-poster.js — publication automatique de statuts WhatsApp.
 * DJOUSSE TECH MD — publication automatique de statuts (citations, images).
 */

const { fetch } = global;

const pick = (arr) => (arr && arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);

const QUOTE_SOURCES = [
  async () => {
    const res = await fetch('https://zenquotes.io/api/random');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const q = data && data[0];
    if (!q || !q.q) throw new Error(i18n.t('commands.cmd_004'));
    return { text: `💪 ${q.q}\n\n— ${q.a}`, category: 'motivation' };
  },
  async () => {
    const res = await fetch('https://api.quotable.io/random?tags=love');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !data.content) throw new Error(i18n.t('commands.cmd_004'));
    return { text: `❤️ ${data.content}\n\n— ${data.author}`, category: 'amour' };
  },
  async () => {
    const res = await fetch('https://api.quotable.io/random?tags=inspirational');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !data.content) throw new Error(i18n.t('commands.cmd_004'));
    return { text: `✨ ${data.content}\n\n— ${data.author}`, category: 'inspiration' };
  },
  async () => {
    const res = await fetch('https://api.quotable.io/random?tags=sadness');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !data.content) throw new Error(i18n.t('commands.cmd_004'));
    return { text: `💔 ${data.content}\n\n— ${data.author}`, category: 'triste' };
  },
  async () => {
    const res = await fetch('https://api.quotable.io/random?tags=happiness');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || !data.content) throw new Error(i18n.t('commands.cmd_004'));
    return { text: `😊 ${data.content}\n\n— ${data.author}`, category: 'bonheur' };
  },
];

const IMAGE_SOURCES = [
  'https://picsum.photos/800/800',
  'https://picsum.photos/800/600',
  'https://picsum.photos/600/800',
];

function enabled() {
  return String(process.env.AUTO_STATUS || 'off').toLowerCase() === 'on';
}

async function getRecipients(sock) {
  const recipients = new Set();
  const botJid = sock.user?.id?.split(':')[0] + '@s.whatsapp.net';
  if (botJid) recipients.add(botJid);

  try {
    const groups = await sock.groupFetchAllParticipating();
    for (const g of Object.values(groups || {})) {
      for (const p of (g.participants || [])) {
        if (p.id) recipients.add(p.id);
      }
    }
  } catch (e) { /* ignore */ }

  return [...recipients];
}

async function fetchQuote() {
  const src = pick(QUOTE_SOURCES);
  try {
    return await src();
  } catch (e) {
    const fallbacks = [
      { text: i18n.t('commands.cmd_050'), category: 'motivation' },
      { text: i18n.t('commands.cmd_042'), category: 'amour' },
      { text: i18n.t('commands.cmd_040'), category: 'inspiration' },
      { text: i18n.t('commands.cmd_049'), category: 'triste' },
      { text: i18n.t('commands.cmd_056'), category: 'bonheur' },
    ];
    return pick(fallbacks);
  }
}

async function fetchImage() {
  const url = pick(IMAGE_SOURCES);
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = await res.arrayBuffer();
    return Buffer.from(buf);
  } catch (e) {
    return null;
  }
}

async function postStatus(sock) {
  if (!enabled()) return;
  if (!sock || !sock.user) return;

  const quote = await fetchQuote();
  const useImage = Math.random() < 0.5;
  const recipients = await getRecipients(sock);
  const statusJidList = recipients.length > 0 ? recipients : undefined;

  try {
    if (useImage) {
      const img = await fetchImage();
      if (img) {
        await sock.sendMessage('status@broadcast', {
          image: img,
          caption: quote.text
        }, { statusJidList });
        console.log('[auto-status] statut image publie (' + quote.category + ') pour ' + recipients.length + ' destinataires');
        return;
      }
    }
    await sock.sendMessage('status@broadcast', {
      text: quote.text
    }, { statusJidList });
    console.log('[auto-status] statut texte publie (' + quote.category + ') pour ' + recipients.length + ' destinataires');
  } catch (e) {
    console.error('[auto-status] publication impossible:', e.message);
  }
}

const chains = new Map();

function accountKey(sock) {
  const id = sock && sock.user && sock.user.id;
  return id ? String(id).split('@')[0].split(':')[0] : null;
}

function stop(sockOrKey) {
  const key = typeof sockOrKey === 'string' ? sockOrKey : accountKey(sockOrKey);
  const chain = key && chains.get(key);
  if (!chain) return;
  chain.stopped = true;
  clearTimeout(chain.first);
  clearTimeout(chain.next);
  chains.delete(key);
}

function start(sock) {
  if (!enabled()) return;
  if (!sock) return;
  const key = accountKey(sock);
  if (!key) return;
  stop(key);

  const chain = { first: null, next: null, stopped: false };
  chains.set(key, chain);

  chain.first = setTimeout(() => {
    if (!chain.stopped) postStatus(sock).catch(() => {});
  }, 30000);

  const scheduleNext = () => {
    if (chain.stopped) return;
    const delay = (2 + Math.random() * 2) * 3600000;
    chain.next = setTimeout(() => {
      if (chain.stopped) return;
      postStatus(sock).catch(() => {});
      scheduleNext();
    }, delay);
  };
  scheduleNext();
}

module.exports = { postStatus, start, stop, enabled };
