'use strict';

/**
 * web-search.js — recherche d'informations web SANS cle API.
 * Deux sources, essayees dans l'ordre :
 *  1. Wikipedia (REST, fr puis en) : fiable et structure ;
 *  2. DuckDuckGo Lite (HTML) : resultats generaux, parsing tolerant.
 * Retourne une liste de sources { title, snippet, url }.
 */

const TIMEOUT = 12000;

const fetchJson = async (url) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'DJOUSSE-TECH-bot/1.0' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
};

const fetchText = async (url) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'DJOUSSE-TECH-bot/1.0' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
};

const stripTags = (html) => String(html || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ')
  .trim();

/* ------------------------------ Wikipedia ------------------------------ */

async function wikipedia(query, lang = 'fr') {
  const search = await fetchJson(
    `https://${lang}.wikipedia.org/w/rest.php/v1/search/page?q=${encodeURIComponent(query)}&limit=2`
  );
  const hits = (search && search.pages) || [];
  const out = [];
  for (const hit of hits) {
    try {
      const sum = await fetchJson(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.key)}`);
      if (sum && sum.extract) {
        out.push({
          title: sum.title || hit.title,
          snippet: sum.extract.slice(0, 600),
          url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(hit.key)}`
        });
      }
    } catch (e) { /* page suivante */ }
    if (out.length >= 2) break;
  }
  return out;
}

/* --------------------------- DuckDuckGo Lite --------------------------- */

async function duckduckgo(query) {
  const html = await fetchText(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`);
  // Les resultats "lite" sont une table : liens puis extraits.
  const results = [];
  const linkRe = /<a[^>]+class="result-link"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snippetRe = /<td[^>]+class="result-snippet"[^>]*>([\s\S]*?)<\/td>/g;
  const links = [];
  let m;
  while ((m = linkRe.exec(html)) && links.length < 4) {
    links.push({ url: decodeURIComponent(m[1]), title: stripTags(m[2]) });
  }
  const snippets = [];
  while ((m = snippetRe.exec(html)) && snippets.length < 4) {
    snippets.push(stripTags(m[1]));
  }
  links.forEach((l, i) => {
    if (l.title) results.push({ title: l.title, snippet: snippets[i] || '', url: l.url });
  });
  return results;
}

/* ------------------------------ Public ------------------------------ */

// Recherche multi-sources ; ne leve pas : retourne ce qu'elle trouve.
async function search(queries, limit = 4) {
  const list = (Array.isArray(queries) ? queries : [queries]).filter(Boolean).slice(0, 3);
  const seen = new Set();
  const out = [];
  for (const q of list) {
    for (const source of [
      () => wikipedia(q, 'fr'),
      () => wikipedia(q, 'en'),
      () => duckduckgo(q)
    ]) {
      try {
        const hits = await source();
        for (const hit of hits) {
          const key = (hit.url || hit.title).toLowerCase();
          if (hit.snippet && !seen.has(key)) {
            seen.add(key);
            out.push(hit);
          }
        }
      } catch (e) { /* source suivante */ }
      if (out.length >= limit) return out.slice(0, limit);
    }
  }
  return out.slice(0, limit);
}

module.exports = { search, wikipedia, duckduckgo };
