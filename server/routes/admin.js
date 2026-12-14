'use strict';
const { sendJson, HttpError, cleanString } = require('../util');
const { scryptHash } = require('../auth');

module.exports = function register(router, ctx) {
  router.get('/admin/slots', (req, res) => {
    const slots = ctx.store.slots().map((slot) => ({
      ...ctx.store.publicSlot(slot),
      running: ctx.manager.instances.has(slot.id),
      sessions: ctx.manager.diskSessions(slot.id).length
    }));
    sendJson(res, 200, { ok: true, slots });
  });

  router.post('/admin/slots', (req, res) => {
    const name = cleanString(req.body && req.body.name, 60) || 'Emplacement admin';
    const { slot, token } = ctx.store.createSlot({ name });
    ctx.logger.info('admin.slot_created', { slot: slot.id });
    sendJson(res, 201, { ok: true, slotId: slot.id, token, name: slot.name });
  });

  router.post('/admin/slots/:id/revoke', async (req, res) => {
    const slot = ctx.store.getSlot(req.params.id);
    if (!slot) throw new HttpError(404, 'Emplacement introuvable.');
    ctx.store.revokeSlot(slot.id);
    await ctx.manager.stop(slot.id).catch(() => {});
    ctx.logger.info('admin.slot_revoked', { slot: slot.id });
    sendJson(res, 200, { ok: true, slotId: slot.id, revoked: true });
  });

  router.delete('/admin/slots/:id', async (req, res) => {
    const slot = ctx.store.getSlot(req.params.id);
    if (!slot) throw new HttpError(404, 'Emplacement introuvable.');
    await ctx.manager.stop(slot.id).catch(() => {});
    ctx.store.removeSlot(slot.id);
    ctx.logger.info('admin.slot_deleted', { slot: slot.id });
    sendJson(res, 200, { ok: true, slotId: slot.id, deleted: true });
  });

  router.post('/admin/licence', (req, res) => {
    const code = cleanString(req.body && req.body.code, 300);
    if (!code || code.length < 4) throw new HttpError(400, 'Code trop court (4 caractères minimum).');
    const hash = scryptHash(code);
    ctx.store.setLicenceHash(hash);
    ctx.logger.info('admin.licence_rotated', {});
    sendJson(res, 200, { ok: true, updated: true, hash });
  });

  router.get('/admin/stats', (req, res) => {
    const memory = process.memoryUsage();
    const slots = ctx.store.slots();
    sendJson(res, 200, {
      ok: true,
      uptime: Math.round(process.uptime()),
      memory: { rss: memory.rss, heapUsed: memory.heapUsed, external: memory.external },
      slots: {
        total: slots.length,
        active: slots.filter((slot) => !slot.revokedAt).length,
        revoked: slots.filter((slot) => slot.revokedAt).length,
        max: ctx.config.maxSlots
      },
      engine: ctx.manager.summary(),
      wsClients: ctx.hub ? ctx.hub.count() : 0,
      version: ctx.version
    });
  });
};
