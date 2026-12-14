import { round, formatNumber } from "./utils.js";

const pct = x => `${round(x * 100, 1)}%`;

export function formatTicket(ticket, { currency = "FCFA", timezone = "Africa/Douala", stake = null } = {}) {
  if (!ticket.matches.length) {
    const lines = [
      "╭┄┄『 DJOUSSE TECH • PRONOSTIC 』┄❍",
      "│ Aucun match ne satisfait actuellement les critères de qualité.",
      "│ Réessaie plus tard ou consulte .pronostic analyse."
    ];
    if (ticket.truncated) lines.push("│ ⚠️ Budget de requêtes atteint : analyse partielle.");
    if (ticket.seasonPlanBlocked) {
      lines.push("│ ⚠️ Offre gratuite API-Football : saison actuelle non couverte (2022-2024).");
      lines.push("│    Passe à une offre supérieure pour les saisons récentes.");
    }
    lines.push("╰┄┄┄┄┄┄┄┄┄┄┄┄⪼");
    return lines.join("\n");
  }

  const money = x => `${formatNumber(x)} ${currency}`;
  const lines = [
    "╭┄┄『 𝙿𝚁𝙾𝙽𝙾𝚂𝚃𝙸𝙲 • DJOUSSE TECH 』┄❍",
    `│ 📅 Collecte : ${ticket.generatedAt} • ${timezone}`,
    `│ 🔎 Source : ${(ticket.sources || ["API-Football"]).join(", ")}`,
    "│",
    `│ ▸ COMBINÉ (${ticket.matches.length} MATCH${ticket.matches.length > 1 ? "S" : ""})`,
    "│"
  ];

  for (const m of ticket.matches) {
    lines.push(
      `│ • ${m.kickoff ?? m.time} | ${m.home} vs ${m.away}`,
      ...(m.league ? [`│   🏆 ${m.league}`] : []),
      `│   🎯 Prono : ${m.pick}`,
      `│   🏦 Cote : ${m.odds.toFixed(2)}${m.bookmaker ? ` (${m.bookmaker})` : ""}`,
      `│   📊 Estimation : ${pct(m.probability)}` +
        (m.modelProbability != null ? ` (modèle ${pct(m.modelProbability)} • marché ${pct(m.marketProbability)})` : "")
    );
  }

  lines.push(
    "│",
    `│ 📈 Cote totale : ${ticket.combinedOdds ? round(ticket.combinedOdds, 2) : "Indisponible"}`,
    `│ 📊 Probabilité combinée indicative : ${ticket.combinedProbability ? pct(ticket.combinedProbability) : "Indisponible"}`
  );

  if (stake && ticket.combinedOdds) {
    const gross = stake * ticket.combinedOdds;
    lines.push(
      `│ 💵 Mise illustrative : ${money(stake)}`,
      `│ 💰 Gain brut théorique : ${money(gross)}`,
      `│ ➕ Bénéfice théorique : ${money(gross - stake)}`
    );
  } else {
    lines.push("│ 💵 Mise illustrative : non définie (ex. .pronostic 5 1000)");
  }

  lines.push("│", "│ ▸ À SAVOIR");
  if (ticket.truncated) lines.push("│ ⚠️ Budget de requêtes atteint : analyse partielle.");
  if (ticket.matches.length >= 6 || (ticket.combinedProbability != null && ticket.combinedProbability < 0.2)) {
    lines.push("│ ⚠️ Plus il y a de matchs, plus la probabilité combinée chute : un seul résultat raté perd le ticket.");
  }
  lines.push(
    "│ • Les probabilités sont des estimations, pas des certitudes.",
    "│ • Les cotes peuvent changer ou être suspendues.",
    "│ • Vérifie les compositions et les informations avant le coup d'envoi.",
    "│ • Ne mise jamais de l'argent nécessaire à tes besoins.",
    "│ ⚠️ Paris réservés aux adultes (18+), selon la loi locale.",
    "╰┄┄┄┄┄┄┄┄┄┄┄┄⪼"
  );
  return lines.join("\n");
}

/** Diagnostic : tous les matchs examinés, avec la raison de rétention ou de rejet. */
export function formatAnalysis(analysed = [], { truncated = false, seasonPlanBlocked = false, limit = 20 } = {}) {
  if (!analysed.length) return "Aucun match analysable avec les données actuellement disponibles.";
  const order = { retenu: 0, rejeté: 1 };
  const sorted = [...analysed].sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2));
  const kept = analysed.filter(m => m.status === "retenu").length;

  const lines = [
    "╭┄┄『 ANALYSE PRONOSTIC 』┄❍",
    `│ ${analysed.length} match(s) examiné(s) • ${kept} retenu(s)`
  ];
  if (truncated) lines.push("│ ⚠️ Budget de requêtes atteint : analyse partielle.");
  if (seasonPlanBlocked) lines.push("│ ⚠️ Offre gratuite API-Football : saisons 2022-2024 uniquement.");
  sorted.slice(0, limit).forEach(m => {
    lines.push(`│ ${m.status === "retenu" ? "✅" : "❌"} ${m.home} vs ${m.away}${m.league ? ` (${m.league})` : ""}`,
      `│    ${m.reason || "Données disponibles"}`);
  });
  if (sorted.length > limit) lines.push(`│ … ${sorted.length - limit} autre(s) non affiché(s)`);
  lines.push("╰┄┄┄┄┄┄┄┄┄┄┄┄⪼");
  return lines.join("\n");
}
