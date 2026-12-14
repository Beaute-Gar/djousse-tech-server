'use strict';
/*
 * Point d'entrée serveur (MAIN_FILE=server/index.js ou index.js à la racine du pack).
 * Aucun moteur n'est démarré ici : uniquement l'API de contrôle.
 */
require('./env').load();

const fs = require('fs');
const path = require('path');

const { config } = require('./config');
const { createLogger } = require('./logger');
const { Store } = require('./store');
const { SessionManager } = require('./sessions/manager');
const { WebSocketHub } = require('./ws');
const { createApp } = require('./app');
const { hashToken, scryptHash } = require('./auth');

const VERSION = '1.0.0';

function resolveEngineDir(logger) {
  const candidates = [
    process.env.ENGINE_DIR,
    path.join(config.root, 'bot'),
    path.join(config.root, 'www', 'nodejs')
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(path.join(candidate, 'index.js'))) return path.resolve(candidate);
    } catch { /* continue */ }
  }
  logger.warn('engine.not_found', { candidates });
  return null;
}

function main() {
  const logger = createLogger({ dir: config.logDir, level: config.logLevel });
  const store = new Store({ dataDir: config.dataDir });

  /* Licence : le fichier storage/server/licence.json prime sur l'environnement. */
  if (!store.getLicenceHash() && config.accessCode) {
    const hash = scryptHash(config.accessCode);
    store.setLicenceHash(hash);
    logger.info('licence.initialised', { hash });
    console.log(`[licence] hash généré : ${hash}`);
  }
  if (!store.getLicenceHash() && !config.accessCodeHash) {
    logger.warn('licence.missing', { hint: 'Définir ACCESS_CODE (premier démarrage) ou ACCESS_CODE_HASH.' });
    console.warn('[licence] Aucun code configuré : /access/activate répondra 503.');
  }
  if (!config.adminToken) {
    logger.warn('admin.missing', { hint: 'Définir ADMIN_TOKEN pour /admin/*.' });
  }

  const engineDir = resolveEngineDir(logger);
  if (engineDir) logger.info('engine.resolved', { engineDir });

  const ctx = { config, logger, store, version: VERSION, manager: null, hub: null };

  const hub = new WebSocketHub({
    logger,
    resolveSlot(token) {
      const slot = store.findByTokenHash(hashToken(token));
      if (!slot || slot.revokedAt) return null;
      return slot;
    }
  });
  ctx.hub = hub;

  const manager = new SessionManager({
    config,
    logger,
    store,
    engineDir,
    onEvent(slotId, event) {
      hub.broadcast(slotId, event);
    }
  });
  ctx.manager = manager;

  const server = createApp(ctx);
  hub.attach(server);

  server.on('error', (error) => {
    logger.error('server.error', { message: error.message });
    console.error(`[server] ${error.message}`);
  });

  server.listen(config.port, config.host, () => {
    logger.info('server.listening', {
      host: config.host,
      port: config.port,
      pid: process.pid,
      node: process.version
    });
    console.log(`[server] DJOUSSE TECH API prête sur http://${config.host}:${config.port}`);
    console.log(`[server] santé : http://<ip>:${config.port}/health`);
    try {
      manager.bootstrap();
    } catch (error) {
      logger.error('engine.bootstrap_failed', { message: error.message });
    }
  });

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    logger.info('server.shutdown', { signal });
    try { hub.shutdown(); } catch { /* ignore */ }
    try { await manager.stopAll(); } catch { /* ignore */ }
    server.close(() => {
      logger.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('uncaughtException', (error) => {
    logger.error('process.uncaught', { message: error && error.message, stack: error && error.stack });
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('process.unhandled', { message: reason && reason.message ? reason.message : String(reason) });
  });
}

main();
