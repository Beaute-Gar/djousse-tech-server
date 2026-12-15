'use strict';
/*
 * Bootstrap d'un worker de bot (un par emplacement).
 * Le moteur existant est chargé tel quel : son état global devient donc
 * naturellement propre à cet emplacement (paths, base JSON, sockets).
 */
const { parentPort, workerData } = require('worker_threads');
const path = require('path');

const { slotId, engineDir, dataDir, pairingPort } = workerData || {};

process.env.MOBILE = '';
process.env.BOT_DATA_DIR = dataDir;
process.env.PAIRING_HOST = '127.0.0.1';
process.env.PAIRING_PORT = String(pairingPort || 3101);
process.env.NODE_ENV = process.env.NODE_ENV || 'production';

function post(message) {
  try { parentPort.postMessage(message); } catch { /* master arrêté */ }
}

/* Journalisation : le master centralise et filtre par emplacement. */
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  console[level] = (...args) => {
    const line = args
      .map((value) => {
        if (typeof value === 'string') return value;
        try { return JSON.stringify(value); } catch { return String(value); }
      })
      .join(' ');
    post({ type: 'log', level: level === 'log' ? 'info' : level, line });
  };
}

process.on('uncaughtException', (error) => {
  post({ type: 'fatal', message: error && error.message ? error.message : String(error) });
});
process.on('unhandledRejection', (reason) => {
  post({ type: 'fatal', message: reason && reason.message ? reason.message : String(reason) });
});

/*
 * Le moteur est écrit pour un processus dédié : certains chemins d'erreur
 * appellent process.exit(1). Dans un worker_thread, cela tuerait aussi le
 * master et tous les autres utilisateurs. On transforme donc l'appel en
 * erreur remontée au master. De même, les écritures directes sur stdout
 * (invite readline au démarrage) sont neutralisées : les journaux passent
 * uniquement par le canal console ci-dessus.
 */
process.exit = (code) => {
  post({ type: 'fatal', message: `Arrêt moteur demandé (code ${code}).` });
  throw new Error(`Arrêt moteur demandé (code ${code}).`);
};
try {
  process.stdout.write = () => true;
} catch { /* flux non remplaçable */ }

function state() {
  const sockets = globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map();
  const sessions = [];
  for (const [number, sock] of sockets) {
    sessions.push({
      number,
      connected: Boolean(sock && sock.user),
      open: Boolean(sock && sock.ws && sock.ws.readyState === 1),
      name: (sock && sock.user && (sock.user.name || sock.user.verifiedName)) || ''
    });
  }
  sessions.sort((a, b) => a.number.localeCompare(b.number));
  const connected = sessions.some((item) => item.connected);
  const connecting = !connected && sessions.some((item) => item.open || !item.connected);
  let whatsapp = 'disconnected';
  if (connected) whatsapp = 'connected';
  else if (connecting || sessions.length) whatsapp = 'connecting';

  let commandsTotal = null;
  let groupsSummary = { total: 0, authorized: 0, ignored: 0 };
  try {
    const handler = engineModule('src/handlers/command-handler');
    if (handler && handler.commands && typeof handler.commands.size === 'number') {
      commandsTotal = handler.commands.size;
    }
  } catch { /* moteur pas encore chargé */ }
  try {
    const number = sessionNumber({});
    if (number) groupsSummary = engineModule('src/lib/group-allowlist').summary(number);
  } catch { /* allowlist indisponible */ }

  let botMode = 'public';
  try {
    const sm = engineModule('src/lib/session-mode');
    if (sm && sm.getMode) botMode = sm.getMode('default') || botMode;
  } catch {}
  return { whatsapp, sessions, commandsTotal, groups: groupsSummary, botMode };
}

