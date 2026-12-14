import test from "node:test";
import assert from "node:assert/strict";
import { outcomeProbabilities } from "../src/analysis/poisson.js";
import { predictFromTeamStats, computeDataQuality } from "../src/analysis/predictor.js";
import { leagueAveragesFromStandings } from "../src/analysis/league.js";
import { extractOdds1x2, normalizeOdds1x2 } from "../src/analysis/odds.js";
import { selectCandidates } from "../src/selection.js";
import { teamStats, makeStandings, oddsResponse } from "./helpers.js";

test("poisson: les trois issues somment à 1", () => {
  const p = outcomeProbabilities(1.6, 1.1);
  assert.ok(Math.abs(p.home + p.draw + p.away - 1) < 1e-9);
  assert.ok(p.home > p.away);
});

test("league: moyennes calculées, null si échantillon insuffisant", () => {
  const avg = leagueAveragesFromStandings(makeStandings(12));
  assert.ok(Math.abs(avg.home - 1.5) < 1e-9);
  assert.ok(Math.abs(avg.away - 1.2) < 1e-9);
  assert.equal(leagueAveragesFromStandings(makeStandings(1)), null);
  assert.equal(leagueAveragesFromStandings([]), null);
});

test("predictor: équipes moyennes => λ égaux aux moyennes de ligue", () => {
  const avgTeam = teamStats({ forHome: 1.5, againstHome: 1.2, forAway: 1.2, againstAway: 1.5 });
  const r = predictFromTeamStats(avgTeam, avgTeam, { home: 1.5, away: 1.2, matches: 120 });
  assert.ok(r.available);
  assert.ok(Math.abs(r.lambdaHome - 1.5) < 1e-9);
  assert.ok(Math.abs(r.lambdaAway - 1.2) < 1e-9);
});

test("predictor: données manquantes => indisponible (rien d'inventé)", () => {
  const r = predictFromTeamStats(null, teamStats({ forHome: 1, againstHome: 1, forAway: 1, againstAway: 1 }), { home: 1.5, away: 1.2 });
  assert.equal(r.available, false);
});

test("predictor: le lissage limite l'effet d'un petit échantillon", () => {
  const hot = teamStats({ forHome: 4, againstHome: 0.2, forAway: 4, againstAway: 0.2, home: 3, away: 3 });
  const avg = teamStats({ forHome: 1.5, againstHome: 1.2, forAway: 1.2, againstAway: 1.5 });
  const r = predictFromTeamStats(hot, avg, { home: 1.5, away: 1.2, matches: 120 });
  assert.ok(r.available);
  assert.ok(r.lambdaHome < 3.5);
});

test("odds: marché 1X2 extrait, marge retirée, meilleure cote", () => {
  const m = extractOdds1x2(oddsResponse(2.0, 3.4, 3.8));
  assert.ok(m);
  assert.ok(Math.abs(m.market.home + m.market.draw + m.market.away - 1) < 1e-9);
  assert.equal(m.best.home.odd, 2.0);
  assert.equal(extractOdds1x2([]), null);
  assert.equal(normalizeOdds1x2(1, 3, 3), null);
});

test("odds: ignore les autres marchés", () => {
  const rows = [{ bookmakers: [{ name: "X", bets: [{ id: 5, name: "Goals Over/Under", values: [{ value: "Home", odd: "2.0" }] }] }] }];
  assert.equal(extractOdds1x2(rows), null);
});

test("qualité: bornée entre 0 et 1 et croissante avec l'échantillon", () => {
  const low = computeDataQuality({ sample: { home: 3, away: 3, league: 30 }, gap: 0.1, bookmakers: 1 });
  const high = computeDataQuality({ sample: { home: 20, away: 20, league: 200 }, gap: 0.02, bookmakers: 5 });
  assert.ok(low >= 0 && high <= 1 && high > low);
});

test("sélection: seuils, plafond et doublons", () => {
  const c = (id, p, q, odds = 1.8) => ({ fixtureId: id, status: "NS", probability: p, dataQuality: q, odds, selectionScore: p * q });
  const out = selectCandidates([c(1, 0.7, 0.9), c(2, 0.5, 0.9), c(3, 0.6, 0.5), c(4, 0.65, 0.8), c(4, 0.65, 0.8), c(5, 0.6, 0.8, 1)],
    { minProbability: 0.52, minDataQuality: 0.65, requestedMax: 1 });
  assert.deepEqual(out.map(x => x.fixtureId), [1]);
});
