'use strict';
const style = require('../../config/style');
const config = require('../../config/config');
const db = require('../../lib/database');
const i18n = require('../../lib/i18n');
const { formatUptime } = require('../../lib/helpers');
const path = require('path');
const fs = require('fs');

module.exports = {
  name: 'menu',
  aliases: ['help', 'aide'],
  category: 'general',
  description: 'Affiche le menu des commandes',
  async execute(sock, m, from, args) {
    // .menu list/boutons : menu interactif a boutons (categories).
    // .menu <categorie> : commandes de la categorie (menu-ui).
    // Sans argument : menu complet actuel, inchange.
    const arg0 = String((args && args[0]) || '').trim();
    if (arg0) {
      try {
        const menuUi = require('../../lib/menu-ui');
        await menuUi.sendMenu(sock, from, m, config, { arg: arg0 });
        return;
      } catch (e) {
        console.error('[menu] variante interactive indisponible :', e.message);
      }
    }
    const cmdHandler = require('../../handlers/command-handler');
    const currentMode = db.getSetting('mode') || 'public';
    const sender = m.key?.participant || m.key?.remoteJid || from;
    const userTag = '@' + String(sender).split('@')[0].split(':')[0];
    const uptime = formatUptime(Date.now() - (config.startTime || Date.now()));

    // Catégories gérées depuis l'application (APK) : masquées dans le menu.
    // Les commandes restent fonctionnelles, seule l'affichage est filtré.
    const HIDDEN_CATS = new Set(['protection', 'owner']);
    const sortedCats = [...cmdHandler.byCategory.keys()].sort().filter((c) => !HIDDEN_CATS.has(c));
    let visibleCount = 0;
    for (const cat of sortedCats) visibleCount += (cmdHandler.byCategory.get(cat) || []).length;

    const lines = [];
    lines.push(`${i18n.t('menus.menu_name')} : ${config.botName}`);
    lines.push(`${i18n.t('menus.menu_prefix')} : ${config.prefix}`);
    lines.push(`${i18n.t('menus.menu_total_cmds', { count: visibleCount })}`);
    lines.push(`${i18n.t('menus.menu_mode')} : ${currentMode === 'self' ? i18n.t('menus.mode_private') : i18n.t('menus.mode_public')}`);
    lines.push(`${i18n.t('menus.menu_uptime')} : ${uptime}`);
    lines.push(`${i18n.t('menus.menu_user')} : ${userTag}`);
    lines.push('');
    for (const cat of sortedCats) {
      const list = cmdHandler.byCategory.get(cat).sort((a, b) => a.name.localeCompare(b.name));
      if (list.length === 0) continue;

      const catKey = 'menus.cat_' + cat;
      const catName = i18n.t(catKey);
      lines.push(`${catName === catKey ? cat.toUpperCase() : catName} · ${list.length}`);
      for (const c of list) {
        lines.push(`⪼ ${config.prefix}${c.name}`);
      }
      lines.push('');
    }
    while (lines.length && lines[lines.length - 1] === '') lines.pop();

    const menuText = style.buildFrame(i18n.t('menus.menu_title'), lines);

    // Image du menu : photo en ligne aleatoire (change a chaque .menu),
    // avec repli sur le logo local si aucune source ne repond.
    const imgPath = path.join(__dirname, '../../../logo.jpg');
    const hasLocalLogo = fs.existsSync(imgPath);
    const mentions = [sender];
    const stamp = Date.now();
    const imageSources = [
      `https://picsum.photos/900/500?random=${stamp}`,
      `https://loremflickr.com/900/500/technology?lock=${stamp}`,
      `https://source.unsplash.com/900x500/?technology&sig=${stamp}`
    ].sort(() => Math.random() - 0.5);
    for (const url of imageSources) {
      try {
        await sock.sendMessage(from, { image: { url }, caption: menuText, mentions }, { quoted: m });
        return;
      } catch (e) { /* source suivante */ }
    }
    if (hasLocalLogo) {
      try {
        await sock.sendMessage(from, {
          image: fs.readFileSync(imgPath),
          caption: menuText,
          mentions
        }, { quoted: m });
        return;
      } catch (e) { /* repli texte ci-dessous */ }
    }
    try {
      await sock.sendMessage(from, { text: menuText, mentions }, { quoted: m });
    } catch (e) {
      // Dernier recours : sans citation ni mentions (evite les erreurs de
      // construction du stanza cite sur certains chats / socket instable).
      await sock.sendMessage(from, { text: menuText });
    }
  }
};
