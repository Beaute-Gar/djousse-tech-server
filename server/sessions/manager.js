'use strict';
/*
 * SessionManager : un worker (thread) par emplacement utilisateur.
 * - démarrage à la demande ou au boot (sessions déjà présentes sur disque)
 * - redémarrage automatique en cas de crash
 * - journal par emplacement, diffusé au WebSocket du propriétaire
 */
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');

const LOG_RING = 400;

class SessionManager {
  constructor({ config, logger, store, engineDir, onEvent }) {
    this.config = config;
    this.logger = logger;
    this.store = store;
    this.engineDir = engineDir;
    this.onEvent = onEvent || (() => {});
    this.instances = new Map();
    this.logs = new Map();
    this.usedPorts = new Set();
    this.nextPort = 3101;
    this.stopping = false;
    this.watchdog = setInterval(() => this.tick(), 45000);
    this.watchdog.unref();
  }

  /* ---------- utilitaires ---------- */

  allocatePort() {
    for (let attempt = 0; attempt < 200; attempt++) {
      const port = this.nextPort;
      this.nextPort += 1;
      if (this.nextPort > 3399) this.nextPort = 3101;
      if (!this.usedPorts.has(port)) {
        this.usedPorts.add(port);
        return port;
      }
    }
    throw new Error('Aucun port interne disponible.');
  }

  dataDir(slotId) {
    return path.join(this.config.dataDir, 'users', slotId);
  }

