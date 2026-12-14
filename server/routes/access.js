'use strict';
const { sendJson, HttpError, cleanString } = require('../util');
const { verifyScryptHash, timingSafeEqual } = require('../auth');

module.exports = function register(router, ctx) {
  router.post('/access/activate', (req, res) => {
    const code = cleanString(req.body && req.body.code, 300);
    if (!code) throw new HttpError(400, 'Code d’accès manquant.');

    const hash = ctx.store.getLicenceHash() || ctx.config.accessCodeHash;
    let valid = false;
    if (hash) {
      valid = verifyScryptHash(code, hash);
    } else if (ctx.config.accessCode) {
      valid = timingSafeEqual(code, ctx.config.accessCode);
    } else {
      throw new HttpError(503, 'Licence non configurée sur ce serveur.');
    }
    if (!valid) throw new HttpError(401, 'Code d’accès invalide.');

    const active = ctx.store.activeSlots();
    if (active.length >= ctx.config.maxSlots) {
      throw new HttpError(403, `Nombre maximal d’emplacements atteint (${ctx.config.maxSlots}).`);
    }

    const deviceName = cleanString(req.body && (req.body.deviceName || req.body.name), 60);
    const deviceId = cleanString(req.body && req.body.deviceId, 120);
    const { slot, token } = ctx.store.createSlot({ name: deviceName || 'Appareil', deviceId });
    ctx.logger.info('access.activated', { slot: slot.id, origin: req.origin || '-' });

    sendJson(res, 201, {
      ok: true,
      slotId: slot.id,
      token,
      name: slot.name,
      createdAt: slot.createdAt
    });
  });
};
