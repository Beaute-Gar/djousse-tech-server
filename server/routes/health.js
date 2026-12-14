'use strict';
const { sendJson } = require('../util');

module.exports = function register(router, ctx) {
  router.get('/', (req, res) => {
    sendJson(res, 200, {
      ok: true,
      service: 'djousse-tech-api',
      status: 'up',
      version: ctx.version
    });
  });

  router.get('/health', (req, res) => {
    const slots = ctx.store.activeSlots();
    sendJson(res, 200, {
      ok: true,
      status: 'up',
      uptime: Math.round(process.uptime()),
      slots: { active: slots.length, max: ctx.config.maxSlots },
      version: ctx.version
    });
  });
};
