'use strict';
/* Limitation de débit par clé + sémaphore global pour les tâches lourdes. */

class RateLimiter {
  constructor({ windowMs, max, name }) {
    this.windowMs = windowMs;
    this.max = max;
    this.name = name || 'limiter';
    this.hits = new Map();
    this.timer = setInterval(() => this.cleanup(), Math.max(30000, windowMs)).unref();
  }

  check(key) {
    const now = Date.now();
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return { ok: true, remaining: this.max - 1 };
    }
    entry.count += 1;
    if (entry.count > this.max) {
      return { ok: false, retryAfter: Math.ceil((entry.resetAt - now) / 1000) };
    }
    return { ok: true, remaining: this.max - entry.count };
  }

  cleanup() {
    const now = Date.now();
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
    // Garde-fou mémoire si une attaque génère des clés à la volée.
    if (this.hits.size > 20000) this.hits.clear();
  }
}

class Semaphore {
  constructor(size) {
    this.size = Math.max(1, size || 1);
    this.active = 0;
    this.waiters = [];
  }

  acquire(timeoutMs) {
    if (this.active < this.size) {
      this.active += 1;
      return Promise.resolve(this.release.bind(this));
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, timer: null };
      if (timeoutMs) {
        waiter.timer = setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index !== -1) this.waiters.splice(index, 1);
          reject(new Error('File d\'attente saturée.'));
        }, timeoutMs);
        waiter.timer.unref();
      }
      this.waiters.push(waiter);
    }).then((release) => release);
  }

  release() {
    const next = this.waiters.shift();
    if (next) {
      if (next.timer) clearTimeout(next.timer);
      next.resolve(this.release.bind(this));
      return;
    }
    this.active = Math.max(0, this.active - 1);
  }

  stats() {
    return { active: this.active, waiting: this.waiters.length, size: this.size };
  }
}

module.exports = { RateLimiter, Semaphore };
