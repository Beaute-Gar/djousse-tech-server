'use strict';
/*
 * Génère ACCESS_CODE_HASH à partir d'un code en clair.
 * Usage : node server/tools/hash-code.js "MON-CODE-SECRET"
 */
const { scryptHash } = require('../auth');

const code = process.argv[2];
if (!code) {
  console.error('Usage : node server/tools/hash-code.js "MON-CODE-SECRET"');
  process.exit(1);
}
if (code.length < 4) {
  console.error('Le code doit contenir au moins 4 caractères.');
  process.exit(1);
}
const hash = scryptHash(code);
console.log('');
console.log('Ajoutez cette ligne dans .env (jamais le code en clair) :');
console.log('');
console.log(`ACCESS_CODE_HASH=${hash}`);
console.log('');
