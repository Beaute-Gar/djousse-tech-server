const bool = (value, fallback = false) => {
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
};

const num = (value, fallback, min, max) => {
  if (value == null || value === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

const idList = value =>
  String(value ?? "")
    .split(",")
    .map(x => Number(x.trim()))
    .filter(x => Number.isInteger(x) && x > 0);

export function getConfig(env = process.env) {
  const leagueList = value => String(value ?? "")
    .split(",")
    .map(x => x.trim())
    .filter(Boolean);

  return {
    enabled: bool(env.PRONOSTIC_ENABLED, true),
    // "free" (defaut) : API publique ESPN, sans clé. "apifootball" : nécessite la clé.
    provider: String(env.PRONOSTIC_PROVIDER || "free").toLowerCase(),
    timezone: env.PRONOSTIC_TIMEZONE || "Africa/Douala",
    currency: env.PRONOSTIC_CURRENCY || "FCFA",
    apiFootball: {
      enabled: bool(env.APIFOOTBALL_ENABLED, true),
      key: env.APIFOOTBALL_API_KEY || "",
      baseUrl: (env.APIFOOTBALL_BASE_URL || "https://v3.football.api-sports.io").replace(/\/$/, "")
    },
    footballData: {
      enabled: bool(env.FOOTBALL_DATA_ENABLED, false),
      key: env.FOOTBALL_DATA_API_KEY || "",
      baseUrl: (env.FOOTBALL_DATA_BASE_URL || "https://api.football-data.org/v4").replace(/\/$/, "")
    },
    odds: {
      enabled: bool(env.ODDS_API_ENABLED, false),
      key: env.ODDS_API_KEY || "",
      baseUrl: (env.ODDS_API_BASE_URL || "https://api.the-odds-api.com/v4").replace(/\/$/, "")
    },
    free: {
      enabled: true,
      baseUrl: (env.PRONOSTIC_FREE_BASE_URL || "https://site.api.espn.com/apis/site/v2/sports/soccer").replace(/\/$/, ""),
      leagues: leagueList(env.PRONOSTIC_FREE_LEAGUES || "eng.1,esp.1,ita.1,ger.1,fra.1")
    },
    maxMatches: Math.floor(num(env.PRONOSTIC_MAX_MATCHES, 30, 1, 30)),
    minModelProbability: num(env.PRONOSTIC_MIN_MODEL_PROBABILITY, 0.52, 0.34, 0.95),
    minDataQuality: num(env.PRONOSTIC_MIN_DATA_QUALITY, 0.65, 0.1, 1),
    lookaheadDays: Math.floor(num(env.PRONOSTIC_LOOKAHEAD_DAYS, 7, 0, 7)),
    // Poids du marché (cotes sans marge) dans la probabilité finale : 0 = modèle seul, 1 = marché seul.
    marketWeight: num(env.PRONOSTIC_MARKET_WEIGHT, 0.5, 0, 1),
    // Écart maximal modèle/marché toléré (un écart énorme trahit souvent une info manquante : blessures, etc.).
    maxModelMarketGap: num(env.PRONOSTIC_MAX_MODEL_MARKET_GAP, 0.2, 0.05, 0.6),
    // Liste blanche facultative d'IDs de ligues API-Football (ex. "39,61,140"). Vide = toutes.
    leagueIds: idList(env.PRONOSTIC_LEAGUE_IDS),
    timeoutMs: Math.floor(num(env.PRONOSTIC_TIMEOUT_MS, 12000, 1000, 60000)),
    cacheTtlSeconds: Math.floor(num(env.PRONOSTIC_CACHE_TTL_SECONDS, 600, 0, 86400)),
    maxApiCallsPerRun: Math.floor(num(env.PRONOSTIC_MAX_API_CALLS_PER_RUN, 80, 1, 500)),
    autoPublish: bool(env.PRONOSTIC_AUTO_PUBLISH, false)
  };
}
