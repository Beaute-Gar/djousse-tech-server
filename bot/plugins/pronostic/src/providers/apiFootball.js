import { requestJson, TtlCache } from "../utils.js";

/** Levée quand le budget de requêtes par exécution est atteint. */
export class BudgetError extends Error {
  constructor(message = "Budget de requêtes API atteint.") {
    super(message);
    this.name = "BudgetError";
  }
}

export class ApiFootballProvider {
  constructor(config, { timeoutMs = 12000, cache = new TtlCache(), ttlSeconds = 600, maxCalls = 80 } = {}) {
    this.config = config;
    this.timeoutMs = timeoutMs;
    this.cache = cache;
    this.ttlMs = ttlSeconds * 1000;
    this.maxCalls = maxCalls;
    this.calls = 0;      // requêtes réellement envoyées
    this.cacheHits = 0;  // requêtes servies par le cache
  }

  async get(path, params = {}) {
    if (!this.config.enabled || !this.config.key) {
      throw new Error("API-Football désactivée ou clé APIFOOTBALL_API_KEY manquante.");
    }
    const query = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== null && v !== "")
        .map(([k, v]) => [k, String(v)])
        .sort(([a], [b]) => a.localeCompare(b))
    );
    // La clé API n'entre jamais dans la clé de cache.
    const cacheKey = `${this.config.baseUrl}${path}?${query}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      this.cacheHits++;
      return cached;
    }

    if (this.calls >= this.maxCalls) throw new BudgetError();
    this.calls++;
    const data = await requestJson(`${this.config.baseUrl}${path}?${query}`, {
      headers: { "x-apisports-key": this.config.key },
      timeoutMs: this.timeoutMs
    });
    if (data.errors && Object.keys(data.errors).length) {
      throw new Error(`API-Football: ${JSON.stringify(data.errors)}`);
    }
    const response = data.response ?? [];
    this.cache.set(cacheKey, response, this.ttlMs);
    return response;
  }

  async fixtures(date, timezone) {
    return this.get("/fixtures", { date, timezone });
  }

  /**
   * /teams/statistics renvoie un OBJET (et non un tableau) dans API-Football v3.
   * On accepte les deux formes et on renvoie null si la réponse est vide.
   */
  async teamStatistics(league, season, team) {
    const response = await this.get("/teams/statistics", { league, season, team });
    if (Array.isArray(response)) return response[0] ?? null;
    return response && Object.keys(response).length ? response : null;
  }

  async standings(league, season) {
    return this.get("/standings", { league, season });
  }

  async odds(fixture) {
    return this.get("/odds", { fixture });
  }
}
