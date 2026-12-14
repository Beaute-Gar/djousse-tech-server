'use strict';

/**
 * style.js — DJOUSSE TECH EVOLUTION
 * Style unique :
 * ╭━━━〔  DJOUSSE TECH 〕━━━┈⊷
 * ┃
 * ┃  ✦ TITRE
 * ┃  ❍━━━━━━━━━━━━━━━━
 * ┃
 * ┃  ⪼ Contenu...
 * ┃
 * ╰━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷
 *
 * > *ᴘᴏᴡᴇʀᴇᴅ ʙʏ DJOUSSE TECH ᴍᴅ*
 */

const i18n = require('../lib/i18n');

const MATH_MAP = {};

const buildMathRange = (start, chars) => {
  [...chars].forEach((c, i) => {
    MATH_MAP[c] = String.fromCodePoint(start + i);
  });
};

buildMathRange(0x1D670, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
buildMathRange(0x1D68A, 'abcdefghijklmnopqrstuvwxyz');
buildMathRange(0x1D7F6, '0123456789');

function toUnicode(str) {
  return String(str).replace(/[A-Za-z0-9]/g, ch => MATH_MAP[ch] || ch);
}

/* ─────────────── LARGEUR VISUELLE ─────────────── */

function dispWidth(str) {
  let width = 0;
  for (const ch of String(str)) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0x1F000 && code <= 0x1FAFF) ||
      (code >= 0x2600 && code <= 0x27BF) ||
      (code >= 0x2B00 && code <= 0x2BFF) ||
      (code >= 0xFE00 && code <= 0xFE0F)
    ) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

/* ─────────────── WORD-WRAP ─────────────── */

