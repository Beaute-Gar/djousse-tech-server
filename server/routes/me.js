'use strict';
const { sendJson, HttpError, cleanString } = require('../util');

module.exports = function register(router, ctx) {
  router.get('/me', (req, res) => {
    const status = ctx.manager.status(req.slot.id);
    sendJson(res, 200, {
      ok: true,
      ...ctx.store.publicSlot(req.slot),
      whatsapp: status.whatsapp,
      sessions: status.sessions,
      engine: status.engine
    });
  });

  router.get('/me/status', (req, res) => {
    const status = ctx.manager.status(req.slot.id);
    sendJson(res, 200, { ok: true, ...status });
  });

  router.get('/me/stats', (req, res) => {
    const status = ctx.manager.status(req.slot.id);
    const memory = process.memoryUsage();
    sendJson(res, 200, {
      ok: true,
      uptime: Math.round(process.uptime()),
      memory: { rss: memory.rss, heapUsed: memory.heapUsed },
      whatsapp: status.whatsapp,
      sessions: status.sessions.length,
      commandsTotal: status.commandsTotal,
      groups: status.groups,
      node: process.version,
      engine: status.engine,
      slots: ctx.store.activeSlots().length,
      botMode: status.botMode || 'public'
    });
  });

  router.get('/me/logs', (req, res) => {
    const limit = req.query.get('limit');
    sendJson(res, 200, { ok: true, logs: ctx.manager.logsFor(req.slot.id, limit) });
  });

  router.get('/me/config', (req, res) => {
    sendJson(res, 200, { ok: true, config: ctx.store.readUserConfig(req.slot.id) });
  });

  router.put('/me/config', async (req, res) => {
    const patch = req.body && req.body.config ? req.body.config : req.body;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new HttpError(400, 'Configuration invalide.');
    }
    const config = ctx.store.writeUserConfig(req.slot.id, patch);
    // appliquer au moteur (mode/prefix) si possible
    try {
      if (patch.botMode || patch.mode) {
        const mode = String(patch.botMode || patch.mode).toLowerCase() === 'self' ? 'self' : 'public';
        await ctx.manager.request(req.slot.id, 'setmode', { mode }, 10000).catch(() => null);
      }
      if (typeof patch.prefix === 'string' && patch.prefix.trim()) {
        await ctx.manager.request(req.slot.id, 'setprefix', { prefix: patch.prefix.trim() }, 10000).catch(() => null);
      }
      ctx.manager.refresh(req.slot.id).catch(() => {});
    } catch {}
    ctx.logger.info('me.config_updated', { slot: req.slot.id, keys: Object.keys(patch).length });
    sendJson(res, 200, { ok: true, config });
  });

  router.get('/me/sessions', (req, res) => {
    const status = ctx.manager.status(req.slot.id);
    sendJson(res, 200, { ok: true, sessions: status.sessions, disk: status.disk || [] });
  });

  router.post('/me/bot/:action', async (req, res) => {
    const action = String(req.params.action || '').toLowerCase();
    if (!['start', 'stop', 'restart'].includes(action)) {
      throw new HttpError(400, 'Action inconnue.');
    }
    if (action === 'stop') {
      await ctx.manager.stop(req.slot.id);
      sendJson(res, 200, { ok: true, action, running: false });
      return;
    }
    if (action === 'restart') await ctx.manager.stop(req.slot.id).catch(() => {});
    ctx.manager.ensure(req.slot.id);
    ctx.manager.refresh(req.slot.id).catch(() => {});
    sendJson(res, 200, { ok: true, action, running: true });
  });

  router.post('/me/whatsapp/pairing', async (req, res) => {
    const number = cleanString(req.body && (req.body.number || req.body.phone), 20);
    if (!/^\d{6,15}$/.test(String(number).replace(/\D/g, ''))) {
      throw new HttpError(400, 'Numéro invalide.');
    }
    const result = await ctx.manager.pair(req.slot.id, number);
    if (result && result.code) {
      ctx.store.touchSlot(req.slot.id, { pairing: { code: result.code, number, at: new Date().toISOString() } });
    }
    sendJson(res, 200, { ok: true, code: result.code, number: result.number });
  });

  router.post('/me/whatsapp/disconnect', async (req, res) => {
    const number = cleanString(req.body && req.body.number, 20);
    const result = await ctx.manager.disconnect(req.slot.id, number);
    ctx.store.touchSlot(req.slot.id, { pairing: null });
    sendJson(res, 200, { ok: true, ...result });
  });

  router.get('/me/groups', async (req, res) => {
    const sync = req.query.get('sync') === '1';
    const result = await ctx.manager.groups(req.slot.id, { sync });
    sendJson(res, 200, {
      ok: true,
      groups: result.groups || [],
      summary: result.summary || null
    });
  });

  router.post('/me/groups/set', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    if (!jid) throw new HttpError(400, 'Groupe invalide.');
    const result = await ctx.manager.setGroup(req.slot.id, jid, Boolean(req.body && req.body.enabled));
    sendJson(res, 200, { ok: true, ...result });
  });

  router.post('/me/groups/detail', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    if (!jid) throw new HttpError(400, 'Groupe invalide.');
    const detail = await ctx.manager.groupDetail(req.slot.id, jid);
    sendJson(res, 200, detail || { ok: false, error: 'Détails indisponibles.' });
  });

  router.post('/me/groups/setting', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    const setting = cleanString(req.body && req.body.setting, 30);
    if (!jid || !setting) throw new HttpError(400, 'Réglage invalide.');
    const result = await ctx.manager.groupSetting(req.slot.id, jid, setting);
    sendJson(res, 200, { ok: true, ...result });
  });

  router.get('/me/protections', async (req, res) => {
    const jid = cleanString(req.query.get('jid'), 200);
    const result = await ctx.manager.protections(req.slot.id, jid);
    sendJson(res, 200, { ok: true, protections: result.protections || [] });
  });

  router.put('/me/protections', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    const key = cleanString(req.body && req.body.key, 60);
    if (!jid || !key) throw new HttpError(400, 'Protection invalide.');
    const result = await ctx.manager.setProtection(req.slot.id, jid, key, Boolean(req.body && req.body.enabled));
    sendJson(res, 200, { ok: true, ...result });
  });

  router.post('/me/groups/profile', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    const profile = cleanString(req.body && req.body.profile, 30).toLowerCase();
    if (!jid || !['maximal', 'standard', 'minimal'].includes(profile)) throw new HttpError(400, 'Profil invalide.');
    const result = await ctx.manager.groupProfileApply(req.slot.id, jid, profile);
    sendJson(res, 200, { ok: true, ...result });
  });

  router.put('/me/groups/reaction', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    const action = cleanString(req.body && req.body.action, 40);
    if (!jid || !action) throw new HttpError(400, 'Réaction invalide.');
    const result = await ctx.manager.setReaction(req.slot.id, jid, action, Boolean(req.body && req.body.enabled));
    sendJson(res, 200, { ok: true, ...result });
  });

  router.post('/me/groups/word', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    const word = cleanString(req.body && req.body.word, 100);
    const op = cleanString(req.body && req.body.op, 10) === 'remove' ? 'remove' : 'add';
    if (!jid || !word) throw new HttpError(400, 'Mot invalide.');
    const result = await ctx.manager.groupWord(req.slot.id, jid, word, op);
    sendJson(res, 200, { ok: true, ...result });
  });

  router.post('/me/groups/warn', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    const user = cleanString(req.body && req.body.user, 100);
    const op = cleanString(req.body && req.body.op, 10) === 'reset' ? 'reset' : 'add';
    if (!jid) throw new HttpError(400, 'Groupe invalide.');
    const result = await ctx.manager.groupWarn(req.slot.id, jid, user, op);
    sendJson(res, 200, { ok: true, ...result });
  });

  router.post('/me/groups/warnlimit', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    if (!jid) throw new HttpError(400, 'Groupe invalide.');
    const result = await ctx.manager.setWarnLimit(req.slot.id, jid, req.body && req.body.limit);
    sendJson(res, 200, { ok: true, ...result });
  });

  router.post('/me/groups/blacklist', async (req, res) => {
    const jid = cleanString(req.body && req.body.jid, 200);
    const value = cleanString(req.body && (req.body.value || req.body.number), 100);
    const op = cleanString(req.body && req.body.op, 10) === 'remove' ? 'remove' : 'add';
    if (!jid || !value) throw new HttpError(400, 'Entrée invalide.');
    const result = await ctx.manager.groupBlacklist(req.slot.id, jid, value, op);
    sendJson(res, 200, { ok: true, ...result });
  });

  router.get('/me/events', (req, res) => {
    sendJson(res, 200, { ok: true, events: [] });
  });

  /* Repli générique : l'interface reste silencieuse, rien ne casse. */
    router.get('/me/modules', async (req, res) => {
    try {
      const result = await ctx.manager.request(req.slot.id, 'modules', {}, 15000).catch(() => null);
      if (result && (result.modules || result.categories)) return sendJson(res, 200, { ok: true, ...result });
    } catch {}
    const status = ctx.manager.status(req.slot.id);
    sendJson(res, 200, { ok: true, modules: [], categories: [], commandsTotal: status.commandsTotal || 0 });
  });

  router.get('/me/automations', async (req, res) => {
    try {
      const result = await ctx.manager.request(req.slot.id, 'automations', {}, 15000).catch(() => null);
      if (result && (result.settings || result.mode)) return sendJson(res, 200, { ok: true, ...result });
    } catch {}
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    sendJson(res, 200, { ok: true, mode: 'public', prefix: '.', settings: [], statusReaction: 'random', nightSchedules: [], groupWelcomeCount: 0, groupGoodbyeCount: 0, totalGroups: 0, automations: cfg.automations || [] });
  });
  router.post('/me/automations', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    cfg.automations = req.body && (req.body.automations || req.body.items) || cfg.automations || [];
    ctx.store.writeUserConfig(req.slot.id, cfg);
    sendJson(res, 200, { ok: true, automations: cfg.automations });
  });

  router.post('/me/automations/setting', async (req, res) => {
    const key = cleanString(req.body && req.body.key, 80);
    if (!key) throw new HttpError(400, 'Paramètre invalide.');
    const result = await ctx.manager.request(req.slot.id, 'automation_setting', { key, enabled: Boolean(req.body && req.body.enabled) }, 15000).catch(() => null);
    if (result) return sendJson(res, 200, { ok: true, ...result });
    // fallback: store in config
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    cfg.settings = cfg.settings || {}; cfg.settings[key] = Boolean(req.body && req.body.enabled);
    ctx.store.writeUserConfig(req.slot.id, cfg);
    sendJson(res, 200, { ok: true, key, enabled: Boolean(req.body && req.body.enabled) });
  });

  router.post('/me/automations/action', async (req, res) => {
    const result = await ctx.manager.request(req.slot.id, 'automation_action', req.body || {}, 15000).catch(() => null);
    if (result) return sendJson(res, 200, { ok: true, ...result });
    sendJson(res, 200, { ok: false, error: 'Action non disponible sur le serveur.' });
  });

  router.get('/me/extensions', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    sendJson(res, 200, { ok: true, extensions: cfg.extensions || [], items: cfg.extensions || [] });
  });
  router.post('/me/extensions', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    cfg.extensions = req.body && (req.body.extensions || req.body.items) || cfg.extensions || [];
    ctx.store.writeUserConfig(req.slot.id, cfg);
    sendJson(res, 200, { ok: true, extensions: cfg.extensions });
  });

  router.get('/me/communities', async (req, res) => {
    try {
      const result = await ctx.manager.request(req.slot.id, 'communities', {}, 20000).catch(() => null);
      if (result) return sendJson(res, 200, { ok: true, ...result });
    } catch {}
    sendJson(res, 200, { ok: true, communities: [], items: [] });
  });
  router.get('/me/channels', async (req, res) => {
    try {
      const result = await ctx.manager.request(req.slot.id, 'channels', {}, 20000).catch(() => null);
      if (result) return sendJson(res, 200, { ok: true, ...result });
    } catch {}
    sendJson(res, 200, { ok: true, channels: [], items: [] });
  });
  router.post('/me/channels/action', async (req, res) => {
    const result = await ctx.manager.request(req.slot.id, 'channel_action', req.body || {}, 20000);
    sendJson(res, 200, result || { ok: false, error: 'Action impossible.' });
  });
  router.post('/me/command/exec', async (req, res) => {
    const result = await ctx.manager.request(req.slot.id, 'command_exec', req.body || {}, 45000);
    sendJson(res, 200, result || { ok: false, error: 'Réponse vide.' });
  });

  router.get('/me/premium', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    sendJson(res, 200, { ok: true, premium: cfg.premium || { plan: 'FREE', active: false } });
  });
  router.post('/me/premium', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    cfg.premium = { ...(cfg.premium || {}), ...(req.body || {}) };
    ctx.store.writeUserConfig(req.slot.id, cfg);
    sendJson(res, 200, { ok: true, premium: cfg.premium });
  });

  router.get('/me/rights', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    sendJson(res, 200, { ok: true, rights: cfg.rights || { role: 'owner', admin: true } });
  });

  router.get('/me/profile', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    sendJson(res, 200, { ok: true, profile: cfg.profile || { name: req.slot.name || 'Utilisateur', plan: 'FREE' } });
  });
  router.post('/me/profile', (req, res) => {
    const cfg = ctx.store.readUserConfig(req.slot.id) || {};
    cfg.profile = { ...(cfg.profile || {}), ...(req.body || {}) };
    ctx.store.writeUserConfig(req.slot.id, cfg);
    sendJson(res, 200, { ok: true, profile: cfg.profile });
  });

  router.get('/me/storage', (req, res) => {
    sendJson(res, 200, { ok: true, storage: { server: true, used: 0, total: 0, free: 0 } });
  });
  router.post('/me/storage/clear', (req, res) => {
    sendJson(res, 200, { ok: true, cleared: true, server: true });
  });

  /* Repli générique : l'interface reste silencieuse, rien ne casse. */
router.post('/me/event', (req, res) => {
    const name = cleanString(req.body && req.body.name, 80);
    ctx.logger.debug('me.event_unmapped', { slot: req.slot.id, name });
    sendJson(res, 200, {
      ok: false,
      name,
      error: 'Événement non implémenté sur le serveur pour le moment.'
    });
  });
};
