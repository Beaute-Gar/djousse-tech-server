import { generatePronostic } from "./src/engine.js";
import { formatTicket, formatAnalysis } from "./src/formatter.js";

const HELP = [
  "╭┄┄『 COMMANDE .PRONOSTIC 』┄❍",
  "│ .pronostic — ticket dynamique",
  "│ .pronostic 5 — maximum 5 matchs",
  "│ .pronostic 5 1000 — + simulation de gain pour une mise de 1000",
  "│ .pronostic analyse — diagnostic des données",
  "│ .pronostic aide — cette aide",
  "│ Publication automatique désactivée.",
  "╰┄┄┄┄┄┄┄┄┄┄┄┄⪼"
].join("\n");

/** Analyse les arguments : texte brut ou tableau, après ".pronostic". */
export function parseArgs(args) {
  const text = Array.isArray(args) ? args.join(" ") : String(args ?? "");
  const tokens = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out = { help: false, analyse: false, requestedMax: null, stake: null, unknown: [] };
  const numbers = [];
  for (const t of tokens) {
    if (["aide", "help"].includes(t)) out.help = true;
    else if (["analyse", "analyze", "analysis"].includes(t)) out.analyse = true;
    else if (t === "mise") continue;
    else if (/^\d+([.,]\d+)?$/.test(t)) numbers.push(Number(t.replace(",", ".")));
    else out.unknown.push(t);
  }
  if (numbers.length) out.requestedMax = Math.max(1, Math.min(30, Math.floor(numbers[0])));
  if (numbers.length > 1 && numbers[1] > 0 && numbers[1] <= 1e9) out.stake = numbers[1];
  return out;
}

/**
 * Cœur de commande indépendant du framework.
 * L'adaptateur DJOUSSE-TECH-MD doit fournir :
 *   args  : string[] ou texte après ".pronostic"
 *   reply : async (text) => envoie le texte dans le chat courant UNIQUEMENT
 */
export async function handlePronostic({ args = [], reply }) {
  if (typeof reply !== "function") {
    throw new TypeError("L'adaptateur DJOUSSE doit fournir reply(text).");
  }

  const opts = parseArgs(args);
  if (opts.help || opts.unknown.length) return reply(HELP);

  try {
    const result = await generatePronostic({ requestedMax: opts.requestedMax });
    if (!result.ok) return reply(result.message);
    if (opts.analyse) return reply(formatAnalysis(result.analysed, {
      truncated: result.truncated,
      seasonPlanBlocked: result.seasonPlanBlocked
    }));
    return reply(formatTicket(result, {
      currency: process.env.PRONOSTIC_CURRENCY || "FCFA",
      timezone: process.env.PRONOSTIC_TIMEZONE || "Africa/Douala",
      stake: opts.stake
    }));
  } catch (error) {
    return reply(`Impossible de générer le ticket : ${error.message}`);
  }
}

export { generatePronostic };
