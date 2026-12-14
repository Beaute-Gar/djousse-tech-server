'use strict';
const style = require('../../config/style');

module.exports = {
  name: 'ping',
  category: 'general',
  description: 'Teste la latence du bot',
  async execute(sock, m, from) {
    const startedAt = Date.now();
    const receivedAt = Number(m.messageTimestamp) * 1000;
    const latency = Number.isFinite(receivedAt) && receivedAt > 0
      ? Math.max(0, startedAt - receivedAt)
      : Date.now() - startedAt;
    await sock.sendMessage(from, {
      text: style.renderSuccess(['Pong !', `Latence : ${latency} ms`])
    });
  }
};