function diskSessions() {
  const fs = require('fs');
  const dir = path.join(dataDir, 'storage', 'sessions');
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^\d{6,15}$/.test(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function waitForSocket(number) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const sockets = globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map();
    const sock = sockets.get(number);
    if (sock && sock.ws && sock.ws.readyState === 1) return sock;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return null;
}

async function pair(number) {
  const deadline = Date.now() + 30000;
  while (typeof globalThis.__DJOUSSE_START_SESSION__ !== 'function' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  const start = globalThis.__DJOUSSE_START_SESSION__;
  if (typeof start !== 'function') throw new Error('Moteur non initialisé.');

  let sock = (globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map()).get(number);
  const registered = Boolean(
    sock && sock.authState && sock.authState.creds && sock.authState.creds.registered
  );
  if (registered) {
    const error = new Error('Cette session est déjà jumelée.');
    error.status = 409;
    throw error;
  }

  if (!sock) sock = await start(number);

  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = (globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map()).get(number) || sock || null;
    const openSock = (current && current.ws && current.ws.readyState === 1)
      ? current
      : await waitForSocket(number);
    const target = openSock || (globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map()).get(number) || null;
    if (!target) {
      lastErr = new Error('Session indisponible (socket non connecté).');
      await new Promise((r) => setTimeout(r, 1200));
      continue;
    }
    // petit délai pour laisser le handshake Baileys se stabiliser
    if (attempt > 0) await new Promise((r) => setTimeout(r, 800));
    try {
      const code = await target.requestPairingCode(number);
      return { code: String(code), number };
    } catch (e) {
      lastErr = e;
      const msg = String((e && e.message) || e || '');
      const transient = /connection closed|not connected|timed out|socket|restart required|stream errored|connection failure|connection terminated/i.test(msg);
      if (!transient || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  const err = lastErr || new Error('Échec de la demande de code d’appairage.');
  err.status = err.status || 503;
  throw err;
}

async function disconnect(number) {
  const stop = globalThis.__DJOUSSE_STOP_SESSION__;
  if (typeof stop !== 'function') throw new Error('Moteur non initialisé.');
  if (number) {
    const ok = stop(number);
    return { stopped: Boolean(ok), number };
  }
  const pause = globalThis.__DJOUSSE_PAUSE_ALL__;
  if (typeof pause === 'function') return { stopped: pause() };
  return { stopped: 0 };
}

function engineModule(relativePath) {
  return require(path.join(engineDir, relativePath));
}

function sessionNumber(payload) {
  const wanted = payload && payload.number ? String(payload.number).replace(/\D/g, '') : '';
  const sockets = globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map();
  if (wanted && sockets.has(wanted)) return wanted;
  for (const [number, sock] of sockets) {
    if (sock && sock.user) return number;
  }
  if (wanted) return wanted;
  for (const [number] of sockets) return number;
  return diskSessions()[0] || '';
}

function activeSocket(number) {
  const sockets = globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map();
  return sockets.get(number) || null;
}

function pickSocket() {
  const sockets = globalThis.__DJOUSSE_ACTIVE_SOCKETS__ || new Map();
  for (const [, sock] of sockets) {
    if (sock && sock.user) return sock;
  }
  for (const [, sock] of sockets) {
    if (sock) return sock;
  }
  return null;
}

function allowlist() {
  return engineModule('src/lib/group-allowlist');
}

function engineDb() {
  return engineModule('src/lib/database');
}

async function groups(payload) {
  const number = sessionNumber(payload);
  if (!number) return { groups: [], summary: { total: 0, authorized: 0, ignored: 0 } };
  const al = allowlist();
  let list = al.getGroups(number);

  if ((payload && payload.sync) || !list.length) {
    const sock = activeSocket(number);
    if (sock && sock.user) {
      try {
        list = await al.syncSessionGroups(number, sock);
      } catch (error) {
        if (!list.length) return { groups: [], error: error.message };
      }
    }
  }

  return {
    groups: list.map((group) => ({
      jid: group.jid,
      subject: group.subject,
      participantCount: group.participantCount || 0,
      pictureUrl: group.pictureUrl || null,
      enabled: Boolean(group.enabled),
      adminCount: group.adminCount || 0,
      botIsAdmin: Boolean(group.botIsAdmin)
    })),
    summary: al.summary(number)
  };
}

async function setGroup(payload) {
  const number = sessionNumber(payload);
  const jid = String((payload && payload.jid) || '').trim();
  if (!number || !jid) throw new Error('Groupe invalide.');
  const result = allowlist().setGroupAuthorized(number, jid, Boolean(payload && payload.enabled));
  return { ok: Boolean(result && result.ok), jid, enabled: Boolean(payload && payload.enabled) };
}

async function groupSetting(payload) {
  const number = sessionNumber(payload);
  const sock = activeSocket(number);
  const jid = String((payload && payload.jid) || '').trim();
  const setting = String((payload && payload.setting) || '').trim();
  const allowed = ['announcement', 'not_announcement', 'locked', 'unlocked'];
  if (!sock || !sock.user) throw new Error('Aucune session connectée.');
  if (!jid || !allowed.includes(setting)) throw new Error('Réglage invalide.');
  await sock.groupSettingUpdate(jid, setting);
  return { ok: true, jid, setting };
}

const REACTION_ACTIONS = [
  { action: 'trash', label: 'Supprimer', emojiKey: 'delete_emoji', def: '🗑️' },
  { action: 'pin', label: 'Épingler', emojiKey: 'pin_emoji', def: '📌' },
  { action: 'save', label: 'Enregistrer', emojiKey: 'save_emoji', def: '⭐' },
  { action: 'warn', label: 'Avertir', emojiKey: 'warn_emoji', def: '⚠️' },
  { action: 'pardon', label: 'Pardonner', emojiKey: 'pardon_emoji', def: '❤️' },
  { action: 'lock', label: 'Verrouiller', emojiKey: 'lock_emoji', def: '🔒' },
  { action: 'unlock', label: 'Déverrouiller', emojiKey: 'unlock_emoji', def: '🔓' },
  { action: 'remind', label: 'Rappeler', emojiKey: 'remind_emoji', def: '⏰' },
  { action: 'link', label: 'Lien du groupe', emojiKey: 'link_emoji', def: '🔗' },
  { action: 'kick', label: 'Exclure (double appui)', emojiKey: 'kick_emoji', def: '🚫' }
];

async function groupDetail(payload) {
  const number = sessionNumber(payload);
  const jid = String((payload && payload.jid) || '').trim();
  const found = allowlist().getGroups(number).find((group) => group.jid === jid);
  if (!found) return { ok: false, error: 'Groupe introuvable.' };

  let words = [];
  let warns = {};
  let blacklist = [];
  let warnlimit = 3;
  let reactions = [];
  try {
    const db = engineDb();
    words = db.getSetting(`badwords_${jid}`, []) || [];
    warns = db.getSetting(`warns_${jid}`, {}) || {};
    blacklist = db.getSetting(`blacklist_${jid}`, []) || [];
    warnlimit = db.getSetting(`warnlimit_${jid}`, 3);
    reactions = REACTION_ACTIONS.map((item) => ({
      action: item.action,
      label: item.label,
      emoji: db.getSetting(`${item.emojiKey}_${jid}`, item.def) || item.def,
      enabled: db.getSetting(`react_${item.action}_${jid}`, true) !== false
    }));
  } catch { /* base indisponible */ }

  const sock = activeSocket(number);
  return {
    ok: true,
    jid: found.jid,
    subject: found.subject,
    participantCount: found.participantCount || 0,
    adminCount: found.adminCount || 0,
    botIsAdmin: Boolean(found.botIsAdmin),
    connected: Boolean(sock && sock.user),
    profile: 'custom',
    reactions,
    words: Array.isArray(words) ? words : [],
    warns: Object.keys(warns).map((user) => ({ user, count: Number(warns[user]) || 0 })),
    blacklist: Array.isArray(blacklist) ? blacklist : [],
    warnlimit: Number(warnlimit) || 3,
    events: []
  };
}

const PROTECTION_LABELS = {
  antilink: 'Anti-lien',
  antibadword: 'Anti-mot interdit',
  antibot: 'Anti-bot',
  anticontact: 'Anti-contact',
  antidelete: 'Anti-suppression',
  antidocument: 'Anti-document',
  antiflood: 'Anti-flood',
  antiforward: 'Anti-transfert',
  antilive: 'Anti-live',
  antimedia: 'Anti-média',
  antipoll: 'Anti-sondage',
  antispam: 'Anti-spam',
  antistatus: 'Anti-statut',
  antisticker: 'Anti-sticker',
  antitag: 'Anti-tag',
  antivirtex: 'Anti-virtex',
  antivoice: 'Anti-vocal'
};

async function protections(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  if (!jid) return { protections: [] };
  let settings = {};
  try {
    settings = engineDb().getSetting(`protection_${jid}`, {}) || {};
  } catch { /* base indisponible */ }
  const list = Object.keys(PROTECTION_LABELS).map((key) => ({
    key,
    label: PROTECTION_LABELS[key],
    desc: settings[key] === true ? 'Actif' : 'Inactif',
    enabled: settings[key] === true
  }));
  return { protections: list };
}

async function setProtection(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  const key = String((payload && payload.key) || '').trim();
  if (!jid || !key) throw new Error('Protection invalide.');
  const db = engineDb();
  const current = db.getSetting(`protection_${jid}`, {}) || {};
  current[key] = Boolean(payload && payload.enabled);
  db.setSetting(`protection_${jid}`, current);
  return { ok: true, jid, key, enabled: current[key] };
}

async function setReaction(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  const action = String((payload && payload.action) || '').trim();
  if (!jid || !action) throw new Error('Réaction invalide.');
  engineDb().setSetting(`react_${action}_${jid}`, Boolean(payload && payload.enabled));
  return { ok: true, jid, action, enabled: Boolean(payload && payload.enabled) };
}

async function wordAction(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  const word = String((payload && payload.word) || '').trim();
  const operation = String((payload && payload.op) || '');
  if (!jid || !word) throw new Error('Mot invalide.');
  const db = engineDb();
  let words = db.getSetting(`badwords_${jid}`, []) || [];
  if (!Array.isArray(words)) words = [];
  if (operation === 'add') {
    if (!words.some((item) => String(item).toLowerCase() === word.toLowerCase())) words.push(word);
  } else {
    words = words.filter((item) => String(item).toLowerCase() !== word.toLowerCase());
  }
  db.setSetting(`badwords_${jid}`, words);
  return { ok: true, jid, word, op: operation, words };
}

async function warnAction(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  const user = String((payload && payload.user) || '').trim();
  const operation = String((payload && payload.op) || '');
  if (!jid) throw new Error('Groupe invalide.');
  const db = engineDb();
  const warns = db.getSetting(`warns_${jid}`, {}) || {};
  if (operation === 'reset') {
    if (user) delete warns[user];
    else Object.keys(warns).forEach((key) => { warns[key] = 0; });
  } else if (user) {
    warns[user] = (Number(warns[user]) || 0) + 1;
  }
  db.setSetting(`warns_${jid}`, warns);
  return { ok: true, jid, user, op: operation };
}

async function setWarnLimit(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  const limit = Math.max(1, Math.min(20, Number(payload && payload.limit) || 3));
  if (!jid) throw new Error('Groupe invalide.');
  engineDb().setSetting(`warnlimit_${jid}`, limit);
  return { ok: true, jid, limit };
}

async function groupProfileApply(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  const profile = String((payload && payload.profile) || '').trim().toLowerCase();
  const PROTECTION_CATALOG = ['antilink','antispam','antiflood','antimedia','antisticker','antivoice','antitag','antivirtex','antibadword','antipoll','anticontact','antiforward','antistatus','antibot','antidocument','antilive','antidelete'];
  const MAXIMAL_KEYS = ['antilink','antispam','antiflood','antivirtex','antibadword','antitag','antiforward','antibot'];
  const STANDARD_KEYS = ['antilink','antispam','antiflood','antivirtex'];
  if (!jid || !['maximal','standard','minimal'].includes(profile)) throw new Error('Paramètres ou profil invalide.');
  const db = engineDb();
  const targetKeys = profile === 'maximal' ? MAXIMAL_KEYS : (profile === 'standard' ? STANDARD_KEYS : []);
  const next = {};
  PROTECTION_CATALOG.forEach((key) => { next[key] = targetKeys.includes(key); });
  db.setSetting(`protection_${jid}`, next);
  db.setSetting(`welcome_${jid}`, true);
  db.setSetting(`goodbye_${jid}`, true);
  return { ok: true, jid, profile };
}

async function blacklistAction(payload) {
  const jid = String((payload && payload.jid) || '').trim();
  const value = String((payload && (payload.value || payload.number)) || '').trim();
  const operation = String((payload && payload.op) || '');
  if (!jid || !value) throw new Error('Entrée invalide.');
  const db = engineDb();
  let list = db.getSetting(`blacklist_${jid}`, []) || [];
  if (!Array.isArray(list)) list = [];
  if (operation === 'add') {
    if (!list.includes(value)) list.push(value);
  } else {
    list = list.filter((item) => item !== value);
  }
  db.setSetting(`blacklist_${jid}`, list);
  return { ok: true, jid, value, op: operation, blacklist: list };
}

/* Réponses envoyées aux commandes du master. */
async function handle(type, payload) {
  if (type === 'status') {
    const current = state();
    return { ...current, disk: diskSessions() };
  }
  if (type === 'sessions') {
    return { sessions: state().sessions, disk: diskSessions() };
  }
  if (type === 'pair') {
    return pair(String((payload && payload.number) || '').replace(/\D/g, ''));
  }
  if (type === 'disconnect') {
    return disconnect(String((payload && payload.number) || '').replace(/\D/g, ''));
  }
  if (type === 'groups') {
    return groups(payload || {});
  }
  if (type === 'setgroup') {
    return setGroup(payload || {});
  }
  if (type === 'groupdetail') {
    return groupDetail(payload || {});
  }
  if (type === 'groupsetting') {
    return groupSetting(payload || {});
  }
  if (type === 'protections') {
    return protections(payload || {});
  }
  if (type === 'setprotection') {
    return setProtection(payload || {});
  }
  if (type === 'groupprofile') {
    return groupProfileApply(payload || {});
  }
  if (type === 'setreaction') {
    return setReaction(payload || {});
  }
  if (type === 'groupword') {
    return wordAction(payload || {});
  }
  if (type === 'groupwarn') {
    return warnAction(payload || {});
  }
  if (type === 'warnlimit') {
    return setWarnLimit(payload || {});
  }
  if (type === 'groupblacklist') {
    return blacklistAction(payload || {});
  }
  if (type === 'setmode') {
    const mode = String((payload && payload.mode) || 'public').toLowerCase() === 'self' ? 'self' : 'public';
    try {
      const sm = engineModule('src/lib/session-mode');
      if (sm && sm.setMode) sm.setMode('default', mode);
      else if (sm && sm.set) sm.set('default', mode);
      else {
        const db = engineDb(); db.setSetting('botMode_default', mode); db.setSetting('botMode', mode);
      }
    } catch {
      const db = engineDb(); db.setSetting('botMode_default', mode); db.setSetting('botMode', mode);
    }
    return { ok:true, mode };
  }
  if (type === 'setprefix') {
    const prefix = String((payload && payload.prefix) || '.').trim() || '.';
    const db = engineDb();
    db.setSetting('prefix', prefix);
    return { ok:true, prefix };
  }
  if (type === 'automation_setting') {
    const key = String((payload && payload.key) || '').trim();
    const enabled = Boolean(payload && payload.enabled);
    const db = engineDb();
    if (!key) throw new Error('Paramètre invalide.');
    // autostatus special
    if (key === 'autostatus_view' || key === 'autostatus_react') {
      const as = (db.data.settings.autostatus && typeof db.data.settings.autostatus === 'object') ? db.data.settings.autostatus : (db.data.settings.autostatus = {});
      if (key === 'autostatus_view') as.view = enabled; else as.react = enabled;
      db.save();
      return { ok:true, key, enabled };
    }
    const map = { autoread:'autoread', autotyping:'autotyping', autorecording:'autorecording', anticall:'anticall', antidelete:'antidelete', autoreact:'autoreact' };
    const dbKey = map[key] || key;
    db.setSetting(dbKey, enabled);
    return { ok:true, key, enabled };
  }
  if (type === 'automation_action') {
    const t = String((payload && payload.type) || '').trim();
    const db = engineDb();
    if (t === 'status_reaction') {
      const as = (db.data.settings.autostatus && typeof db.data.settings.autostatus === 'object') ? db.data.settings.autostatus : (db.data.settings.autostatus = {});
      as.reaction = String((payload && payload.value) || 'random').trim() || 'random';
      db.save();
      return { ok:true };
    }
    if (t === 'modenuit_toggle') {
      try {
        const mn = engineModule('src/groupe/modenuit');
        if (mn && mn._cfgs && mn._save) {
          const jid = String((payload && payload.jid)||'').trim();
          const cfgs = mn._cfgs() || {};
          const c = cfgs[jid] || (cfgs[jid] = {});
          c.enabled = Boolean(payload && payload.enabled);
          mn._save(cfgs);
          return { ok:true };
        }
      } catch {}
      return { ok:false, error:'Mode nuit indisponible sur le serveur.' };
    }
    return { ok:false, error:'Action non supportée sur le serveur.' };
  }
  if (type === 'automations') {
    const db = engineDb();
    const cfg = (db && db.data && db.data.settings) ? db.data.settings : {};
    const as = (cfg.autostatus && typeof cfg.autostatus === 'object') ? cfg.autostatus : {};
    const settingsCatalog = [
      { key:'autoread', label:'Lecture automatique', desc:'Marque les messages comme lus automatiquement.', db:'autoread' },
      { key:'autotyping', label:'Indicateur de saisie', desc:'Affiche "en train d\'écrire" pendant le traitement.', db:'autotyping' },
      { key:'autorecording', label:'Indicateur audio', desc:'Affiche "enregistrement audio".', db:'autorecording' },
      { key:'anticall', label:'Anti-appel', desc:'Rejette automatiquement les appels entrants.', db:'anticall' },
      { key:'antidelete', label:'Anti-suppression (privé)', desc:'Restaure les messages supprimés en privé.', db:'antidelete' },
      { key:'autoreact', label:'Réaction aux commandes', desc:'Ajoute une réaction automatique aux commandes.', db:'autoreact' },
    ];
    const settings = settingsCatalog.map((item) => ({ key:item.key, label:item.label, desc:item.desc, group:'general', enabled: cfg[item.db] === true }));
    settings.unshift({ key:'autostatus_view', label:'Voir les statuts automatiquement', desc:'Ouvre les statuts WhatsApp automatiquement.', group:'status', enabled: as.view !== false });
    settings.unshift({ key:'autostatus_react', label:'Réagir aux statuts', desc:'Réagit automatiquement aux statuts.', group:'status', enabled: as.react !== false });
    // mode/prefix
    let mode = 'public';
    try { const sm = engineModule('src/lib/session-mode'); if (sm && sm.getMode) mode = sm.getMode('default') || mode; } catch {}
    const prefix = (cfg.prefix != null ? String(cfg.prefix) : '.');
    // night schedules
    let nightSchedules = [];
    try {
      const mn = engineModule('src/groupe/modenuit');
      const cfgs = mn && mn._cfgs ? (mn._cfgs() || {}) : {};
      const groups = (engineModule('src/lib/group-allowlist')?.getGroups?.('default')) || [];
      const fmtHM = (mins) => String(Math.floor(mins/60)).padStart(2,'0') + ':' + String(mins%60).padStart(2,'0');
      nightSchedules = Object.keys(cfgs).map((jid) => {
        const c = cfgs[jid] || {};
        const g = groups.find((x)=>x.jid===jid);
        return { jid, subject: (g&&g.subject)||jid, enabled: !!c.enabled, start: fmtHM(Number(c.start||0)), end: fmtHM(Number(c.end||0)), tz: c.tz || 'Africa/Douala' };
      });
    } catch {}
    // group counts
    let totalGroups = 0, groupWelcomeCount = 0, groupGoodbyeCount = 0;
    try {
      const groups = (engineModule('src/lib/group-allowlist')?.getGroups?.('default')) || [];
      totalGroups = groups.length;
      groupWelcomeCount = groups.filter((g)=> (cfg[`welcome_${g.jid}`] !== false)).length;
      groupGoodbyeCount = groups.filter((g)=> (cfg[`goodbye_${g.jid}`] !== false)).length;
    } catch {}
    return { mode, prefix, settings, statusReaction: as.reaction || 'random', nightSchedules, groupWelcomeCount, groupGoodbyeCount, totalGroups };
  }
  if (type === 'channels') {
    try {
      const sock = pickSocket();
      if (!sock || typeof sock.newsletterFetchSubscribed !== 'function') return { channels: [], items: [] };
      const res = await sock.newsletterFetchSubscribed();
      const list = Array.isArray(res) ? res : (res && (res.newsletters || res.channels || res.subscribed)) || [];
      const channels = (Array.isArray(list)?list:[]).map((c) => ({
        jid: c.id || c.jid || c.newsletter_id || '',
        name: c.name || c.thread_metadata?.name?.text || c.subject || 'Chaîne',
        role: c.viewer_metadata?.role || c.role || '',
        subscribers: c.thread_metadata?.subscribers_count || c.subscribers || 0,
        picture: c.picture || c.thread_metadata?.picture?.direct_path || null,
        verified: !!(c.thread_metadata?.verification || c.verified)
      })).filter((c)=>c.jid);
      return { channels, items: channels };
    } catch (e) { return { channels: [], items: [], error: String(e && e.message || e) }; }
  }
  if (type === 'communities') {
    try {
      const sock = pickSocket();
      if (!sock) return { communities: [], items: [] };
      // Best-effort: use groupFetchAllParticipating and filter communities
      let groups = [];
      if (typeof sock.groupFetchAllParticipating === 'function') {
        const all = await sock.groupFetchAllParticipating();
        groups = Object.values(all || {});
      }
      const communities = groups.filter((g)=>g && (g.isCommunity || g.community)).map((g)=>({
        jid: g.id || g.jid,
        name: g.subject || 'Communauté',
        participants: Array.isArray(g.participants) ? g.participants.length : (g.size || 0),
        picture: null
      }));
      return { communities, items: communities };
    } catch (e) { return { communities: [], items: [], error: String(e && e.message || e) }; }
  }
  if (type === 'channel_action') {
    const sock = pickSocket();
    const jid = String((payload && payload.jid) || '').trim();
    const action = String((payload && payload.action) || '').trim();
    if (!sock) throw new Error('WhatsApp non connecté.');
    if (!jid) throw new Error('Canal invalide.');
    try {
      if (action === 'follow' && typeof sock.newsletterFollow === 'function') await sock.newsletterFollow(jid);
      else if (action === 'unfollow' && typeof sock.newsletterUnfollow === 'function') await sock.newsletterUnfollow(jid);
      else if (action === 'mute' && typeof sock.newsletterMute === 'function') await sock.newsletterMute(jid);
      else if (action === 'unmute' && typeof sock.newsletterUnmute === 'function') await sock.newsletterUnmute(jid);
      else throw new Error('Action canal non supportée.');
      return { ok: true, jid, action };
    } catch (e) { return { ok: false, jid, action, error: String(e && e.message || e) }; }
  }
  if (type === 'command_exec') {
    const startedAt = Date.now();
    const rawInput = String((payload && payload.command) || '').trim();
    const cleanName = rawInput.replace(/^[.!#]+/, '').toLowerCase();
    const argsString = String((payload && payload.args) || '').trim();
    let jid = String((payload && payload.jid) || '').trim();
    const BLOCKED = new Set(['eval','exec','shell','shutdown','stop']);
    if (!cleanName) return { ok:false, error:'Nom de commande manquant.', durationMs:0 };
    if (BLOCKED.has(cleanName)) return { ok:false, command:cleanName, error:'Commande bloquée depuis le terminal.', durationMs:Date.now()-startedAt };
    const handler = engineModule('src/handlers/command-handler');
    if (!handler || !handler.find) return { ok:false, command:cleanName, error:'Registre de commandes non chargé.', durationMs:Date.now()-startedAt };
    const cmd = handler.find(cleanName);
    if (!cmd || typeof cmd.execute !== 'function') return { ok:false, command:cleanName, error:'Commande introuvable : .'+cleanName, durationMs:Date.now()-startedAt };
    const sock = pickSocket();
    if (!sock) return { ok:false, command:cmd.name, error:'WhatsApp non connecté.', durationMs:Date.now()-startedAt };
    const sid = String((payload && payload.sessionId) || '').replace(/\D/g,'') || (sock.user && sock.user.id ? String(sock.user.id).split(':')[0].split('@')[0] : '');
    const botJid = (sock.user && sock.user.id) || (sid ? (sid + '@s.whatsapp.net') : '');
    if (!jid) jid = botJid;
    const isGroup = jid.endsWith('@g.us');
    if ((cmd.groupOnly || cmd.category === 'groupe' || cmd.category === 'protection') && !isGroup) {
      return { ok:false, command:cmd.name, error:'Cette commande nécessite un groupe cible.', durationMs:Date.now()-startedAt };
    }
    const args = argsString ? argsString.split(/\s+/) : [];
    const captured = [];
    const wrappedSock = Object.create(sock);
    wrappedSock.sendMessage = async function(targetJid, content, opts) {
      try {
        let text = '';
        if (typeof content === 'string') text = content;
        else if (content && typeof content === 'object') {
          text = content.text || content.caption || content.extendedText?.text || '';
          if (!text && content.image) text = '[image] ' + (content.caption || '');
          if (!text && content.video) text = '[video] ' + (content.caption || '');
          if (!text && content.audio) text = '[audio]';
          if (!text && content.document) text = '[document] ' + (content.fileName || content.mimetype || '');
          if (!text && content.sticker) text = '[sticker]';
          if (!text) text = '[' + Object.keys(content).join(',') + ']';
        }
        captured.push({ jid: targetJid, text: String(text || '').slice(0, 4000) });
      } catch {}
      if (payload && payload.dryRun) return { key: { id: 'dryrun' } };
      return await sock.sendMessage(targetJid, content, opts);
    };
    const msg = { key: { remoteJid: jid, fromMe: true, id: 'srv-' + Date.now(), participant: botJid }, message: { extendedTextMessage: { text: '.' + cleanName + (argsString ? (' ' + argsString) : '') } }, pushName: 'Serveur', messageTimestamp: Math.floor(Date.now()/1000) };
    const sender = { jid: botJid, number: sid, chatJid: jid, isGroup, isOwner: true, isSessionOwner: true };
    const meta = { isGroup, isOwner: true, isSessionOwner: true, sender: botJid, senderNumber: sid, from: jid, chatJid: jid };
    const reply = async (text) => { captured.push({ jid, text: String(text||'').slice(0,4000) }); if (!(payload && payload.dryRun)) return wrappedSock.sendMessage(jid, { text: String(text||'') }, { quoted: msg }); };
    const ctx = { sender, msg, reply, meta, isAdmin: true, isBotAdmin: true, isOwner: true, isSessionOwner: true, sessionId: sid || 'default', mode: 'public', from: jid, args, text: argsString, body: '.' + cleanName + (argsString ? (' ' + argsString) : ''), command: cleanName, prefix: '.' };
    try {
      // prefer real handler signature: execute(sock, msg, from, args, ctx)
      let res;
      try {
        res = cmd.execute(wrappedSock, msg, jid, args, ctx);
      } catch (e1) {
        // fallback older signature
        const botConfig = engineModule('src/config/config') || require('../config');
        res = cmd.execute({ sock: wrappedSock, msg, args, isGroup, sender: botJid, senderNumber: sid, from: jid, config: botConfig, reply, text: argsString });
      }
      if (res && typeof res.then === 'function') await res;
      return { ok:true, command:cmd.name, output: captured, durationMs: Date.now()-startedAt };
    } catch (e) {
      return { ok:false, command:cmd.name, error:String(e && e.message || e), output: captured, durationMs: Date.now()-startedAt };
    }
  }
  if (type === 'modules') {
    try {
      const handler = engineModule('src/handlers/command-handler');
      const cmds = [];
      if (handler && handler.commands) {
        for (const [name, cmd] of handler.commands.entries()) {
          cmds.push({ name, category: cmd.category || 'Autres', description: cmd.description || '' });
        }
      }
      const categories = {};
      cmds.forEach(c => { categories[c.category] = (categories[c.category]||0)+1; });
      return { modules: cmds, categories: Object.keys(categories).map(k=>({name:k,count:categories[k]})), commandsTotal: cmds.length };
    } catch (e) {
      return { modules: [], categories: [], commandsTotal: 0, error: e.message };
    }
  }
  throw new Error(`Action inconnue : ${type}`);
}

/* Le worker émet lui-même les réponses, le master corrèle par id. */
parentPort.on('message', async (message) => {
  if (!message || !message.id) return;
  try {
    const result = await handle(message.type, message.payload);
    post({ id: message.id, ok: true, result });
  } catch (error) {
    post({ id: message.id, ok: false, error: error.message, status: error.status || 0 });
  }
});

try {
  require(path.join(engineDir, 'index.js'));
  post({ type: 'ready', slotId });
} catch (error) {
  post({ type: 'fatal', message: error && error.message ? error.message : String(error) });
}
