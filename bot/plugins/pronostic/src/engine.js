import { getConfig } from "./config.js";
import { ApiFootballProvider, BudgetError } from "./providers/apiFootball.js";
import { EspnProvider } from "./providers/espn.js";
import { predictFromTeamStats, computeDataQuality } from "./analysis/predictor.js";
import { leagueAveragesFromStandings } from "./analysis/league.js";
import { extractOdds1x2 } from "./analysis/odds.js";
import { selectCandidates } from "./selection.js";
import { TtlCache, dateInTimezone, formatKickoff, formatInstant, round } from "./utils.js";

const LABELS = { home: "1 (Domicile)", draw: "N (Nul)", away: "2 (Extérieur)" };
const pct = x => `${round(x * 100, 1)}%`;

// Cache partagé entre les appels de la commande (TTL = PRONOSTIC_CACHE_TTL_SECONDS).
const sharedCache = new TtlCache();
// Évite deux générations identiques simultanées (quota API).
const inflight = new Map();

function topOutcome(probabilities) {
  return Object.entries(probabilities).sort((a, b) => b[1] - a[1])[0];
}

/**
 * Génère un ticket pré-match. Ne fabrique jamais de données : tout match dont les statistiques,
 * moyennes de ligue ou cotes 1X2 manquent est écarté, avec la raison conservée dans `analysed`.
 *
 * @param provider  Injection facultative (tests) ; par défaut ApiFootballProvider.
 */
export async function generatePronostic({ requestedMax = null, env = process.env, provider = null, now = new Date() } = {}) {
  if (provider) return run({ requestedMax, env, provider, now });
  const key = `${requestedMax ?? "auto"}`;
  if (!inflight.has(key)) {
    inflight.set(key, run({ requestedMax, env, provider, now }).finally(() => inflight.delete(key)));
  }
  return inflight.get(key);
}

