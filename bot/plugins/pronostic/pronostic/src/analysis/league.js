import { safeNumber } from "../utils.js";

const MIN_MATCHES = 20;

/**
 * Moyennes de buts de la ligue (domicile / extérieur) calculées à partir du classement
 * API-Football. Retourne null si l'échantillon est insuffisant : aucune valeur n'est inventée.
 */
export function leagueAveragesFromStandings(response) {
  const byTeam = new Map();
  for (const entry of response || []) {
    for (const group of entry?.league?.standings || []) {
      for (const row of group || []) {
        const id = row?.team?.id;
        if (id == null) continue;
        const played = safeNumber(row?.all?.played) ?? 0;
        const known = byTeam.get(id);
        if (!known || played > (safeNumber(known?.all?.played) ?? 0)) byTeam.set(id, row);
      }
    }
  }

  let homeGoals = 0, homePlayed = 0, awayGoals = 0, awayPlayed = 0;
  for (const row of byTeam.values()) {
    homePlayed += safeNumber(row?.home?.played) ?? 0;
    homeGoals += safeNumber(row?.home?.goals?.for) ?? 0;
    awayPlayed += safeNumber(row?.away?.played) ?? 0;
    awayGoals += safeNumber(row?.away?.goals?.for) ?? 0;
  }

  if (homePlayed < MIN_MATCHES || awayPlayed < MIN_MATCHES || homeGoals <= 0 || awayGoals <= 0) return null;
  return { home: homeGoals / homePlayed, away: awayGoals / awayPlayed, matches: homePlayed };
}
