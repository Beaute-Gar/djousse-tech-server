/** Cache mémoire simple avec expiration (TTL). */
export class TtlCache {
  constructor(maxEntries = 500) {
    this.map = new Map();
    this.maxEntries = maxEntries;
  }

  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key, value, ttlMs) {
    if (!(ttlMs > 0)) return;
    if (this.map.size >= this.maxEntries) {
      // Supprime l'entrée la plus ancienne (ordre d'insertion de Map).
      this.map.delete(this.map.keys().next().value);
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  clear() {
    this.map.clear();
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

class RetryableError extends Error {}

/**
 * GET JSON avec timeout et reprises limitées (429 / 5xx / réseau / timeout).
 * Les messages d'erreur n'incluent jamais l'URL (elle peut contenir une clé API).
 */
export async function requestJson(url, { headers = {}, timeoutMs = 12000, retries = 2, retryDelayMs = 800 } = {}) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      let response;
      try {
        response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        if (error?.name === "TimeoutError" || error?.name === "AbortError") {
          throw new RetryableError(`Délai dépassé (${timeoutMs} ms)`);
        }
        throw new RetryableError("Erreur réseau");
      }

      const body = await response.text();
      let data;
      try { data = body ? JSON.parse(body) : {}; }
      catch { throw new Error(`Réponse API non JSON (${response.status})`); }

      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers?.get?.("retry-after"));
        if (Number.isFinite(retryAfter) && retryAfter > 0) await sleep(Math.min(retryAfter, 5) * 1000);
        throw new RetryableError(`API HTTP ${response.status}`);
      }
      if (!response.ok) {
        const message = data?.errors && Object.keys(data.errors).length
          ? JSON.stringify(data.errors)
          : response.statusText;
        throw new Error(`API HTTP ${response.status}: ${message}`);
      }
      return data;
    } catch (error) {
      lastError = error;
      if (!(error instanceof RetryableError) || attempt === retries) break;
      await sleep(retryDelayMs * (attempt + 1));
    }
  }
  throw lastError;
}

// Le runtime Android (CapacitorNodeJS, Node 18 sans ICU) n'a pas Intl.
// Ces helpers gardent le comportement quand Intl existe et sinon utilisent UTC,
// exactement comme les autres commandes du bot deja adaptees.
const HAS_INTL = typeof Intl !== "undefined" && typeof Intl.DateTimeFormat === "function";

export function dateInTimezone(date = new Date(), timeZone = "Africa/Douala") {
  if (HAS_INTL) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit"
      }).formatToParts(date);
      const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
      if (p.year && p.month && p.day) return `${p.year}-${p.month}-${p.day}`;
    } catch { /* timezone inconnue ou date invalide */ }
  }
  // Fallback sans Intl : Africa/Douala (UTC+1)
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const douala = new Date(d.getTime() + 3600000);
  return douala.toISOString().slice(0, 10);
}

export function formatKickoff(date, timeZone = "Africa/Douala") {
  if (HAS_INTL) {
    try {
      return new Date(date).toLocaleString("fr-FR", {
        timeZone, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
      }).replace(",", "");
    } catch { /* fallback ci-dessous */ }
  }
  // Fallback sans Intl : Africa/Douala (UTC+1)
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "—";
  const douala = new Date(d.getTime() + 3600000);
  return douala.toISOString().slice(5, 16).replace("T", " ");
}

export function formatInstant(date, timeZone = "Africa/Douala") {
  if (HAS_INTL) {
    try { return new Date(date).toLocaleString("fr-FR", { timeZone }); }
    catch { /* fallback ci-dessous */ }
  }
  // Fallback sans Intl : Africa/Douala (UTC+1)
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "Date indisponible";
  const douala = new Date(d.getTime() + 3600000);
  return douala.toISOString().replace("T", " ").slice(0, 19);
}

export function formatNumber(value) {
  if (typeof Intl !== "undefined" && typeof Intl.NumberFormat === "function") {
    try { return new Intl.NumberFormat("fr-FR").format(value); }
    catch { /* fallback ci-dessous */ }
  }
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function safeNumber(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
