'use strict';

// Sources publiques football-data.co.uk.
// Les colonnes disponibles varient selon le fichier : la provenance est conservée
// afin de ne jamais présenter automatiquement une cote moyenne comme une cote Pinnacle.

const URLS = [
  'https://www.football-data.co.uk/fixtures.csv',
  'https://www.football-data.co.uk/new_league_fixtures.csv'
];

const CACHE_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 12000;
const SHARP_WEIGHT = 0.7;
let cache = { at: 0, rows: [] };

const ALIASES = {
  psg: 'parissaintgermain',
  parissg: 'parissaintgermain',
  atleticomadrid: 'atleticodemadrid',
  athleticbilbao: 'athleticclub',
  intermilan: 'inter',
  internazionale: 'inter',
  bayern: 'bayernmunchen',
  bayernmunich: 'bayernmunchen',
  leverkusen: 'bayerleverkusen',
  dortmund: 'borussiadortmund',
  manutd: 'manchesterunited',
  manunited: 'manchesterunited',
  mancity: 'manchestercity'
};

function stripName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|afc|as|ss|us|cd|ud|sv|fk|sk|club)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

function canon(value) {
  const name = stripName(value);
  return ALIASES[name] || name;
}

function sameTeam(a, b) {
  const x = canon(a);
  const y = canon(b);
  return Boolean(x && y && x === y);
}

// Parseur CSV prenant en charge les virgules, guillemets échappés et retours à la ligne.
function parseCsv(text) {
  const source = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];

    if (ch === '"') {
      if (quoted && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (ch === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some(value => String(value).trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length || row.length) {
    row.push(cell);
    if (row.some(value => String(value).trim() !== '')) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows.shift().map(value => String(value).trim());
  return rows.map(cells => {
    const item = {};
    headers.forEach((header, index) => {
      item[header] = cells[index] == null ? '' : String(cells[index]).trim();
    });
    return item;
  });
}

function parseFixtureDate(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;

  let match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (match) {
    let year = Number(match[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    const date = new Date(Date.UTC(year, Number(match[2]) - 1, Number(match[1])));
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }

  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function triple(row, keys) {
  const values = keys.map(key => Number(row[key]));
  return values.every(value => Number.isFinite(value) && value > 1)
    ? { home: values[0], draw: values[1], away: values[2] }
    : null;
}

function devig(odds) {
  if (!odds || !['home', 'draw', 'away'].every(key =>
    Number.isFinite(Number(odds[key])) && Number(odds[key]) > 1
  )) return null;

  const inverse = {
    home: 1 / Number(odds.home),
    draw: 1 / Number(odds.draw),
    away: 1 / Number(odds.away)
  };
  const sum = inverse.home + inverse.draw + inverse.away;
  if (!Number.isFinite(sum) || sum <= 0) return null;

  return {
    home: inverse.home / sum,
    draw: inverse.draw / sum,
    away: inverse.away / sum
  };
}

function selectOdds(row) {
  const candidates = [
    { keys: ['PSH', 'PSD', 'PSA'], source: 'Pinnacle' },
    { keys: ['PH', 'PD', 'PA'], source: 'Pinnacle' },
    { keys: ['AvgH', 'AvgD', 'AvgA'], source: 'Moyenne des bookmakers' },
    { keys: ['B365H', 'B365D', 'B365A'], source: 'Bet365' }
  ];

  for (const candidate of candidates) {
    const odds = triple(row, candidate.keys);
    if (odds) return { odds, source: candidate.source };
  }
  return null;
}

async function fetchText(url) {
  if (typeof fetch !== 'function' || typeof AbortController !== 'function') return '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'text/csv,*/*' }
    });
    if (!response.ok) return '';
    return await response.text();
  } catch (_) {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function loadFixtures({ force = false } = {}) {
  if (!force && Date.now() - cache.at < CACHE_MS) return cache.rows;

  const texts = await Promise.all(URLS.map(fetchText));
  const rows = [];
  const seen = new Set();

  for (const csv of texts) {
    for (const row of parseCsv(csv)) {
      const home = row.HomeTeam || row.Home;
      const away = row.AwayTeam || row.Away;
      if (!home || !away) continue;

      const selected = selectOdds(row);
      if (!selected) continue;

      const best = triple(row, ['MaxH', 'MaxD', 'MaxA']) || selected.odds;
      const date = parseFixtureDate(row.Date || row.date || row.Kickoff || '');
      const key = `${date || ''}|${canon(home)}|${canon(away)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const probabilities = devig(selected.odds);
      if (!probabilities) continue;

      rows.push({
        date,
        home,
        away,
        odds: selected.odds,
        best,
        probs: probabilities,
        source: selected.source
      });
    }
  }

  cache = { at: Date.now(), rows };
  return rows;
}

function utcDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

// Ajoute .sharp uniquement lorsqu'un seul match correspondant est trouvé.
// Une correspondance ambiguë est ignorée plutôt que de rattacher de mauvaises cotes.
async function attachSharp(items) {
  if (!Array.isArray(items) || !items.length) return items;
  let fixtures;

  try {
    fixtures = await loadFixtures();
  } catch (_) {
    return items;
  }

  if (!fixtures.length) return items;

  for (const item of items) {
    if (!item || !item.home || !item.away) continue;

    const itemDate = item.kickoff ? utcDate(item.kickoff) : null;
    let matches = fixtures.filter(f =>
      sameTeam(f.home, item.home) && sameTeam(f.away, item.away)
    );

    if (itemDate) {
      const dated = matches.filter(f => !f.date || f.date === itemDate);
      if (dated.length) matches = dated;
    }

    if (matches.length !== 1) continue;
    const fixture = matches[0];

    item.sharp = {
      probs: { ...fixture.probs },
      odds: { ...fixture.odds },
      best: { ...fixture.best },
      source: fixture.source,
      date: fixture.date
    };
  }

  return items;
}

function blendProb(model, market) {
  const modelValue = Number(model);
  const marketValue = Number(market);
  const validModel = Number.isFinite(modelValue) && modelValue > 0 && modelValue < 1;
  const validMarket = Number.isFinite(marketValue) && marketValue > 0 && marketValue < 1;

  if (validModel && validMarket) {
    return SHARP_WEIGHT * marketValue + (1 - SHARP_WEIGHT) * modelValue;
  }
  if (validMarket) return marketValue;
  return validModel ? modelValue : NaN;
}

module.exports = { attachSharp, blendProb, devig, sameTeam, loadFixtures, parseCsv };
