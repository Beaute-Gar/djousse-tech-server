'use strict';
/* Utilitaires HTTP partagés (aucune dépendance). */

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store'
};

function applySecurityHeaders(res) {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(key, value);
}

function sendJson(res, status, payload, extraHeaders) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  applySecurityHeaders(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(body));
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) res.setHeader(key, value);
  }
  res.statusCode = status;
  res.end(body);
}

function sendEmpty(res, status) {
  if (res.writableEnded) return;
  applySecurityHeaders(res);
  res.statusCode = status;
  res.end();
}

class HttpError extends Error {
  constructor(status, message, retryAfter) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const type = String(req.headers['content-type'] || '').toLowerCase();
    if (type && !type.includes('application/json')) {
      reject(new HttpError(415, 'Type de contenu non pris en charge (JSON attendu).'));
      return;
    }
    let size = 0;
    const chunks = [];
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        fail(new HttpError(413, 'Requête trop volumineuse.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (!size) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'Objet JSON attendu.'));
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'JSON invalide.'));
      }
    });

    req.on('error', () => fail(new HttpError(400, 'Lecture de la requête interrompue.')));
    req.on('aborted', () => fail(new HttpError(400, 'Requête interrompue.')));
  });
}

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'inconnu';
}

function normalizeOrigin(origin) {
  return String(origin || '').replace(/\/$/, '');
}

function cleanString(value, maxLength) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

module.exports = {
  HttpError,
  applySecurityHeaders,
  sendJson,
  sendEmpty,
  readBody,
  clientIp,
  normalizeOrigin,
  cleanString
};
