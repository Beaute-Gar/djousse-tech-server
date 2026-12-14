'use strict';

/**
 * i18n.js — Systeme central de traduction des reponses du bot.
 *
 * - Catalogues : src/locales/{fr,en}/*.json (un fichier par namespace :
 *   common, errors, groups, moderation, menus, automations, help).
 *   L'appel t('errors.admin_only') lit la cle "admin_only" du namespace errors.
 * - Langue globale du bot : preference persistante en base locale
 *   (setting `bot_language`), donc retrouvee apres redemarrage du moteur,
 *   de l'APK ou du telephone — meme en arriere-plan, sans l'interface ouverte.
 * - Repli : francais si la cle manque dans la langue choisie (le test de
 *   couverture scripts/test-i18n.cjs fait echouer toute cle manquante).
 * - Variables : {{nom}}, {{compte}}… ; pluriels : cles suffixees _one/_other
 *   selectionnees automatiquement quand params.count est fourni.
 */

const fs = require('fs');
const path = require('path');

const SUPPORTED = ['fr', 'en'];
const FALLBACK = 'fr';
const LOCALES_DIR = path.join(__dirname, '..', 'locales');

let catalogs = null;
let current = null;
let dbRef = null;

function loadCatalog(lang) {
  const dir = path.join(LOCALES_DIR, lang);
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const ns = file.replace(/\.json$/, '');
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      out[ns] = Object.assign({}, out[ns] || {}, data);
    } catch (e) {
      console.error('[i18n] JSON invalide:', lang + '/' + file, e.message);
    }
  }
  return out;
}

function ensureLoaded() {
  if (catalogs) return;
  catalogs = { fr: loadCatalog('fr'), en: loadCatalog('en') };
}

function getDb() {
  if (dbRef) return dbRef;
  try { dbRef = require('./database'); } catch (e) { dbRef = null; }
  return dbRef;
}

function storedLang() {
  try {
    const db = getDb();
    if (db && typeof db.getSetting === 'function') return db.getSetting('bot_language', null);
  } catch (e) { /* base indisponible au tout premier demarrage */ }
  return null;
}

function normalize(lang) {
  const l = String(lang || '').toLowerCase().slice(0, 2);
  return SUPPORTED.indexOf(l) !== -1 ? l : null;
}

function getLang() {
  if (current) return current;
  current = normalize(storedLang()) || FALLBACK;
  return current;
}

function setLang(lang) {
  const l = normalize(lang);
  if (!l) return false;
  current = l;
  try {
    const db = getDb();
    if (db && typeof db.setSetting === 'function') db.setSetting('bot_language', l);
    else return false;
  } catch (e) {
    return false;
  }
  return true;
}

function lookup(lang, key) {
  const cat = (catalogs && catalogs[lang]) || {};
  return key.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), cat);
}

function t(key, params) {
  ensureLoaded();
  const lang = getLang();
  let val;
  if (params && params.count != null) {
    const suffix = Number(params.count) === 1 ? '_one' : '_other';
    val = lookup(lang, key + suffix);
    if (val === undefined) val = lookup(lang, key);
    if (val === undefined) val = lookup(FALLBACK, key + suffix);
    if (val === undefined) val = lookup(FALLBACK, key);
  } else {
    val = lookup(lang, key);
    if (val === undefined) val = lookup(FALLBACK, key);
  }
  if (val === undefined || val === null) {
    console.error('[i18n] cle manquante:', key, '(langue:', lang + ')');
    return key;
  }
  let out = String(val);
  if (params) {
    for (const k of Object.keys(params)) {
      out = out.split('{{' + k + '}}').join(String(params[k]));
    }
  }
  return out;
}

function humanError(err, fallbackKey) {
  const m = String((err && err.message) || err || '');
  if (/not-authorized|not authorized|unauthorized|403/i.test(m)) return t('errors.not_authorized');
  if (/connection closed|not connected|socket/i.test(m)) return t('errors.connection_closed');
  if (/timed\s?out|ETIMEDOUT|ECONNRESET/i.test(m)) return t('errors.timeout');
  if (/restricted|not.*admin/i.test(m)) return t('errors.action_restricted');
  if (fallbackKey) return t(fallbackKey);
  return t('errors.temporarily_unavailable');
}

module.exports = {
  t,
  humanError,
  getLang,
  setLang,
  isSupported: (l) => normalize(l) !== null,
  availableLangs: () => SUPPORTED.slice(),
  _catalogs: () => { ensureLoaded(); return catalogs; }
};
