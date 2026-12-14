// Données SIMULÉES pour les tests uniquement (aucun appel réseau).
export const teamStats = ({ forHome, againstHome, forAway, againstAway, home = 12, away = 12 }) => ({
  goals: {
    for: { average: { home: String(forHome), away: String(forAway) } },
    against: { average: { home: String(againstHome), away: String(againstAway) } }
  },
  fixtures: { played: { home, away } }
});

export const standingsRow = (id, played = 10, hf = 15, af = 12) => ({
  team: { id },
  all: { played: played * 2 },
  home: { played, goals: { for: hf } },
  away: { played, goals: { for: af } }
});

export const makeStandings = (teams = 12) => [{
  league: { standings: [Array.from({ length: teams }, (_, i) => standingsRow(i + 1))] }
}];

export const oddsResponse = (home, draw, away, name = "BookA") => [{
  bookmakers: [{
    name,
    bets: [{ id: 1, name: "Match Winner", values: [
      { value: "Home", odd: String(home) }, { value: "Draw", odd: String(draw) }, { value: "Away", odd: String(away) }
    ] }]
  }]
}];

export const fixture = (id, homeId, awayId, date) => ({
  fixture: { id, date, status: { short: "NS" } },
  league: { id: 39, season: 2026, name: "Ligue Test" },
  teams: { home: { id: homeId, name: `Home${id}` }, away: { id: awayId, name: `Away${id}` } }
});
