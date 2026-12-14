'use strict';

const style = require('../../config/style');
const {
  getTodayMatches,
  timeInTz,
  dateInTz,
  dateLabelInTz,
  DEFAULT_TZ
} = require('../../lib/promo');
const { attachSharp, blendProb } = require('../../lib/sharpOdds');

const MAX_MATCHES = Math.max(1, Math.min(50, Number(process.env.PROMO_MAX_MATCHES) || 20));
const PICK_LABEL = { home: '1 (Domicile)', draw: 'X (Nul)', away: '2 (Extérieur)' };

function validProbability(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

function pct(value) {
  const n = validProbability(value);
  return n == null ? '—' : `${(n * 100).toFixed(1)}%`;
}

function getProbabilities(match) {
  const model = match && match.probs && typeof match.probs === 'object' ? match.probs : {};
  const market = match && match.sharp && match.sharp.probs ? match.sharp.probs : null;
  const result = {};
  for (const key of ['home', 'draw', 'away']) {
    const p = blendProb(model[key], market && market[key]);
    result[key] = validProbability(p);
  }

  // Ne pas afficher de probabilités partielles comme si elles formaient un modèle complet.
  if (Object.values(result).some(v => v == null)) return null;
  const sum = result.home + result.draw + result.away;
  if (!Number.isFinite(sum) || sum <= 0) return null;

  // Normalisation pour éviter les écarts d'arrondi entre sources.
  return {
    home: result.home / sum,
    draw: result.draw / sum,
    away: result.away / sum
  };
}

function prepareMatch(match) {
  const probabilities = getProbabilities(match);
  if (!probabilities) return null;

  const ranked = Object.entries(probabilities).sort((a, b) => b[1] - a[1]);
  const [favorite, favoriteProbability] = ranked[0];

  return {
    league: String(match.league || 'Autres'),
    home: String(match.home || 'Équipe domicile'),
    away: String(match.away || 'Équipe extérieure'),
    kickoff: match.kickoff ? new Date(match.kickoff) : null,
    probabilities,
    favorite,
    favoriteProbability,
    source: match.sharp && match.sharp.source ? match.sharp.source : 'Modèle / données disponibles'
  };
}

function renderMatch(match, index, tz) {
  const kickoff = match.kickoff && !Number.isNaN(match.kickoff.getTime())
    ? timeInTz(match.kickoff, tz)
    : 'Heure indisponible';

  return [
    style.title(`${index + 1}. ${match.league}`),
    style.row(`⚽ ${match.home} vs ${match.away}`),
    style.row(`🕒 ${kickoff} • ${tz}`),
    style.row(`1 : ${pct(match.probabilities.home)}  |  X : ${pct(match.probabilities.draw)}  |  2 : ${pct(match.probabilities.away)}`),
    style.row(`📊 Tendance statistique : ${PICK_LABEL[match.favorite]} (${pct(match.favoriteProbability)})`),
    style.row(`ℹ️ Source : ${match.source}`),
    style.blank()
  ];
}

async function buildReport() {
  const result = await getTodayMatches({ tz: DEFAULT_TZ });
  const matches = Array.isArray(result && result.matches) ? result.matches : [];

  // La source de marché est facultative : son indisponibilité ne bloque pas le rapport.
  await attachSharp(matches).catch(() => matches);

  const analysed = matches
    .filter(match => !(match.live && (match.live.finished || match.live.cancelled)))
    .map(prepareMatch)
    .filter(Boolean)
    .sort((a, b) => b.favoriteProbability - a.favoriteProbability)
    .slice(0, MAX_MATCHES);

  return { result, analysed };
}

module.exports = {
  name: 'promo',
  aliases: ['pronostic', 'pronostics', 'prono', 'pronos', 'tips', 'cotes', 'odds'],
  category: 'recherche',
  description: 'Analyse statistique des matchs et probabilités 1X2',
  async execute(sock, m, from) {
    try {
      await sock.sendMessage(from, {
        text: style.renderInfo([style.tInfo('commands.cmd_069')])
      }, { quoted: m });

      const { result, analysed } = await buildReport();
      const date = result && result.date ? result.date : dateInTz(new Date(), 'UTC');
      const dateLabel = dateLabelInTz(new Date(`${date}T12:00:00Z`), DEFAULT_TZ);

      if (!analysed.length) {
        return sock.sendMessage(from, {
          text: style.renderInfo([
            style.tInfo('commands.cmd_082'),
            style.tInfo('commands.cmd_228'),
            style.tInfo('commands.cmd_278')
          ])
        }, { quoted: m });
      }

      const lines = [
        style.frameHeader('ANALYSE FOOTBALL • 1X2'),
        style.row(`📅 ${dateLabel} • ${DEFAULT_TZ}`),
        style.row(`📚 ${analysed.length} match(s) analysé(s)`),
        style.blank()
      ];

      analysed.forEach((match, index) => lines.push(...renderMatch(match, index, DEFAULT_TZ)));
      lines.push(style.row('⚠️ Les pourcentages sont des estimations, pas des certitudes ni des garanties.'));
      lines.push(style.row('Les probabilités dépendent de la qualité et de la fraîcheur des sources.'));
      lines.push(style.frameFooter());

      await sock.sendMessage(from, { text: lines.join('\n') }, { quoted: m });
    } catch (error) {
      console.error('[PROMO]', error && error.stack ? error.stack : error);
      await sock.sendMessage(from, {
        text: style.renderError([style.tError('commands.cmd_123') + (error && error.message ? error.message : 'inconnue')])
      }, { quoted: m });
    }
  }
};