function wrapText(text, maxWidth = 32) {
  const source = String(text ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (!source) return [''];

  const words = source.split(/\s+/);
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (dispWidth(candidate) > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/* ─────────────── IDENTITÉ VISUELLE ─────────────── */

const frameHeader = title => `╭━━━〔  DJOUSSE TECH 〕━━━┈⊷\n┃\n┃  ${toUnicode(title).toUpperCase()}\n┃  ❍━━━━━━━━━━━━━━━━`;
const frameFooter = () => `┃\n╰━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷\n\n> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ DJOUSSE TECH ᴍᴅ*`;

const FRAME_MIN = 21;  // largeur interieure minimale
const FRAME_MAX = 26;  // largeur interieure maximale : le cadre reste compact
const FRAME_TEXT = FRAME_MAX - 2; // texte utile (prefixe "⪼ " compris)

function truncateWidth(text, max) {
  let out = '';
  for (const ch of String(text)) {
    if (dispWidth(out + ch) > max - 1) return out + '…';
    out += ch;
  }
  return out;
}

const buildFrame = (title, lines) => {
  const body = [];
  for (const line of lines) {
    if (line === '' || line === undefined || line === null) {
      body.push('');
    } else if (String(line).startsWith('⪼')) {
      const clean = String(line).replace(/^[⪼]+\s*/, '');
      body.push(`⪼ ${clean}`);
    } else if (String(line).startsWith('•')) {
      body.push(String(line));
    } else if (String(line).startsWith('│✦') || String(line).startsWith('│')) {
      body.push(String(line).replace(/^[│✦]+\s*/, ''));
    } else {
      body.push(String(line));
    }
  }

  // Largeur ajustee au contenu mais plafonnee : le texte peut etre long,
  // le cadre non (il reste lisible sur WhatsApp).
  let titleText = toUnicode(title || 'INFORMATIONS').toUpperCase();
  let inner = Math.max(dispWidth(titleText), 12);
  for (const line of body) inner = Math.max(inner, Math.min(dispWidth(line), FRAME_MAX));
  inner = Math.max(FRAME_MIN, Math.min(FRAME_MAX, inner));
  if (dispWidth(titleText) > inner) titleText = truncateWidth(titleText, inner);

  // Toute ligne plus large que le cadre est repliee a l'interieur.
  const fitted = [];
  for (const line of body) {
    if (line === '' || dispWidth(line) <= inner) { fitted.push(line); continue; }
    for (const chunk of wrapText(line, inner)) fitted.push(chunk);
  }

  const total = inner + 2; // "┃ " + contenu

  const brand = '〔  DJOUSSE TECH 〕';
  const fill = Math.max(2, total - 1 - dispWidth(brand) - 2); // ╭ + marque + ┈⊷
  const left = Math.ceil(fill / 2);
  const right = fill - left;

  const out = [
    `╭${'━'.repeat(left)}${brand}${'━'.repeat(right)}┈⊷`,
    `┃ ${titleText}`,
    `┃ ❍${'━'.repeat(Math.max(4, Math.min(inner - 2, dispWidth(titleText))))}`
  ];
  for (const line of fitted) out.push(line === '' ? '┃' : `┃ ${line}`);
  out.push(`╰${'━'.repeat(Math.max(4, total - 3))}┈⊷`);
  out.push('');
  const signatureLong = '> *ᴘᴏᴡᴇʀᴇᴅ ʙʏ DJOUSSE TECH ᴍᴅ*';
  const signatureShort = '> *DJOUSSE TECH MD*';
  out.push(dispWidth(signatureLong) <= total ? signatureLong : signatureShort);
  return out.join('\n');
};

const listHeader = title => `╭『 ${toUnicode(title)} 』`;
const listItem = (n, label) => `┊${String(n).padStart(2)} ⟩⟩ ${label}`;
const bullet = (label, value) => `⪼ ${toUnicode(label)}${value === undefined ? '' : `: ${value}`}`;
const row = text => `${text}`;
const blank = () => '';
const title = text => `${text}`;
const note = text => `${text}`;

/* ─────────────── COULEURS TERMINAL ─────────────── */

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[96m',
  blue: '\x1b[94m',
  green: '\x1b[92m',
  yellow: '\x1b[93m',
  red: '\x1b[91m',
  white: '\x1b[97m',
  magenta: '\x1b[95m',
  gray: '\x1b[90m'
};

function supportsColor() {
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR === '0') return false;
  if (process.env.FORCE_COLOR) return true;
  return Boolean(
    process.stdout &&
    process.stdout.isTTY &&
    process.env.TERM !== 'dumb'
  );
}

const paint = (text, color) =>
  supportsColor() ? `${color}${text}${ANSI.reset}` : String(text);

const cyan = text => paint(text, ANSI.cyan);
const green = text => paint(text, ANSI.green);
const yellow = text => paint(text, ANSI.yellow);
const red = text => paint(text, ANSI.red);
const gray = text => paint(text, ANSI.gray);
const white = text => paint(text, ANSI.white);
const bold = text => paint(text, ANSI.bold);
const magenta = text => paint(text, ANSI.magenta);

/* ─────────────── CADRES AU STYLE UNIQUE ─────────────── */

const box = (heading, rows = []) => {
  const body = [];
  for (const r of rows) {
    if (!r) {
      body.push('');
      continue;
    }
    const wrapped = wrapText(r, FRAME_TEXT);
    wrapped.forEach((line, i) => {
      body.push(i === 0 ? `⪼ ${line}` : line);
    });
  }
  return buildFrame(heading, body);
};

const banner = (text) =>
  buildFrame('BANNIERE', [`⪼ ${String(text ?? '').replace(/[\r\n\t]+/g, ' ')}`]);

const BOX_W = 48;
const boxTop = () => frameHeader('SYSTEM');
const boxRule = () => '';
const boxBottom = () => frameFooter();
const boxRow = text => `⪼ ${String(text ?? '').replace(/[\r\n\t]+/g, ' ')}`;

/* ─────────────── TABLEAU DE BORD AU DÉMARRAGE ─────────────── */

function renderStartupDashboard(status = {}) {
  const statusValue = (value, fallback = 'INCONNU') =>
    value === undefined || value === null || value === ''
      ? fallback
      : String(value);

  const connection = statusValue(status.connection);
  const ai = statusValue(status.ai);
  const lastError = statusValue(status.lastError, 'aucune');

  const rows = [
    'DJOUSSE TECH EVOLUTION',
    `Connexion : ${connection}`,
    `Intelligence IA : ${ai}`,
    `Derniere erreur : ${lastError}`
  ];

  return buildFrame('DJOUSSE TECH | SYSTEM CONSOLE', rows);
}

/* ─────────────── AFFICHAGE DES CATÉGORIES ─────────────── */

const catBox = (emoji, label, count) => {
  const inner = `  ${emoji}  ${toUnicode(label)}  ⟨ ${count} ⟩`;
  const bar = '━'.repeat(Math.max(dispWidth(inner), 6));
  return `┏${bar}┓\n┃${inner}\n┗${bar}┛`;
};

const numItem = (n, cmd) => `┊ ${toUnicode(String(n).padStart(2, '0'))} ⟩ .${cmd}`;
const backBox = label => buildFrame('RETOUR', [label]);

const signature = () => 'MULTI-DEVICE WHATSAPP BOT\nMADE BY DJOUSSE TECH';
const signatureBox = () => buildFrame('SIGNATURE', signature().split('\n'));

/* ─────────────── MESSAGES DU BOT ─────────────── */

// Messages ordinaires : texte simple, court et leger, sans cadre.
const plainLines = (lines) => (Array.isArray(lines) ? lines : [lines])
  .map((l) => String(l == null ? '' : l).trim())
  .filter(Boolean);

const markFirst = (mark, lines) => {
  const body = plainLines(lines);
  if (!body.length) return '';
  const first = body[0];
  body[0] = /^(?:✅|❌|⚠️|ℹ️|⏳|🛡️|✔️|👋|🎉)/u.test(first) ? first : `${mark} ${first}`;
  return body.join('\n');
};

const renderInfo = lines => markFirst('ℹ️', lines);
const renderSuccess = lines => markFirst('✅', lines);
const renderError = lines => markFirst('❌', lines);
const renderSaisie = hint => markFirst('⚠️', [hint]);
// Compatibilite : les appels historiques ne sont plus encadres.
const renderNotice = (heading, lines) => markFirst('ℹ️', lines);

function renderOutgoingText(value) {
  // Plus d'encadrement automatique : le texte part tel quel, sans cadre.
  return value;
}

const two = n => String(n).padStart(2, '0');
function nowTime() {
  const date = new Date();
  return `${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}
function nowDate() {
  const date = new Date();
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/* Reponses courtes localisees (symboles ✅ ❌ ⚠️ ℹ️) — catalogues src/locales/*.json */
const tSuccess = (key, params) => i18n.t(key, params);
const tError = (key, params) => i18n.t(key, params);
const tWarn = (key, params) => i18n.t(key, params);
const tInfo = (key, params) => i18n.t(key, params);
const tErrorFrom = (err, fallbackKey) => i18n.humanError(err, fallbackKey);

module.exports = {
  toUnicode,
  frameHeader,
  frameFooter,
  buildFrame,
  listHeader,
  listItem,
  bullet,
  row,
  blank,
  title,
  note,
  box,
  banner,
  renderStartupDashboard,
  boxTop,
  boxRule,
  boxBottom,
  boxRow,
  BOX_W,
  catBox,
  numItem,
  dispWidth,
  wrapText,
  backBox,
  signatureBox,
  signature,
  renderInfo,
  renderSuccess,
  renderError,
  renderSaisie,
  renderOutgoingText,
  tSuccess,
  tError,
  tWarn,
  tInfo,
  tErrorFrom,
  two,
  nowTime,
  nowDate
};
