'use strict';
/* Journalisation JSON minimaliste : console (panel) + fichier quotidien. */
const fs = require('fs');
const path = require('path');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

class Logger {
  constructor({ dir, level = 'info' }) {
    this.dir = dir;
    this.min = LEVELS[level] || LEVELS.info;
    this.day = '';
    this.stream = null;
    this.ensureDir();
  }

  ensureDir() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch {
      /* Le panel peut avoir un disque en lecture seule en cas d'erreur : on continue sur la console. */
    }
  }

  rotate(day) {
    if (this.day === day && this.stream) return;
    this.close();
    this.day = day;
    try {
      const file = path.join(this.dir, `server-${day}.log`);
      this.stream = fs.createWriteStream(file, { flags: 'a' });
      this.stream.on('error', () => {
        this.stream = null;
      });
    } catch {
      this.stream = null;
    }
  }

  write(level, event, fields) {
    if ((LEVELS[level] || LEVELS.info) < this.min) return;
    const stamp = new Date();
    const entry = {
      t: stamp.toISOString(),
      lvl: level,
      evt: event,
      ...(fields && typeof fields === 'object' ? fields : {})
    };
    const line = JSON.stringify(entry);
    rotateIntoPlace(this, stamp);
    if (level === 'error' || level === 'warn') console.error(line);
    else console.log(line);
    if (this.stream) this.stream.write(line + '\n');
  }

  debug(event, fields) { this.write('debug', event, fields); }
  info(event, fields) { this.write('info', event, fields); }
  warn(event, fields) { this.write('warn', event, fields); }
  error(event, fields) { this.write('error', event, fields); }

  close() {
    if (!this.stream) return;
    try { this.stream.end(); } catch { /* ignore */ }
    this.stream = null;
  }
}

function rotateIntoPlace(logger, date) {
  const day = date.toISOString().slice(0, 10);
  if (logger.day !== day) logger.rotate(day);
}

function createLogger({ dir, level }) {
  return new Logger({ dir, level });
}

module.exports = { createLogger };
