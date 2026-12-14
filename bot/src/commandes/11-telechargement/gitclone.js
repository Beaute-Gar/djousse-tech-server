'use strict';
const i18n = require('../../lib/i18n');
const style = require('../../config/style');
const { downloadBuffer } = require('../../lib/media-download');
const fs = require('fs');
const path = require('path');

module.exports = {
  name: 'gitclone',
  category: 'telechargement',
  description: 'Télécharge un dépôt GitHub en ZIP',
  async execute(sock, m, from, args, ctx = {}) {
    let repoUrl = args[0];
    if (!repoUrl || !repoUrl.includes('github.com')) {
      return sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_333')]) });
    }
    try {
      await sock.sendMessage(from, { text: style.renderInfo([style.tInfo('commands.cmd_260')]) });
      repoUrl = repoUrl.replace(/\/$|\.git$/g, '');
      const parts = repoUrl.split('/');
      if (parts.length < 5) throw new Error('Lien GitHub invalide.');
      const user = parts[parts.length - 2];
      const repo = parts[parts.length - 1];
      const zipUrl = `https://api.github.com/repos/${user}/${repo}/zipball`;

      if (ctx && ctx.testSaveToDesktop) {
        const desktop = path.join(process.env.USERPROFILE || '', 'Desktop');
        const file = path.join(desktop, `${repo}_${Date.now()}.zip`);
        fs.writeFileSync(file, await downloadBuffer(zipUrl));
        await sock.sendMessage(from, { text: `TEST_OK:${file}` });
        return file;
      }

      await sock.sendMessage(from, {
        document: { url: zipUrl },
        fileName: `${repo}.zip`,
        mimetype: 'application/zip',
        caption: i18n.t('commands.cmd_116', { p1: user, p2: repo })
      }, { quoted: m });
    } catch (e) {
      console.error('[GITCLONE ERROR]', e);
      await sock.sendMessage(from, { text: style.renderError([style.tError('commands.cmd_143', { p1: e.message })]) });
      if (ctx && ctx.testSaveToDesktop) throw e;
    }
  }
};