async function run({ requestedMax, env, provider, now }) {
  const config = getConfig(env);
  if (!config.enabled) return { ok: false, message: "Le moteur de pronostics est désactivé." };
  const options = {
    timeoutMs: config.timeoutMs,
    cache: sharedCache,
    ttlSeconds: config.cacheTtlSeconds,
    maxCalls: config.maxApiCallsPerRun
  };

  if (!provider) {
    if (config.provider === "apifootball") {
      if (!config.apiFootball.key) {
        return { ok: false, message: "Mode API-Football explicite : clé APIFOOTBALL_API_KEY manquante. Ajoute-la à storage/database/apikeys.json (jamais dans l'APK)." };
      }
      provider = new ApiFootballProvider(config.apiFootball, options);
    } else {
      // Defaut : sources gratuites, aucune clé requise (fonctionne dans l'APK).
      provider = new EspnProvider(config.free, options);
    }
  }

  const today = dateInTimezone(now, config.timezone);
  const dates = [today];
  for (let i = 1; i <= config.lookaheadDays; i++) {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    dates.push(dateInTimezone(d, config.timezone));
  }

  let truncated = false;
  let seasonPlanBlocked = false;
  const fixtures = [];
  for (const date of dates) {
    try {
      fixtures.push(...await provider.fixtures(date, config.timezone));
    } catch (error) {
      if (error instanceof BudgetError) { truncated = true; break; }
      throw error;
    }
  }

  const leagueFilter = new Set(config.leagueIds);
  const upcoming = fixtures
    .filter(f => f?.fixture?.status?.short === "NS" &&
      new Date(f.fixture.date).getTime() > now.getTime() &&
      f?.teams?.home?.id && f?.teams?.away?.id && f?.league?.id && f?.league?.season &&
      (leagueFilter.size === 0 || leagueFilter.has(f.league.id)))
    .sort((a, b) => new Date(a.fixture.date) - new Date(b.fixture.date));

  const fmtKickoff = iso => formatKickoff(iso, config.timezone);

  const analysed = [];
  const candidates = [];
  const leagueCache = new Map();

  for (const f of upcoming) {
    const base = {
      fixtureId: f.fixture.id,
      league: f.league.name,
      home: f.teams.home.name,
      away: f.teams.away.name,
      kickoff: fmtKickoff(f.fixture.date),
      kickoffIso: f.fixture.date
    };
    const reject = reason => analysed.push({ ...base, status: "rejeté", reason });

    try {
      const leagueKey = `${f.league.id}:${f.league.season}`;
      if (!leagueCache.has(leagueKey)) {
        leagueCache.set(leagueKey, leagueAveragesFromStandings(await provider.standings(f.league.id, f.league.season)));
      }
      const leagueAvg = leagueCache.get(leagueKey);
      if (!leagueAvg) { reject("Moyennes de ligue indisponibles (classement insuffisant)."); continue; }

      const homeStats = await provider.teamStatistics(f.league.id, f.league.season, f.teams.home.id);
      const awayStats = await provider.teamStatistics(f.league.id, f.league.season, f.teams.away.id);
      const prediction = predictFromTeamStats(homeStats, awayStats, leagueAvg);
      if (!prediction.available) { reject(prediction.reason); continue; }

      const [outcome, modelP] = topOutcome(prediction.probabilities);
      if (outcome === "draw") { reject(`Nul = issue la plus probable (${pct(modelP)}) : match écarté.`); continue; }

      // Le marché ne peut pas remonter la probabilité finale au-delà de w × écart max :
      // inutile de consommer une requête de cotes si le seuil est hors d'atteinte.
      if (modelP < config.minModelProbability - config.marketWeight * config.maxModelMarketGap) {
        reject(`Probabilité du modèle trop basse (${pct(modelP)}).`);
        continue;
      }

      const market = extractOdds1x2(await provider.odds(f.fixture.id));
      if (!market) { reject("Cotes 1X2 indisponibles."); continue; }

      const marketP = market.market[outcome];
      const gap = Math.abs(modelP - marketP);
      if (gap > config.maxModelMarketGap) {
        reject(`Écart modèle/marché trop grand (${pct(modelP)} vs ${pct(marketP)}) : information probablement manquante.`);
        continue;
      }

      const probability = (1 - config.marketWeight) * modelP + config.marketWeight * marketP;
      const dataQuality = computeDataQuality({
        sample: prediction.sample, gap, maxGap: config.maxModelMarketGap, bookmakers: market.bookmakers
      });
      const best = market.best[outcome];

      const candidate = {
        ...base,
        status: "NS",
        outcome,
        pick: LABELS[outcome],
        odds: best.odd,
        bookmaker: best.bookmaker,
        modelProbability: modelP,
        marketProbability: marketP,
        probability,
        dataQuality,
        selectionScore: probability * dataQuality,
        source: provider.source || "Source inconnue",
        lambdaHome: prediction.lambdaHome,
        lambdaAway: prediction.lambdaAway,
        reason: `${LABELS[outcome]} • modèle ${pct(modelP)} / marché ${pct(marketP)} • λ ${round(prediction.lambdaHome, 2)}–${round(prediction.lambdaAway, 2)}`
      };
      candidates.push(candidate);
      analysed.push({ ...base, status: "analysé", reason: candidate.reason, candidate });
    } catch (error) {
      if (error instanceof BudgetError) { truncated = true; break; }
      // Le plan gratuit API-Football ne couvre que les saisons 2022-2024 :
      // le dire clairement plutot que d'afficher "aucun match" sans explication.
      if (/Free plans do not have access to this season/i.test(String(error.message))) {
        seasonPlanBlocked = true;
        reject("Offre gratuite API-Football : saison actuelle non couverte (2022-2024 uniquement).");
        continue;
      }
      reject(`Erreur de données : ${error.message}`);
    }
  }

  const selected = selectCandidates(candidates, {
    maxMatches: config.maxMatches,
    minProbability: config.minModelProbability,
    minDataQuality: config.minDataQuality,
    requestedMax
  });

  // Explique pourquoi chaque candidat a été retenu ou non.
  const selectedIds = new Set(selected.map(m => m.fixtureId));
  for (const row of analysed) {
    if (row.status !== "analysé") continue;
    const c = row.candidate;
    if (selectedIds.has(row.fixtureId)) row.status = "retenu";
    else {
      row.status = "rejeté";
      if (c.probability < config.minModelProbability) row.reason = `Probabilité ${pct(c.probability)} < seuil ${pct(config.minModelProbability)}.`;
      else if (c.dataQuality < config.minDataQuality) row.reason = `Qualité des données ${round(c.dataQuality, 2)} < seuil ${config.minDataQuality}.`;
      else row.reason = "Au-delà du plafond de matchs demandé.";
    }
    delete row.candidate;
  }

  return {
    ok: true,
    generatedAt: formatInstant(now, config.timezone),
    matches: selected,
    analysed,
    combinedOdds: selected.length ? selected.reduce((acc, m) => acc * m.odds, 1) : null,
    combinedProbability: selected.length ? selected.reduce((acc, m) => acc * m.probability, 1) : null,
    providerCalls: provider.calls,
    cacheHits: provider.cacheHits ?? 0,
    truncated,
    seasonPlanBlocked,
    sources: [provider.source || "Source inconnue"],
    note: "La probabilité combinée est une approximation sous hypothèse d'indépendance."
  };
}
