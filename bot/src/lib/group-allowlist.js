'use strict';
const fs = require('fs');
const path = require('path');
const paths = require('../config/paths');

const FILE = path.join(paths.database, 'group-allowlist.json');

function empty() { return { groups: {}, access: {}, moduleAccess: {} }; }

function load() {
  try {
    if (fs.existsSync(FILE)) {
      const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      if (data && typeof data === 'object') {
        data.groups = data.groups && typeof data.groups === 'object' ? data.groups : {};
        data.access = data.access && typeof data.access === 'object' ? data.access : {};
        data.moduleAccess = data.moduleAccess && typeof data.moduleAccess === 'object' ? data.moduleAccess : {};
        return data;
      }
    }
  } catch (e) {
    console.error('[group-allowlist] load error:', e && e.message);
  }
  return empty();
}

let store = load();
let saveTimer = null;

function saveNow() {
  try {
    fs.mkdirSync(paths.database, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (e) {
    console.error('[group-allowlist] save error:', e && e.message);
  }
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 150);
}

function key(sessionId) {
  return String(sessionId || '').replace(/\D/g, '') || String(sessionId || '').trim();
}

function ensureSession(sessionId) {
  const sid = key(sessionId);
  if (!sid) return null;
  if (!store.groups[sid]) store.groups[sid] = {};
  if (!store.access[sid]) store.access[sid] = {};
  if (!store.moduleAccess[sid]) store.moduleAccess[sid] = {};
  return sid;
}

function normalizeGroup(g, jid, botIds) {
  const participants = Array.isArray(g && g.participants) ? g.participants : [];
  const admins = participants.filter(p => p && (p.admin === 'admin' || p.admin === 'superadmin'));
  const cleanIds = Array.isArray(botIds) ? botIds.map(x => String(x || '').split('@')[0].split(':')[0]).filter(Boolean) : [];
  const botIsAdmin = cleanIds.length > 0 && admins.some(p => {
    const pid = String(p.id || '').split('@')[0].split(':')[0];
    const plid = String(p.lid || '').split('@')[0].split(':')[0];
    return cleanIds.includes(pid) || (plid && cleanIds.includes(plid));
  });
  return {
    jid: String(jid || (g && g.jid) || '').trim(),
    subject: String((g && (g.subject || g.name)) || 'Groupe sans nom'),
    pictureUrl: (g && g.pictureUrl) ? String(g.pictureUrl) : null,
    pictureCheckedAt: Number((g && g.pictureCheckedAt) || 0),
    participantCount: Number((g && (g.participantCount || g.size)) || participants.length || 0),
    adminCount: admins.length || Number((g && g.adminCount) || 0),
    botIsAdmin: g && g.botIsAdmin !== undefined ? Boolean(g.botIsAdmin) : botIsAdmin,
    announce: Boolean(g && g.announce),
    restrict: Boolean(g && g.restrict),
    ephemeralDuration: Number((g && g.ephemeralDuration) || 0),
    isCommunity: Boolean(g && g.isCommunity),
    isCommunityAnnounce: Boolean(g && g.isCommunityAnnounce),
    linkedParent: (g && g.linkedParent) ? String(g.linkedParent) : null,
    desc: String((g && g.desc) || '').slice(0, 500),
    owner: (g && g.owner) ? String(g.owner) : null,
    creation: Number((g && g.creation) || 0),
    lastSyncedAt: Date.now()
  };
}

async function syncSessionGroups(sessionId, sock) {
  const sid = ensureSession(sessionId);
  if (!sid) return [];
  try {
    if (!sock || typeof sock.groupFetchAllParticipating !== 'function') {
      return Object.values(store.groups[sid] || {});
    }
    const botIds = [sock.user && sock.user.id, sock.user && sock.user.lid].filter(Boolean);
    const participating = await sock.groupFetchAllParticipating();
    const fetchedJids = Object.keys(participating || {});
    const previousCount = Object.keys(store.groups[sid] || {}).length;
    // Garde-fou : une reponse vide au demarrage (metadonnees pas encore
    // chargees) ne doit jamais effacer les groupes ni leurs acces, sinon
    // isGroupAuthorized retombe en fail-open et le bot repond partout.
    if (fetchedJids.length === 0 && previousCount > 0) {
      console.error('[group-allowlist] sync ignoree : liste des groupes vide, acces conserves');
      return Object.values(store.groups[sid] || {});
    }
    const next = {};
    for (const jid of Object.keys(participating || {})) {
      const g = participating[jid] || {};
      const prev = store.groups[sid] && store.groups[sid][jid];
      next[jid] = normalizeGroup(g, jid, botIds);
      if (prev) {
        // Les metadonnees WhatsApp ne contiennent pas la photo de profil :
        // on conserve le cache local tant qu'il n'est pas rafraichi.
        if (!next[jid].pictureUrl && prev.pictureUrl) next[jid].pictureUrl = prev.pictureUrl;
        if (prev.pictureCheckedAt) next[jid].pictureCheckedAt = prev.pictureCheckedAt;
      }
      if (store.access[sid][jid] === undefined) store.access[sid][jid] = false; // default DENY
    }
    // remove groups no longer present
    for (const oldJid of Object.keys(store.groups[sid] || {})) {
      if (!next[oldJid]) {
        delete store.access[sid][oldJid];
        for (const mod of Object.keys(store.moduleAccess[sid] || {})) {
          if (store.moduleAccess[sid][mod]) delete store.moduleAccess[sid][mod][oldJid];
        }
      }
    }
    store.groups[sid] = next;
    saveNow();
    return Object.values(next);
  } catch (e) {
    console.error('[group-allowlist] sync error:', e && e.message);
    return Object.values(store.groups[sid] || {});
  }
}

function getGroups(sessionId) {
  const sid = key(sessionId);
  if (!sid || !store.groups[sid]) return [];
  return Object.values(store.groups[sid]).map(g => ({
    ...g,
    enabled: Boolean(store.access[sid] && store.access[sid][g.jid])
  }));
}

function isGroupAuthorized(sessionId, groupJid) {
  try {
    const sid = key(sessionId) || 'default';
    const jid = String(groupJid || '').trim();
    if (!jid) return true;

    const hasSidSettings = !!(store.access[sid] && Object.keys(store.access[sid]).length > 0);

    // Aucun reglage pour cette session : on retombe sur les reglages par
    // defaut s'ils existent (groupe non liste = ferme), sinon ouvert
    // (tout premier lancement, avant la premiere synchronisation).
    if (!hasSidSettings) {
      if (store.access['default'] && Object.keys(store.access['default']).length > 0) {
        if (store.access['default'][jid] !== undefined) return store.access['default'][jid] === true;
        return false;
      }
      return true;
    }

    if (store.access[sid][jid] !== undefined) {
      return store.access[sid][jid] === true;
    }
    // Groupe jamais synchronise pour cette session : ferme par defaut.
    // (La synchro l'ajoutera avec enabled=false ; l'UI peut ensuite l'activer.)
    return false;
  } catch (e) {
    console.error('[group-allowlist] isGroupAuthorized error:', e && e.message);
    return false; // Fail-closed : en cas d'erreur, on ne repond pas partout
  }
}

function setGroupAuthorized(sessionId, groupJid, enabled) {
  const sid = ensureSession(sessionId);
  const jid = String(groupJid || '').trim();
  if (!sid || !jid) return { ok: false, error: 'invalid' };
  store.access[sid][jid] = Boolean(enabled);
  saveNow();
  return { ok: true, sessionId: sid, groupJid: jid, enabled: Boolean(enabled) };
}

function isModuleAuthorizedForGroup(sessionId, moduleId, groupJid) {
  try {
    const sid = key(sessionId);
    const jid = String(groupJid || '').trim();
    const mod = String(moduleId || '').trim();
    if (!sid || !jid || !mod) return false;
    if (!isGroupAuthorized(sid, jid)) return false;
    const modMap = store.moduleAccess[sid] && store.moduleAccess[sid][mod];
    if (!modMap || modMap[jid] === undefined) return true; // global allowed, module not specifically restricted
    return modMap[jid] === true;
  } catch (e) {
    console.error('[group-allowlist] isModuleAuthorizedForGroup error:', e && e.message);
    return false;
  }
}

function setModuleAuthorizedForGroup(sessionId, moduleId, groupJid, enabled) {
  const sid = ensureSession(sessionId);
  const jid = String(groupJid || '').trim();
  const mod = String(moduleId || '').trim();
  if (!sid || !jid || !mod) return { ok: false, error: 'invalid' };
  if (!store.moduleAccess[sid][mod]) store.moduleAccess[sid][mod] = {};
  store.moduleAccess[sid][mod][jid] = Boolean(enabled);
  saveNow();
  return { ok: true };
}

function getModuleGroupAccess(sessionId, moduleId) {
  const sid = key(sessionId);
  const mod = String(moduleId || '').trim();
  const groups = getGroups(sid);
  return groups.filter(g => g.enabled).map(g => ({
    ...g,
    moduleEnabled: isModuleAuthorizedForGroup(sid, mod, g.jid)
  }));
}

function setGroupPictures(sessionId, pictures) {
  const sid = key(sessionId);
  if (!sid || !store.groups[sid] || !pictures) return false;
  const now = Date.now();
  let changed = false;
  for (const jid of Object.keys(pictures)) {
    const g = store.groups[sid][jid];
    if (!g) continue;
    g.pictureUrl = pictures[jid] || null;
    g.pictureCheckedAt = now;
    changed = true;
  }
  if (changed) saveNow();
  return changed;
}

function summary(sessionId) {
  const groups = getGroups(sessionId);
  return {
    total: groups.length,
    authorized: groups.filter(g => g.enabled).length,
    ignored: groups.filter(g => !g.enabled).length
  };
}

module.exports = {
  load, saveNow, syncSessionGroups, getGroups, isGroupAuthorized, setGroupAuthorized,
  isModuleAuthorizedForGroup, setModuleAuthorizedForGroup, getModuleGroupAccess, summary,
  setGroupPictures,
  _store: () => store
};
