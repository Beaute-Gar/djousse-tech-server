'use strict';
const { sendJson, HttpError, cleanString } = require('../util');
const { verifyScryptHash, timingSafeEqual } = require('../auth');

module.exports = function register(router, ctx) {
  router.post('/access/activate', (req, res) => {
    const code = cleanString(req.body && req.body.code, 300);
    const deviceId = cleanString(req.body && req.body.deviceId, 120);
    const deviceName = cleanString(req.body && (req.body.deviceName || req.body.name), 60);

    const hash = ctx.store.getLicenceHash() || ctx.config.accessCodeHash;
    const hasCodeConfig = !!(hash || ctx.config.accessCode);

    // Mode 1: code fourni -> validation classique (code global serveur)
    // Mode 2: pas de code mais deviceId fourni -> enregistrement idempotent
    //         (l'app est déjà protégée localement par DeviceLock/DTM)
    if (code) {
      let valid = false;
      if (hash) {
        valid = verifyScryptHash(code, hash);
      } else if (ctx.config.accessCode) {
        valid = timingSafeEqual(code, ctx.config.accessCode);
      } else {
        // Aucun code serveur configuré : on accepte l'enregistrement
        valid = true;
      }
      if (!valid) throw new HttpError(401, "Code d'accès invalide.");
    } else if (!deviceId) {
      throw new HttpError(400, "Code d'accès ou identifiant appareil manquant.");
    }
    // Si deviceId seul : autorisé (app déjà activée localement par DTM/DeviceLock).

    const active = ctx.store.activeSlots();
    const existing = deviceId ? ctx.store.findSlotByDeviceId(deviceId) : null;
    if (!existing && active.length >= ctx.config.maxSlots) {
      throw new HttpError(403, `Nombre maximal d'emplacements atteint (${ctx.config.maxSlots}).`);
    }

    const { slot, token } = ctx.store.createSlot({ name: deviceName || 'Appareil', deviceId });
    ctx.logger.info('access.activated', { slot: slot.id, origin: req.origin || '-', mode: code ? 'code' : 'device' });

    sendJson(res, 201, {
      ok: true,
      slotId: slot.id,
      token,
      name: slot.name,
      createdAt: slot.createdAt
    });
  });
};
