'use strict';

const style = require('../../config/style');
const {
  getTodayMatches,
  getBetBetterPicks,
  enrichWithRealOdds,
  timeInTz,
  dateInTz,
  norm,
  DEFAULT_TZ
} = require('../../lib/promo');
const { attachSharp, blendProb } = require('../../lib/sharpOdds');

// ───────── Configuration ─────────
// Mise du ticket complet (modifiable via PROMO_STAKE).
const STAKE = Math.max(100, parseInt(process.env.PROMO_STAKE || '1000', 10) || 1000);
const TZ = DEFAULT_TZ;

const PICK_KEY = { '1': 'home', N: 'draw', X: 'draw', '2': 'away' };
const PICK_LABEL = { '1': '1 (Domicile)', N: 'N (Nul)', X: 'N (Nul)', '2': '2 (Extérieur)' };

// ───────── Formatage ─────────
function fmtOdds(n) {
  const v = Number(n);
  return Number.isFinite(v) && v > 0 ? v.toFixed(2) : '-';
}

function fmtMoney(value) {
  const n = Math.max(0, Math.round(Number(value) || 0));
  // Mobile : le runtime Android n'a pas toujours Intl (ICU absent) -> fallback.
  if (typeof Intl !== 'undefined' && typeof Intl.NumberFormat === 'function') {
    try {
      return new Intl.NumberFormat('fr-FR').format(n).replace(/[\u202f\u00a0]/g, ' ');
    } catch (e) { /* fallback ci-dessous */ }
  }
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function fmtPct(value) {
  const p = Number(value);
  if (!Number.isFinite(p)) return '-';
  const pct = p * 100;
  if (pct > 0 && pct < 0.01) return '<0.01%';
  return `${pct.toFixed(2)}%`;
}

function matchKey(c) {
  return `${norm(c.home)}|${norm(c.away)}`;
}

// ───────── Picks ─────────
// Melange 70% marche Pinnacle / 30% modele, avec garde-fou si les deux divergent.
function pickFromMatch(mt) {
  const probs = mt.probs || {};
  const sharp = mt.sharp && mt.sharp.probs ? mt.sharp.probs : null;
  const entries = [
    ['1', blendProb(probs.home, sharp && sharp.home)],
    ['X', blendProb(probs.draw, sharp && sharp.draw)],
    ['2', blendProb(probs.away, sharp && sharp.away)]
  ].filter(([, p]) => Number.isFinite(p) && p > 0 && p < 1);

  if (entries.length) {
    entries.sort((a, b) => b[1] - a[1]);
    const label = entries[0][0];
    const k = PICK_KEY[label];
    const sp = sharp ? Number(sharp[k]) : NaN;
    return {
      label,
      prob: entries[0][1],
      sharp: Number.isFinite(sp) && sp > 0 && sp < 1 ? sp : null
    };
  }

  const fair = mt.odds || {};
  const oddsEntries = [
    ['1', Number(fair.home)],
    ['X', Number(fair.draw)],
    ['2', Number(fair.away)]
  ].filter(([, o]) => Number.isFinite(o) && o > 1);

  if (!oddsEntries.length) return null;
  oddsEntries.sort((a, b) => a[1] - b[1]);
  return { label: oddsEntries[0][0], prob: 1 / oddsEntries[0][1], sharp: null };
}

// Meilleure cote disponible : bookmakers reels, puis Pinnacle.
function marketOddFor(mt, pick) {
  const key = PICK_KEY[pick.label] || 'home';
  const markets = [mt.real, mt.sharp && mt.sharp.best].filter(Boolean);
  let book = null;

  for (const market of markets) {
    const value = Number(market[key]);
    if (!Number.isFinite(value) || value <= 1) continue;
    if (!book || value > Number(book[key])) book = market;
  }

  const fair = mt.odds ? Number(mt.odds[key]) : NaN;
  if (book) return { odd: Number(book[key]), book };
  if (Number.isFinite(fair) && fair > 1) return { odd: fair, book: null };
  return { odd: null, book: null };
}

function legFromBetBetter(c) {
  const odd = Number(c.odd);
  if (!Number.isFinite(odd) || odd <= 1) return null;
  const raw = String(c.pickLabel || '').trim();
  const label = raw.charAt(0).toUpperCase();
  const sharpProb = c.sharp && PICK_KEY[label] ? Number(c.sharp.probs[PICK_KEY[label]]) : NaN;
  const prob = Number(c.prob);

  return {
    kickoff: c.kickoff,
    league: c.league || '',
    home: c.home,
    away: c.away,
    pickLabel: raw || PICK_LABEL[label] || label,
    odd,
    prob: Number.isFinite(prob) && prob > 0 && prob < 1 ? prob : 1 / odd,
    sharpProb: Number.isFinite(sharpProb) && sharpProb > 0 && sharpProb < 1 ? sharpProb : null,
    sharpSource: c.sharp && c.sharp.source ? c.sharp.source : null
  };
}

// Aucun filtre de probabilite ni de cote : on prend tous les matchs disponibles.
async function getTicketLegs() {
  const legs = [];

  // Bet Better (picks varies : 1X2, double chance, handicaps, over/under).
  try {
    const betBetter = await getBetBetterPicks({ limit: 50 });
    await attachSharp(betBetter).catch(() => {});
    for (const c of betBetter || []) {
      const leg = legFromBetBetter(c);
      if (leg && leg.home && leg.away) legs.push(leg);
    }
  } catch (_) { /* source indisponible : on continue avec l'autre */ }

  // TipsAudit (1X2 avec probabilites du modele).
  try {
    const { matches } = await getTodayMatches();
    await attachSharp(matches).catch(() => {});
    const candidates = [];
    for (const mt of matches || []) {
      if (mt.live && (mt.live.cancelled || mt.live.finished)) continue;
      const pick = pickFromMatch(mt);
      if (pick) candidates.push({ mt, pick });
    }

    await enrichWithRealOdds(candidates.map(c => c.mt));

    for (const { mt, pick } of candidates) {
      const market = marketOddFor(mt, pick);
      if (!Number.isFinite(market.odd) || market.odd <= 1) continue;
      legs.push({
        kickoff: mt.kickoff,
        league: mt.league,
        home: mt.home,
        away: mt.away,
        pickLabel: PICK_LABEL[pick.label] || pick.label,
        odd: market.odd,
        prob: pick.prob,
        sharpProb: pick.sharp,
        sharpSource: mt.sharp && mt.sharp.source ? mt.sharp.source : null
      });
    }
  } catch (_) { /* source indisponible : on garde ce qu'on a */ }

  // Dedup et tri chronologique pour un ticket lisible.
  const seen = new Set();
  return legs
    .filter(l => {
      if (!l.home || !l.away || !Number.isFinite(l.odd) || l.odd <= 1) return false;
      const k = matchKey(l);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => {
      const ta = Date.parse(a.kickoff);
      const tb = Date.parse(b.kickoff);
      if (Number.isFinite(ta) && Number.isFinite(tb)) return ta - tb;
      return String(a.home).localeCompare(String(b.home));
    });
}

// ───────── Rendu : un seul ticket complet ─────────
function renderTicket(legs, dateLabel, tz) {
  const totalOdd = legs.reduce((p, l) => p * l.odd, 1);
  const totalProb = legs.reduce((p, l) => {
    const q = Number.isFinite(l.prob) && l.prob > 0 && l.prob < 1 ? l.prob : 1 / l.odd;
    return p * q;
  }, 1);
  const gain = STAKE * totalOdd;

  const lines = [
    style.frameHeader('TICKET FOOT COMPLET'),
    style.row(`📅 ${dateLabel} • ${tz}`),
    style.blank(),
    style.row(`▸ COMBINÉ (${legs.length} MATCHS)`),
    style.blank()
  ];

  for (const l of legs) {
    lines.push(style.row(`• ${timeInTz(l.kickoff, tz)} | ${l.home} vs ${l.away}`));
    lines.push(style.row(`  🎯 Prono : ${l.pickLabel}`));
    lines.push(style.row(`  🏦 Cote : ${fmtOdds(l.odd)} • 📊 ${(l.prob * 100).toFixed(1)}%`));
    if (Number.isFinite(l.sharpProb)) {
      const source = l.sharpSource && l.sharpSource !== 'Pinnacle'
        ? `Marché (${l.sharpSource})`
        : 'Marché Pinnacle';
      lines.push(style.row(`  ✅ ${source} : ${(l.sharpProb * 100).toFixed(1)}%`));
    }
    lines.push(style.blank());
  }

  lines.push(style.row(`📈 Cote totale : ${fmtOdds(totalOdd)}`));
  lines.push(style.row(`🎯 Probabilité estimée : ${fmtPct(totalProb)}`));
  lines.push(style.row(`💵 Mise : ${fmtMoney(STAKE)} → Gain : ${fmtMoney(gain)} FCFA`));
  lines.push(style.blank());
  lines.push(style.row("▸ CE QU'IL FAUT SAVOIR"));
  lines.push(style.blank());
  lines.push(style.row('• 1 / N / 2 : Domicile / Nul / Extérieur'));
  lines.push(style.row('• 1N / N2 : Double chance (2 résultats possibles)'));
  lines.push(style.row('• +1.5 Buts : Au moins 2 buts dans le match'));
  lines.push(style.row('• Combiné : Tous les matchs doivent être bons'));
  lines.push(style.row('• Bankroll : 1% à 5% max par ticket, vérifie les compos et blessés avant le match'));
  lines.push(style.blank());
  lines.push(style.row('⚠️ Plus la cote est haute, plus le risque est grand. Ne mise que ce que tu peux perdre. 18+.'));
  lines.push(style.frameFooter());

  return lines.join('\n');
}

module.exports = {
  name: 'ticket',
  aliases: ['ticketfoot', 'ticketcomplet', 'billet'],
  category: 'recherche',
  description: 'Ticket foot complet : tous les matchs du jour en un seul combiné',
  async execute(sock, m, from) {
    try {
      await sock.sendMessage(from, {
        text: style.renderInfo([style.tInfo('commands.cmd_068')])
      }, { quoted: m });

      const legs = await getTicketLegs();
      if (!legs.length) {
        return sock.sendMessage(from, {
          text: style.renderInfo([style.tInfo('commands.cmd_076'), style.tInfo('commands.cmd_279')])
        }, { quoted: m });
      }

      const text = renderTicket(legs, dateInTz(new Date(), TZ), TZ);
      return sock.sendMessage(from, { text }, { quoted: m });
    } catch (e) {
      console.error('[PROMO]', e.message);
      await sock.sendMessage(from, {
        text: style.renderError([style.tError('commands.cmd_163') + (e.message || 'inconnue')])
      }, { quoted: m });
    }
  }
};
