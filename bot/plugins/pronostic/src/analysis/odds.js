import { safeNumber } from "../utils.js";

/** Probabilités implicites 1X2 sans marge (normalisation proportionnelle). */
export function normalizeOdds1x2(home, draw, away) {
  const odds = [home, draw, away].map(Number);
  if (odds.some(x => !Number.isFinite(x) || x <= 1)) return null;
  const implied = odds.map(x => 1 / x);
  const sum = implied.reduce((a, b) => a + b, 0);
  return { home: implied[0] / sum, draw: implied[1] / sum, away: implied[2] / sum };
}

const pickValue = (values, labels) => safeNumber(values.find(v => labels.includes(String(v?.value)))?.odd);

/**
 * Extrait le marché "Match Winner" (id 1) de la réponse /odds d'API-Football.
 * - market : probabilité de chaque issue, moyenne des bookmakers après retrait de la marge.
 * - best   : meilleure cote décimale disponible par issue (avec le bookmaker).
 * Retourne null si aucun bookmaker ne propose un triplet 1/N/2 complet.
 */
export function extractOdds1x2(oddsRows) {
  const books = [];
  for (const row of oddsRows || []) {
    for (const bookmaker of row?.bookmakers || []) {
      for (const bet of bookmaker?.bets || []) {
        const isMatchWinner = Number(bet?.id) === 1 || /^(match winner|1x2)$/i.test(String(bet?.name || "").trim());
        if (!isMatchWinner) continue;
        const values = bet.values || [];
        const home = pickValue(values, ["Home", "1"]);
        const draw = pickValue(values, ["Draw", "X"]);
        const away = pickValue(values, ["Away", "2"]);
        const probs = normalizeOdds1x2(home, draw, away);
        if (probs) books.push({ bookmaker: bookmaker.name || "Bookmaker", home, draw, away, probs });
      }
    }
  }
  if (!books.length) return null;

  const avg = key => books.reduce((s, b) => s + b.probs[key], 0) / books.length;
  const best = key => books.reduce((top, b) => (b[key] > top.odd ? { odd: b[key], bookmaker: b.bookmaker } : top),
    { odd: 0, bookmaker: "" });

  return {
    bookmakers: books.length,
    market: { home: avg("home"), draw: avg("draw"), away: avg("away") },
    best: { home: best("home"), draw: best("draw"), away: best("away") }
  };
}
