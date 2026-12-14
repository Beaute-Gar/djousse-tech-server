'use strict';
const crypto = require('crypto');
const style = require('../../config/style');

module.exports = {
  name: 'genpass',
  aliases: ['password', 'mdp', 'genmdp'],
  category: 'outils',
  description: 'Génère un mot de passe fort et sécurisé',
  async execute(sock, m, from, args) {
    try {
      let length = parseInt(args[0], 10);
      if (isNaN(length) || length < 8) length = 16;
      if (length > 64) length = 64;

      const charset = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()_+-=[]{}|;:,.<>?';
      let password = '';
      const bytes = crypto.randomBytes(length);
      for (let i = 0; i < length; i++) {
        password += charset[bytes[i] % charset.length];
      }

      const lines = [
        '🔐 MOT DE PASSE GÉNÉRÉ',
        '',
        ` Length : ${length} caractères`,
        ` Mot de passe : \`${password}\``,
        '',
        '💡 Conseil : Conservez votre mot de passe en lieu sûr.'
      ];

      const text = style.box('DJOUSSE TECH MD - SÉCURITÉ', lines);
      await sock.sendMessage(from, { text });
    } catch (e) {
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_150') + e.message]) });
    }
  }
};
