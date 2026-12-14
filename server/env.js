'use strict';
/*
 * Chargement du fichier .env sans dépendance externe.
 * Appelé en tout premier par server/index.js, avant lecture de la config.
 */
const fs = require('fs');
const path = require('path');

function parse(content) {
  const out = {};
  for (const rawLine of String(content).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function load(file) {
  const candidates = file
    ? [file]
    : [
        path.resolve(process.cwd(), '.env'),
        path.resolve(__dirname, '..', '.env')
      ];
  for (const target of candidates) {
    let content;
    try {
      content = fs.readFileSync(target, 'utf8');
    } catch {
      continue;
    }
    const values = parse(content);
    let keys = 0;
    for (const [key, value] of Object.entries(values)) {
      if (process.env[key] === undefined) {
        process.env[key] = value;
        keys++;
      }
    }
    return { loaded: true, file: target, keys };
  }
  return { loaded: false, file: candidates[0], keys: 0 };
}

module.exports = { load, parse };
