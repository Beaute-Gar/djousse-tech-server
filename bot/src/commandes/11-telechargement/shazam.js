'use strict';
const style = require('../../config/style');

module.exports = {
  name: 'shazam',
  category: 'telechargement',
  description: 'Identifie une musique depuis un audio (fonctionnalité limitée)',
  async execute(sock, m, from) {
    const quoted = m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    const isAudio = m.message?.audioMessage || quoted?.audioMessage;
    if (!isAudio) {
      return sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_282')]) });
    }
    return sock.sendMessage(from, { text: style.renderInfo([
      style.tInfo('commands.cmd_274'),
      style.tInfo('commands.cmd_075')
    ]) });
  }
};
