'use strict';
const http = require('http');
const { Router } = require('./router');
const {
  sendJson,
  sendEmpty,
  readBody,
  clientIp,
  normalizeOrigin,
  HttpError
} = require('./util');
const { RateLimiter } = require('./limits');
const { hashToken, timingSafeEqual } = require('./auth');

function createApp(ctx) {
  const router = new Router();
  require('./routes/health')(router, ctx);
  require('./routes/access')(router, ctx);
  require('./routes/me')(router, ctx);
  require('./routes/admin')(router, ctx);

  const globalLimiter = new RateLimiter({ windowMs: 15 * 60 * 1000, max: 900 });
  const activationLimiter = new RateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
  const pairingLimiter = new RateLimiter({ windowMs: 15 * 60 * 1000, max: 12 });

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => fail(error, req, res));
  });

  function fail(error, req, res) {
    const status = error instanceof HttpError ? error.status : error.status || 500;
    if (status >= 500) {
      ctx.logger.error('http.error', {
        path: req.url,
        message: error && error.message,
        stack: error && error.stack ? String(error.stack).split('\n').slice(0, 4).join(' | ') : ''
      });
    }
    if (error && error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
    sendJson(res, status, {
      error: error && error.message ? error.message : 'Erreur interne.'
    });
  }

  async function handle(req, res) {
    const startedAt = Date.now();
    const url = new URL(req.url || '/', 'http://localhost');
    const pathname = url.pathname;
    const method = String(req.method || 'GET').toUpperCase();
    const ip = clientIp(req, ctx.config.trustProxy);

    /* ---------- CORS ---------- */
    const origin = req.headers.origin ? normalizeOrigin(req.headers.origin) : '';
    if (origin) {
      if (!ctx.config.allowedOrigins.includes(origin)) {
        sendJson(res, 403, { error: 'Origine non autorisée.' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-Requested-With');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (method === 'OPTIONS') {
      sendEmpty(res, 204);
      return;
    }

    /* ---------- limitation de débit ---------- */
    if (pathname !== '/health' && pathname !== '/') {
      const global = globalLimiter.check(ip);
      if (!global.ok) {
        const error = new HttpError(429, 'Trop de requêtes. Réessayez plus tard.');
        error.retryAfter = global.retryAfter;
        throw error;
      }
    }
    if (pathname.startsWith('/access/')) {
      const limited = activationLimiter.check(ip);
      if (!limited.ok) {
        const error = new HttpError(429, 'Trop de tentatives d’activation.');
        error.retryAfter = limited.retryAfter;
        throw error;
      }
    }
    if (pathname.includes('/pairing')) {
      const limited = pairingLimiter.check(ip);
      if (!limited.ok) {
        const error = new HttpError(429, 'Trop de demandes d’appairage.');
        error.retryAfter = limited.retryAfter;
        throw error;
      }
    }

    /* ---------- corps JSON ---------- */
    req.query = url.searchParams;
    req.body = {};
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      req.body = await readBody(req, ctx.config.bodyLimit);
    }

    /* ---------- authentification ---------- */
    const header = String(req.headers.authorization || '');
    const token = header.replace(/^Bearer\s+/i, '').trim();

    if (pathname.startsWith('/me')) {
      const slot = token ? ctx.store.findByTokenHash(hashToken(token)) : null;
      if (!slot || slot.revokedAt) {
        sendJson(res, 401, { error: 'Authentification requise.' });
        return;
      }
      const lastSeen = slot.lastSeenAt ? Date.parse(slot.lastSeenAt) : 0;
      if (!lastSeen || Date.now() - lastSeen > 60000) {
        ctx.store.touchSlot(slot.id, { lastSeenAt: new Date().toISOString() });
      }
      req.slot = slot;
    } else if (pathname.startsWith('/admin')) {
      if (!ctx.config.adminToken) {
        sendJson(res, 503, { error: 'Administration non configurée (ADMIN_TOKEN).' });
        return;
      }
      if (!token || !timingSafeEqual(token, ctx.config.adminToken)) {
        sendJson(res, 401, { error: 'Jeton administrateur invalide.' });
        return;
      }
    }

    /* ---------- routage ---------- */
    const route = router.match(method, pathname);
    if (!route) {
      sendJson(res, 404, { error: 'Introuvable.' });
      return;
    }
    req.params = route.params;
    await route.handler(req, res);

    if (pathname !== '/health') {
      ctx.logger.info('http.request', {
        method,
        path: pathname,
        status: res.statusCode,
        ms: Date.now() - startedAt,
        ip
      });
    }
  }

  return server;
}

module.exports = { createApp };
