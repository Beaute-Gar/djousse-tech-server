import { outcomeProbabilities } from "./poisson.js";
import { safeNumber } from "../utils.js";

export { normalizeOdds1x2 } from "./odds.js";

const SHRINK_K = 6;   // "poids" de la moyenne de ligue, exprimé en nombre de matchs
const MIN_GAMES = 3;  // échantillon minimal par équipe (domicile / extérieur)

/** Lissage bayésien : ramène vers la moyenne de ligue quand l'échantillon est petit. */
const shrink = (observed, prior, games) => (observed * games + prior * SHRINK_K) / (games + SHRINK_K);

/**
 * Estime 1/N/2 avec un modèle Poisson attaque/défense séparé domicile / extérieur.
 *   λ domicile  = attaque(dom) × défense adverse(ext) / moyenne buts dom. de la ligue
 *   λ extérieur = attaque(ext) × défense adverse(dom) / moyenne buts ext. de la ligue
 * Les champs requis doivent exister : aucune valeur par défaut arbitraire.
 *
 * @param league {home, away, matches} (moyennes de buts par match) — un nombre seul reste accepté.
 */
export function predictFromTeamStats(homeStats, awayStats, league) {
  const lg = typeof league === "number" ? { home: league, away: league, matches: null } : league;
  const leagueHome = safeNumber(lg?.home);
  const leagueAway = safeNumber(lg?.away);

  const hAtt = safeNumber(homeStats?.goals?.for?.average?.home);
  const hDef = safeNumber(homeStats?.goals?.against?.average?.home);
  const aAtt = safeNumber(awayStats?.goals?.for?.average?.away);
  const aDef = safeNumber(awayStats?.goals?.against?.average?.away);
  const hGames = safeNumber(homeStats?.fixtures?.played?.home);
  const aGames = safeNumber(awayStats?.fixtures?.played?.away);

  const values = [leagueHome, leagueAway, hAtt, hDef, aAtt, aDef, hGames, aGames];
  if (values.some(v => v === null) || leagueHome <= 0 || leagueAway <= 0) {
    return { available: false, reason: "Statistiques d'équipe ou moyennes de ligue insuffisantes." };
  }
  if (hGames < MIN_GAMES || aGames < MIN_GAMES) {
    return { available: false, reason: `Échantillon trop faible (< ${MIN_GAMES} matchs domicile/extérieur).` };
  }

  const attHome = shrink(hAtt, leagueHome, hGames);
  const defHome = shrink(hDef, leagueAway, hGames);
  const attAway = shrink(aAtt, leagueAway, aGames);
  const defAway = shrink(aDef, leagueHome, aGames);

  const lambdaHome = (attHome * defAway) / leagueHome;
  const lambdaAway = (attAway * defHome) / leagueAway;

  if (!(lambdaHome > 0 && lambdaAway > 0) || lambdaHome > 5 || lambdaAway > 5) {
    return { available: false, reason: "Paramètres statistiques anormaux : vérification nécessaire." };
  }

  return {
    available: true,
    lambdaHome,
    lambdaAway,
    probabilities: outcomeProbabilities(lambdaHome, lambdaAway),
    sample: { home: hGames, away: aGames, league: safeNumber(lg?.matches) }
  };
}

/**
 * Indicateur de qualité des données (0–1) — PAS une probabilité de gain.
 * Combine : taille d'échantillon, taille de l'échantillon de ligue, accord modèle/marché, nb de bookmakers.
 */
export function computeDataQuality({ sample, gap, maxGap = 0.2, bookmakers = 0 }) {
  const clamp01 = x => Math.max(0, Math.min(1, x));
  const teamSample = clamp01(Math.min(sample?.home ?? 0, sample?.away ?? 0) / 15);
  const leagueSample = clamp01((sample?.league ?? 0) / 100);
  const agreement = clamp01(1 - gap / maxGap);
  const books = clamp01(bookmakers / 3);
  return 0.35 * teamSample + 0.2 * leagueSample + 0.25 * agreement + 0.2 * books;
}
