import test from "node:test";
import assert from "node:assert/strict";
import { generatePronostic } from "../src/engine.js";
import { BudgetError } from "../src/providers/apiFootball.js";
import { parseArgs, handlePronostic } from "../index.js";
import { formatTicket, formatAnalysis } from "../src/formatter.js";
import { teamStats, makeStandings, oddsResponse, fixture } from "./helpers.js";

const NOW = new Date("2026-11-24T08:00:00Z");
const strong = teamStats({ forHome: 2.4, againstHome: 0.7, forAway: 2.0, againstAway: 0.9 });
const weak = teamStats({ forHome: 0.9, againstHome: 1.8, forAway: 0.7, againstAway: 2.0 });

const fakeProvider = (overrides = {}) => ({
  calls: 0, cacheHits: 0,
  fixtures: async () => [fixture(1, 10, 20, "2026-11-24T15:00:00Z")],
  standings: async () => makeStandings(12),
  teamStatistics: async (_l, _s, team) => (team === 10 ? strong : weak),
  odds: async () => oddsResponse(1.45, 4.5, 7.0),
  ...overrides
});
const env = { APIFOOTBALL_API_KEY: "test", PRONOSTIC_MIN_DATA_QUALITY: "0.5" };

test("moteur: produit un ticket cohérent avec le provider simulé", async () => {
  const r = await generatePronostic({ env, provider: fakeProvider(), now: NOW });
  assert.ok(r.ok);
  assert.equal(r.matches.length, 1);
  const m = r.matches[0];
  assert.equal(m.outcome, "home");
  assert.ok(m.probability > 0.52 && m.probability < 1);
  assert.equal(r.combinedOdds, m.odds);
  assert.equal(r.analysed[0].status, "retenu");
});

test("moteur: cotes absentes => aucun ticket, raison conservée", async () => {
  const r = await generatePronostic({ env, provider: fakeProvider({ odds: async () => [] }), now: NOW });
  assert.equal(r.matches.length, 0);
  assert.match(r.analysed[0].reason, /Cotes 1X2 indisponibles/);
});

test("moteur: stats d'équipe absentes => match écarté sans invention", async () => {
  const r = await generatePronostic({ env, provider: fakeProvider({ teamStatistics: async () => null }), now: NOW });
  assert.equal(r.matches.length, 0);
});

test("moteur: écart modèle/marché excessif => écarté", async () => {
  const r = await generatePronostic({ env, provider: fakeProvider({ odds: async () => oddsResponse(4.0, 3.5, 1.8) }), now: NOW });
  assert.equal(r.matches.length, 0);
  assert.match(r.analysed[0].reason, /Écart modèle\/marché|Probabilité/);
});

test("moteur: matchs déjà commencés ou live exclus", async () => {
  const live = fixture(2, 10, 20, "2026-11-24T15:00:00Z");
  live.fixture.status.short = "1H";
  const past = fixture(3, 10, 20, "2026-11-24T06:00:00Z");
  const r = await generatePronostic({ env, provider: fakeProvider({ fixtures: async () => [live, past] }), now: NOW });
  assert.equal(r.analysed.length, 0);
});

test("moteur: budget épuisé => résultat partiel signalé", async () => {
  const r = await generatePronostic({ env, provider: fakeProvider({ standings: async () => { throw new BudgetError(); } }), now: NOW });
  assert.ok(r.ok);
  assert.equal(r.truncated, true);
});

test("moteur: clé manquante => message clair", async () => {
  const r = await generatePronostic({ env: {}, now: NOW });
  assert.equal(r.ok, false);
  assert.match(r.message, /APIFOOTBALL_API_KEY/);
});

test("args: nombre max, mise, aide, inconnu", () => {
  assert.deepEqual(parseArgs("5 1000").requestedMax, 5);
  assert.equal(parseArgs("5 1000").stake, 1000);
  assert.equal(parseArgs(["analyse"]).analyse, true);
  assert.equal(parseArgs("999").requestedMax, 30);
  assert.equal(parseArgs("aide").help, true);
  assert.deepEqual(parseArgs("promo").unknown, ["promo"]);
});

test("commande: aide et argument inconnu répondent l'aide, sans appel API", async () => {
  const out = [];
  await handlePronostic({ args: "blabla", reply: async t => out.push(t) });
  assert.match(out[0], /COMMANDE \.PRONOSTIC/);
});

test("formateur: calcul de gain théorique et avertissements", async () => {
  const r = await generatePronostic({ env, provider: fakeProvider(), now: NOW });
  const text = formatTicket(r, { stake: 1000 });
  assert.match(text, /Gain brut théorique/);
  assert.match(text, /18\+/);
  assert.doesNotMatch(formatTicket(r), /Gain brut/);
  assert.match(formatAnalysis(r.analysed), /✅/);
});
