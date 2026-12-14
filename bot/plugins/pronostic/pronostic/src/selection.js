/**
 * Sélection dynamique : seuls les candidats éligibles sont retournés.
 * dataQuality est un score de complétude/cohérence des données, pas une chance de gain.
 */
export function selectCandidates(candidates, {
  maxMatches = 30,
  minProbability = 0.52,
  minDataQuality = 0.65,
  requestedMax = null
} = {}) {
  const cap = Math.min(30, maxMatches, requestedMax || maxMatches);
  const seen = new Set();
  return candidates
    .filter(x => x.status === "NS" &&
      Number.isFinite(x.probability) && x.probability >= minProbability &&
      Number.isFinite(x.dataQuality) && x.dataQuality >= minDataQuality &&
      Number.isFinite(x.odds) && x.odds > 1)
    .filter(x => (seen.has(x.fixtureId) ? false : (seen.add(x.fixtureId), true)))
    .sort((a, b) => b.selectionScore - a.selectionScore || String(a.kickoffIso).localeCompare(String(b.kickoffIso)))
    .slice(0, cap);
}
