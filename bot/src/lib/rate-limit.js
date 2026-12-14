'use strict';

/**
 * rate-limit.js — limitation de debit maison (anti-ban), sans fork.
 * - Espace les envois par discussion (delai minimal aleatoire, comportement
 *   plus humain) ;
 * - plafonne le debit global (token bucket) ;
 * - reduit les plafonds pendant la phase de "warm-up" d'un nouveau numero
 *   (regler warmup_since via db : date de mise en service du numero).
 * Tous les envois passent par acquire(chatJid) avant sock.sendMessage.
 */

const db = require('./database');

// Plafonds nominaux.
const LIMITS = {
  globalPerMinute: 20,   // messages par minute toutes discussions
  globalPerHour: 600,    // messages par heure toutes discussions
  perChatGapMin: 1200,   // delai minimal entre 2 envois dans une discussion (ms)
  perChatGapMax: 3000
};

// Warm-up : premier mois d'un numero, debit divise par deux.
function warmupFactor() {
  const since = Number(db.getSetting('warmup_since', 0));
  if (!since) return 1;
  const ageDays = (Date.now() - since) / 86_400_000;
  return ageDays < 30 ? 0.5 : 1;
}

const minuteBucket = { count: 0, window: 0 };
const hourBucket = { count: 0, window: 0 };
const lastSendPerChat = new Map(); // chatId -> timestamp du dernier envoi
let queueTail = Promise.resolve();

function refill(bucket, periodMs, max) {
  const now = Date.now();
  if (now - bucket.window >= periodMs) {
    bucket.window = now;
    bucket.count = 0;
  }
  return Math.max(0, max - bucket.count);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reserve une place : attend que les plafonds et le delai par discussion soient OK.
async function acquire(chatId) {
  const factor = warmupFactor();
  const globalPerMinute = Math.floor(LIMITS.globalPerMinute * factor);
  const globalPerHour = Math.floor(LIMITS.globalPerHour * factor);
  const gap = LIMITS.perChatGapMin + Math.floor(Math.random() * (LIMITS.perChatGapMax - LIMITS.perChatGapMin));

  // Serialise les attentes : chaque acquire passe quand son tour.
  const run = queueTail.then(async () => {
    for (;;) {
      const minuteRoom = refill(minuteBucket, 60_000, globalPerMinute);
      const hourRoom = refill(hourBucket, 3_600_000, globalPerHour);
      if (minuteRoom > 0 && hourRoom > 0) {
        const last = lastSendPerChat.get(chatId) || 0;
        const wait = last + gap - Date.now();
        if (wait <= 0) {
          minuteBucket.count += 1;
          hourBucket.count += 1;
          lastSendPerChat.set(chatId, Date.now());
          return;
        }
        await sleep(Math.min(wait, 2000));
      } else {
        await sleep(3000);
      }
    }
  });
  // La file continue meme si un envoi echoue en aval.
  queueTail = run.catch(() => {});
  return run;
}

module.exports = { acquire, LIMITS, warmupFactor };
