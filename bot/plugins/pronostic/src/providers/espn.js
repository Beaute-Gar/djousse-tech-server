import { requestJson, TtlCache, dateInTimezone } from "../utils.js";
import { BudgetError } from "./apiFootball.js";

/**
 * Provider GRATUIT (aucune clé) : API publique ESPN.
 *
 * Une seule requête par ligue et par saison donne les résultats joués ET les
 * prochains matchs. Les statistiques domicile/extérieur sont calculées à partir
 * des vrais résultats ; aucune valeur n'est inventée. Si les données manquent,
 * le moteur écarte le match.
 */
export class EspnProvider {
  constructor(config = {}, {
    timeoutMs = 12000, cache = new TtlCache(), ttlSeconds = 600, maxCalls = 80
  } = {}) {
    this.baseUrl = (config.baseUrl || "https://site.api.espn.com/apis/site/v2/sports/soccer").replace(/\/$/, "");
    this.leagues = (config.leagues || ["eng.1", "esp.1", "ita.1", "ger.1", "fra.1"]).filter(Boolean);
    this.timeoutMs = timeoutMs;
    this.cache = cache;
    this.ttlMs = ttlSeconds * 1000;
    this.maxCalls = maxCalls;
    this.calls = 0;
    this.cacheHits = 0;
    this.source = "ESPN (sources gratuites)";
    this.eventsById = new Map();
  }

  scoreNumber(value) {
    if (value == null || value === "" || value === "-") return null;
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }

  americanToDecimal(value) {
    if (value == null || value === "" || value === "-") return null;
    const n = Number(String(value).replace(/^\+/, ""));
    if (!Number.isFinite(n) || n === 0) return null;
    const decimal = n > 0 ? 1 + n / 100 : 1 + 100 / Math.abs(n);
    return decimal > 1 ? decimal : null;
  }

  async loadLeague(slug, season) {
    const cacheKey = `espn:${slug}:${season}`;
    const cached = this.cache.get(cacheKey);
    if (cached !== undefined) {
      this.cacheHits++;
      for (const e of cached.events) this.eventsById.set(String(e.id), e);
      return cached;
    }
    if (this.calls >= this.maxCalls) throw new BudgetError();
    this.calls++;

    const url = `${this.baseUrl}/${encodeURIComponent(slug)}/scoreboard?dates=${encodeURIComponent(season)}&limit=500`;
    const data = await requestJson(url, { timeoutMs: this.timeoutMs });
    const events = Array.isArray(data?.events) ? data.events : [];
    if (!events.length) throw new Error(`Aucune donnée ESPN pour ${slug} (saison ${season}).`);

    const stats = new Map();
    const ensure = id => {
      if (!stats.has(id)) {
        stats.set(id, {
          name: "",
          home: { played: 0, for: 0, against: 0 },
          away: { played: 0, for: 0, against: 0 }
        });
      }
      return stats.get(id);
    };

    for (const event of events) {
      const comp = event?.competitions?.[0];
      const type = event?.status?.type || {};
      if (!type.completed && type.name !== "STATUS_FULL_TIME") continue;
      const home = (comp?.competitors || []).find(c => c?.homeAway === "home");
      const away = (comp?.competitors || []).find(c => c?.homeAway === "away");
      const hg = this.scoreNumber(home?.score);
      const ag = this.scoreNumber(away?.score);
      if (!home?.team?.id || !away?.team?.id || hg === null || ag === null) continue;

      const h = ensure(String(home.team.id));
      const a = ensure(String(away.team.id));
      h.name = home.team.displayName || home.team.name || h.name;
      a.name = away.team.displayName || away.team.name || a.name;
      h.home.played++; h.home.for += hg; h.home.against += ag;
      a.away.played++; a.away.for += ag; a.away.against += hg;
    }

    const loaded = {
      events,
      stats,
      season: data?.leagues?.[0]?.season?.year || season,
      name: data?.leagues?.[0]?.name || slug
    };
    for (const e of events) this.eventsById.set(String(e.id), e);
    this.cache.set(cacheKey, loaded, this.ttlMs);
    return loaded;
  }

  async fixtures(date, timezone) {
    const year = new Date().getUTCFullYear();
    const out = [];
    for (const slug of this.leagues) {
      const loaded = await this.loadLeague(slug, year);
      for (const event of loaded.events) {
        const type = event?.status?.type || {};
        if (type.name !== "STATUS_SCHEDULED" || type.completed) continue;
        const localDate = dateInTimezone(new Date(event.date), timezone);
        if (localDate !== date) continue;
        const comp = event?.competitions?.[0];
        const home = (comp?.competitors || []).find(c => c?.homeAway === "home");
        const away = (comp?.competitors || []).find(c => c?.homeAway === "away");
        if (!home?.team?.id || !away?.team?.id) continue;
        out.push({
          fixture: { id: event.id, date: event.date, status: { short: "NS" } },
          teams: {
            home: { id: home.team.id, name: home.team.displayName || home.team.name },
            away: { id: away.team.id, name: away.team.displayName || away.team.name }
          },
          league: { id: slug, name: loaded.name, season: loaded.season }
        });
      }
    }
    return out;
  }

  async standings(league, season) {
    const loaded = await this.loadLeague(league, season);
    const rows = [];
    for (const [id, s] of loaded.stats) {
      rows.push({
        team: { id },
        home: { played: s.home.played, goals: { for: s.home.for } },
        away: { played: s.away.played, goals: { for: s.away.for } }
      });
    }
    return [{ league: { standings: [rows] } }];
  }

  async teamStatistics(league, season, team) {
    const loaded = await this.loadLeague(league, season);
    const s = loaded.stats.get(String(team));
    if (!s || s.home.played < 1 || s.away.played < 1) return null;
    const avg = (part, key) => s[part][key] / s[part].played;
    return {
      goals: {
        for: { average: { home: avg("home", "for"), away: avg("away", "for") } },
        against: { average: { home: avg("home", "against"), away: avg("away", "against") } }
      },
      fixtures: { played: { home: s.home.played, away: s.away.played } }
    };
  }

  async odds(fixture) {
    const event = this.eventsById.get(String(fixture));
    // ESPN renvoie `odds` comme tableau d'une entrée (parfois comme objet).
    const raw = event?.competitions?.[0]?.odds;
    const book = Array.isArray(raw) ? raw[0] : raw;
    const ml = book?.moneyline;
    if (!ml) return [];
    const pickOdd = side => this.americanToDecimal(ml?.[side]?.close?.odds ?? ml?.[side]?.open?.odds);
    const home = pickOdd("home");
    const away = pickOdd("away");
    const draw = pickOdd("draw");
    if (!home || !away || !draw) return [];
    const name = book?.provider?.displayName || book?.provider?.name || "ESPN";
    return [{
      bookmakers: [{
        name,
        bets: [{
          id: 1,
          name: "Match Winner",
          values: [
            { value: "Home", odd: home },
            { value: "Draw", odd: draw },
            { value: "Away", odd: away }
          ]
        }]
      }]
    }];
  }
}