  diskSessions(slotId) {
    try {
      return fs
        .readdirSync(path.join(this.dataDir(slotId), 'storage', 'sessions'), { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && /^\d{6,15}$/.test(entry.name))
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  pushLog(slotId, level, line) {
    const entry = { ts: new Date().toISOString(), level, line: String(line).slice(0, 4000) };
    const ring = this.logs.get(slotId) || [];
    ring.push(entry);
    if (ring.length > LOG_RING) ring.splice(0, ring.length - LOG_RING);
    this.logs.set(slotId, ring);
    this.onEvent(slotId, { type: 'log', data: entry });
  }

  /* ---------- cycle de vie ---------- */

  spawn(slotId) {
    if (this.instances.has(slotId)) return this.instances.get(slotId);
    const slot = this.store.getSlot(slotId);
    if (!slot) throw new Error('Emplacement introuvable.');
    if (slot.revokedAt) throw new Error('Emplacement révoqué.');

    const dataDir = this.dataDir(slotId);
    fs.mkdirSync(path.join(dataDir, 'storage'), { recursive: true });

    const pairingPort = this.allocatePort();
    const worker = new Worker(path.join(__dirname, '..', 'engine', 'worker.js'), {
      workerData: { slotId, engineDir: this.engineDir, dataDir, pairingPort }
    });

    const instance = {
      slotId,
      worker,
      dataDir,
      pairingPort,
      ready: false,
      startedAt: Date.now(),
      lastStatus: null,
      timeouts: 0,
      restarts: 0,
      lastRestartAt: 0,
      intentional: false,
      pending: new Map(),
      nextId: 0
    };
    this.instances.set(slotId, instance);

    worker.on('message', (message) => this.onMessage(instance, message));
    worker.on('error', (error) => {
      this.logger.error('engine.worker_error', { slot: slotId, message: error.message });
      this.pushLog(slotId, 'error', `[worker] ${error.message}`);
    });
    worker.on('exit', (code) => this.onExit(instance, code));

    this.logger.info('engine.spawn', { slot: slotId, pairingPort });
    this.pushLog(slotId, 'info', `[master] Démarrage du moteur (${path.basename(this.engineDir)})`);
    return instance;
  }

  onMessage(instance, message) {
    if (!message || typeof message !== 'object') return;

    if (message.type === 'log') {
      this.pushLog(instance.slotId, message.level || 'info', message.line);
      return;
    }
    if (message.type === 'ready') {
      instance.ready = true;
      this.logger.info('engine.ready', { slot: instance.slotId });
      this.pushLog(instance.slotId, 'info', '[master] Moteur prêt.');
      this.refresh(instance.slotId).catch(() => {});
      return;
    }
    if (message.type === 'fatal') {
      this.pushLog(instance.slotId, 'error', `[fatal] ${message.message}`);
      this.logger.error('engine.fatal', { slot: instance.slotId, message: message.message });
      return;
    }
    if (message.id) {
      const entry = instance.pending.get(message.id);
      if (!entry) return;
      instance.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.ok) entry.resolve(message.result);
      else {
        const error = new Error(message.error || 'Erreur du moteur.');
        if (message.status) error.status = message.status;
        entry.reject(error);
      }
    }
  }

  onExit(instance, code) {
    const slotId = instance.slotId;
    this.instances.delete(slotId);
    this.usedPorts.delete(instance.pairingPort);
    for (const [, entry] of instance.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Moteur arrêté.'));
    }
    instance.pending.clear();

    this.logger.warn('engine.exit', { slot: slotId, code, intentional: instance.intentional });
    if (instance.intentional || this.stopping) {
      this.onEvent(slotId, { type: 'status', data: { whatsapp: 'disconnected', engine: { running: false } } });
      return;
    }

    this.pushLog(slotId, 'error', `[master] Moteur arrêté (code ${code}), redémarrage…`);
    const now = Date.now();
    if (now - instance.lastRestartAt > 5 * 60 * 1000) instance.restarts = 0;
    instance.restarts += 1;
    instance.lastRestartAt = now;
    if (instance.restarts > 3) {
      this.pushLog(slotId, 'error', '[master] Trop de redémarrages, moteur suspendu.');
      this.onEvent(slotId, { type: 'status', data: { whatsapp: 'error', engine: { running: false } } });
      return;
    }
    setTimeout(() => {
      if (this.stopping || this.instances.has(slotId)) return;
      try {
        const slot = this.store.getSlot(slotId);
        if (slot && !slot.revokedAt) this.spawn(slotId);
      } catch (error) {
        this.logger.error('engine.restart_failed', { slot: slotId, message: error.message });
      }
    }, 2000 * instance.restarts).unref();
  }

  ensure(slotId) {
    return this.instances.get(slotId) || this.spawn(slotId);
  }

  request(slotId, type, payload, timeoutMs) {
    const instance = this.ensure(slotId);
    return new Promise((resolve, reject) => {
      const id = ++instance.nextId;
      const timer = setTimeout(() => {
        instance.pending.delete(id);
        reject(new Error(`Délai dépassé (${type}).`));
      }, timeoutMs || 20000);
      timer.unref();
      instance.pending.set(id, { resolve, reject, timer });
      try {
        instance.worker.postMessage({ id, type, payload: payload || {} });
      } catch (error) {
        clearTimeout(timer);
        instance.pending.delete(id);
        reject(error);
      }
    });
  }

  async refresh(slotId) {
    const result = await this.request(slotId, 'status', {}, 15000);
    const instance = this.instances.get(slotId);
    if (instance) {
      instance.lastStatus = result;
      instance.timeouts = 0;
    }
    this.store.touchSlot(slotId, { whatsapp: result.whatsapp || 'disconnected' });
    this.onEvent(slotId, { type: 'status', data: this.status(slotId) });
    return result;
  }

  status(slotId) {
    const instance = this.instances.get(slotId);
    if (!instance) {
      return {
        whatsapp: 'disconnected',
        sessions: this.diskSessions(slotId).map((number) => ({ number, connected: false, open: false })),
        engine: { running: false, ready: false }
      };
    }
    const cached = instance.lastStatus || {};
    return {
      whatsapp: cached.whatsapp || (instance.ready ? 'connecting' : 'starting'),
      sessions: cached.sessions || [],
      disk: cached.disk || this.diskSessions(slotId),
      commandsTotal: cached.commandsTotal != null ? cached.commandsTotal : null,
      groups: cached.groups || { total: 0, authorized: 0, ignored: 0 },
      botMode: cached.botMode || 'public',
      engine: {
        running: true,
        ready: instance.ready,
        uptime: Math.round((Date.now() - instance.startedAt) / 1000),
        restarts: instance.restarts,
        pairingPort: instance.pairingPort
      }
    };
  }

  async pair(slotId, number) {
    const digits = String(number || '').replace(/\D/g, '');
    if (!/^\d{6,15}$/.test(digits)) {
      const error = new Error('Numéro invalide.');
      error.status = 400;
      throw error;
    }
    const result = await this.request(slotId, 'pair', { number: digits }, 60000);
    this.pushLog(slotId, 'info', `[pair] Code demandé pour ${digits}`);
    this.refresh(slotId).catch(() => {});
    return result;
  }

  async disconnect(slotId, number) {
    const digits = String(number || '').replace(/\D/g, '');
    const result = await this.request(slotId, 'disconnect', { number: digits }, 20000);
    this.refresh(slotId).catch(() => {});
    return result;
  }

  async groups(slotId, payload) {
    try {
      return await this.request(slotId, 'groups', payload || {}, 25000);
    } catch {
      return { groups: [], summary: { total: 0, authorized: 0, ignored: 0 } };
    }
  }

  async setGroup(slotId, jid, enabled) {
    return this.request(slotId, 'setgroup', { jid, enabled: Boolean(enabled) }, 15000);
  }

  async groupDetail(slotId, jid) {
    return this.request(slotId, 'groupdetail', { jid }, 15000);
  }

  async groupSetting(slotId, jid, setting) {
    return this.request(slotId, 'groupsetting', { jid, setting }, 20000);
  }

  async protections(slotId, jid) {
    try {
      return await this.request(slotId, 'protections', { jid }, 15000);
    } catch {
      return { protections: [] };
    }
  }

  async setProtection(slotId, jid, key, enabled) {
    return this.request(slotId, 'setprotection', { jid, key, enabled: Boolean(enabled) }, 15000);
  }

  async groupProfileApply(slotId, jid, profile) {
    return this.request(slotId, 'groupprofile', { jid, profile }, 15000);
  }

  async setReaction(slotId, jid, action, enabled) {
    return this.request(slotId, 'setreaction', { jid, action, enabled: Boolean(enabled) }, 15000);
  }

  async groupWord(slotId, jid, word, op) {
    return this.request(slotId, 'groupword', { jid, word, op: String(op || '') }, 15000);
  }

  async groupWarn(slotId, jid, user, op) {
    return this.request(slotId, 'groupwarn', { jid, user, op: String(op || '') }, 15000);
  }

  async setWarnLimit(slotId, jid, limit) {
    return this.request(slotId, 'warnlimit', { jid, limit }, 15000);
  }

  async groupBlacklist(slotId, jid, value, op) {
    return this.request(slotId, 'groupblacklist', { jid, value, op: String(op || '') }, 15000);
  }

  async stop(slotId) {
    const instance = this.instances.get(slotId);
    if (!instance) return false;
    instance.intentional = true;
    try {
      await this.request(slotId, 'stop', {}, 3000).catch(() => {});
    } catch { /* ignore */ }
    try {
      await instance.worker.terminate();
    } catch { /* ignore */ }
    return true;
  }

  async stopAll() {
    this.stopping = true;
    clearInterval(this.watchdog);
    for (const slotId of [...this.instances.keys()]) {
      await this.stop(slotId).catch(() => {});
    }
  }

  tick() {
    if (this.stopping) return;
    for (const [slotId, instance] of [...this.instances]) {
      if (!instance.ready) continue;
      this.request(slotId, 'status', {}, 12000)
        .then((result) => {
          instance.lastStatus = result;
          instance.timeouts = 0;
          this.store.touchSlot(slotId, { whatsapp: result.whatsapp || 'disconnected' });
        })
        .catch(() => {
          instance.timeouts += 1;
          if (instance.timeouts >= 2) {
            this.pushLog(slotId, 'error', '[master] Moteur muet, redémarrage.');
            this.stop(slotId).catch(() => {});
            instance.intentional = false;
            setTimeout(() => {
              if (!this.stopping) this.spawn(slotId);
            }, 1500).unref();
          }
        });
    }
  }

  /* Démarre les emplacements qui ont déjà des sessions sur disque. */
  bootstrap() {
    const slots = this.store.activeSlots();
    for (const slot of slots) {
      const sessions = this.diskSessions(slot.id);
      if (!sessions.length) continue;
      try {
        this.spawn(slot.id);
        this.logger.info('engine.bootstrap', { slot: slot.id, sessions: sessions.length });
      } catch (error) {
        this.logger.error('engine.bootstrap_failed', { slot: slot.id, message: error.message });
      }
    }
    return slots.length;
  }

  logsFor(slotId, limit) {
    const ring = this.logs.get(slotId) || [];
    const max = Math.min(Math.max(Number(limit) || 200, 1), LOG_RING);
    return ring.slice(-max);
  }

  summary() {
    return [...this.instances.values()].map((instance) => ({
      slotId: instance.slotId,
      ready: instance.ready,
      uptime: Math.round((Date.now() - instance.startedAt) / 1000),
      whatsapp: (instance.lastStatus && instance.lastStatus.whatsapp) || 'starting',
      restarts: instance.restarts
    }));
  }
}

module.exports = { SessionManager };
