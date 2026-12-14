'use strict';
const path = require('path');

/* BOT_DATA_DIR permet d'isoler totalement une instance (mobile ou serveur).
 * Sur le serveur, chaque emplacement utilisateur possède son propre dossier. */
const MOBILE = process.env.MOBILE === '1';
const BOT_DATA_DIR = process.env.BOT_DATA_DIR || null;
const USE_DATA_DIR = Boolean(BOT_DATA_DIR);

module.exports = {
  root:       path.resolve(__dirname, '../..'),
  commandes:  path.resolve(__dirname, '../commandes'),
  mobile:     MOBILE,
  storage:    USE_DATA_DIR ? path.join(BOT_DATA_DIR, 'storage') : path.resolve(__dirname, '../../storage'),
  sessions:   USE_DATA_DIR ? path.join(BOT_DATA_DIR, 'storage', 'sessions') : path.resolve(__dirname, '../../storage/sessions'),
  database:   USE_DATA_DIR ? path.join(BOT_DATA_DIR, 'storage', 'database') : path.resolve(__dirname, '../../storage/database'),
  downloads:  USE_DATA_DIR ? path.join(BOT_DATA_DIR, 'storage', 'downloads') : path.resolve(__dirname, '../../storage/downloads')
};
