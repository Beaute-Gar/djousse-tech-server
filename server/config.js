'use strict';
/*
 * Configuration centrale du serveur (API de contrôle).
 * Toutes les valeurs viennent de l'environnement (.env ou variables du panel).
 */
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function int(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  if (min !== undefined && n < min) return min;
  if (max !== undefined && n > max) return max;
  return n;
}

function list(name, fallback) {
  const raw = process.env[name];
  if (!raw) return fallback;
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
}

/* Le panel Solare fournit le port alloué (SERVER_PORT). Repli explicite sur 26517. */
const PORT = int('SERVER_PORT', int('PORT', 26517, 1, 65535), 1, 65535);

const config = {
  root: ROOT,
  env: process.env.NODE_ENV || 'production',
  host: process.env.HOST || '0.0.0.0',
  port: PORT,

  dataDir: process.env.DATA_DIR || path.join(ROOT, 'storage'),
  logDir: process.env.LOG_DIR || path.join(ROOT, 'storage', 'server', 'logs'),

  /* Licence globale (code d'accès à l'application). Hachée en scrypt. */
  accessCode: process.env.ACCESS_CODE || '',
  accessCodeHash: process.env.ACCESS_CODE_HASH || '',

  /* Code admin : gestion des emplacements et rotation de la licence. */
  adminToken: process.env.ADMIN_TOKEN || '',

  /* Emplacements simultanés (1 vCPU partagé : rester modeste). */
  maxSlots: int('MAX_SLOTS', 4, 1, 40),

  /* Origines navigateur autorisées (WebView Capacitor). */
  allowedOrigins: list('ALLOWED_ORIGINS', [
    'capacitor://localhost',
    'https://localhost',
    'http://localhost'
  ]),

  trustProxy: process.env.TRUST_PROXY === '1',
  bodyLimit: int('BODY_LIMIT_BYTES', 32 * 1024, 1024, 1024 * 1024),
  logLevel: process.env.LOG_LEVEL || 'info',

  /* Taille maximale d'un lot de logs WebSocket (phase 3). */
  wsLogBuffer: int('WS_LOG_BUFFER', 200, 20, 2000)
};

function isConfigured() {
  return Boolean(config.accessCodeHash || config.accessCode);
}

module.exports = { config, isConfigured };
