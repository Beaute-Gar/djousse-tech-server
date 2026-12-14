'use strict';
const style = require('../../config/style');
const auth = require('../../lib/auth');
const { setMode } = require('../../lib/session-mode');

// Le mode appartient a la session connectee : seul le compte de cette session
// peut le changer. etre proprietaire d'une AUTRE session ne suffit pas.
function isSessionOwner(sock, m) {
  // Le handler a deja resolu le proprietaire reel (PN ou LID de CETTE session).
  if (sock && typeof sock.isSessionOwner === 'boolean') return sock.isSessionOwner;
  if (m && m.key && m.key.fromMe) return true;
  const bot = auth.getBotNumber(sock);
  if (!bot) return false;
  return auth.senderCandidates(m, m && m.key && m.key.remoteJid).includes(bot);
}

module.exports = {
  name: 'self',
  category: 'owner',
  description: 'Rend cette session privee (seul son proprietaire peut l\'utiliser)',
  async execute(sock, m, from) {
    if (!isSessionOwner(sock, m)) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_022')]) });
    }
    setMode(sock, 'self');
    await sock.sendMessage(from, { text: style.renderSuccess([style.tSuccess('commands.cmd_243')]) });
  }
};
