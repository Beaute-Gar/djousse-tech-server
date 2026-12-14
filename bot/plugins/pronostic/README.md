# DJOUSSE-TECH-MD — PRONOSTIC ENGINE

Module de génération de pronostics football à intégrer dans DJOUSSE-TECH-MD.
La commande publique est **`.pronostic`** (et non `.promo`).

> Ce dépôt est un module d'intégration. OpenCode doit l'adapter au chargeur de plugins,
> au format des commandes, aux imports Baileys et au système de stockage réellement
> présents dans le dépôt principal. Ne pas inventer une interface d'intégration :
> inspecter d'abord le projet.

## Objectifs et décisions

- Football uniquement.
- Niveau d'analyse avancé, avec sélection dynamique du nombre de matchs.
- Affichage dans la conversation WhatsApp uniquement : `AUTO_PUBLISH=false`.
- Données provenant des API configurées, sans matchs, cotes ou statistiques inventés.
- Si les données sont insuffisantes, afficher une explication et ne pas fabriquer de ticket.
- Les probabilités sont des estimations statistiques, jamais des garanties.
- Pas de mise automatique, pas de placement de pari, pas de promesse de gain.

## Commandes attendues

| Commande | Comportement |
|---|---|
| `.pronostic` | Génère un ticket dynamique pour les prochaines rencontres éligibles |
| `.pronostic 5` | Limite la sélection à 5 matchs maximum |
| `.pronostic 5 1000` | Idem + simulation de gain théorique pour une mise de 1000 (illustratif) |
| `.pronostic analyse` | Affiche tous les matchs examinés, retenus ou rejetés, avec la raison |
| `.pronostic aide` | Affiche l'aide |

Ne pas ajouter d'alias `.promo`. Le nom unique est `.pronostic`.

## Contenu

```text
djousse-pronostic-engine/
├── index.js
├── README.md
├── package.json
├── .env.example
├── tests/            (node --test, données simulées, aucun appel réseau)
└── src/
    ├── config.js
    ├── engine.js
    ├── providers/
    │   ├── apiFootball.js
    │   ├── footballData.js
    │   └── oddsApi.js
    ├── analysis/
    │   ├── poisson.js
    │   ├── predictor.js
    │   ├── league.js
    │   └── odds.js
    ├── selection.js
    ├── formatter.js
    └── utils.js
```

## API et clés

### Source gratuite par défaut (aucune clé)

- Provider : `free` (défaut) — API publique ESPN, sans clé ni abonnement.
- Une requête par ligue et par saison fournit les résultats joués et les prochains matchs.
- Statistiques domicile/extérieur calculées à partir des vrais résultats ; cotes 1X2 réelles (DraftKings via ESPN).
- Si une donnée manque, le match est écarté : aucune statistique n'est inventée.
- Pour forcer API-Football : `PRONOSTIC_PROVIDER=apifootball` avec `APIFOOTBALL_API_KEY`.

### API-Football (source principale, mode explicite)

- Documentation : https://www.api-football.com/documentation-v3
- Inscription / plans : https://www.api-football.com/pricing
- En-tête : `x-apisports-key: ...`
- Base URL par défaut : `https://v3.football.api-sports.io`
- Endpoints utilisés :
  - `/fixtures?date=YYYY-MM-DD`
  - `/fixtures?id=FIXTURE_ID`
  - `/fixtures/statistics?fixture=FIXTURE_ID`
  - `/teams/statistics?league=LEAGUE_ID&season=YEAR&team=TEAM_ID`
  - `/standings?league=LEAGUE_ID&season=YEAR`
  - `/odds?fixture=FIXTURE_ID`

Les endpoints et leur couverture dépendent de l'abonnement, de la compétition et de la saison.
Le moteur vérifie les erreurs HTTP/API et n'assume pas que blessures, statistiques ou cotes
sont disponibles pour chaque match.

### football-data.org (complément facultatif)

- Documentation : https://www.football-data.org/documentation/quickstart
- Plans : https://www.football-data.org/pricing
- En-tête : `X-Auth-Token: ...`
- Base URL : `https://api.football-data.org/v4`
- Utilisé comme source complémentaire de calendriers et résultats lorsque la compétition est couverte.

### The Odds API (facultatif)

- Documentation : https://the-odds-api.com/liveapi/guides/v4/
- Plans : https://the-odds-api.com/pricing
- Base URL : `https://api.the-odds-api.com/v4`
- Utilisé seulement si une clé et un accès football valide sont configurés.
- Ne pas supposer que l'offre gratuite inclut le football : vérifier les sports accessibles au compte.

## Installation

1. Copier ce dossier dans le dépôt principal, par exemple `plugins/pronostic/`.
2. Fusionner `.env.example` dans le `.env` racine sans écraser les autres variables.
3. Installer/valider la version Node.js et les dépendances du bot. Ce module utilise les API natives
   `fetch` et `AbortSignal.timeout` de Node.js récent et ne nécessite aucune dépendance externe.
4. Lancer les tests de syntaxe :
   `node --check plugins/pronostic/index.js`
   puis vérifier chaque fichier `.js`.
5. OpenCode doit inspecter un plugin de commande existant et adapter uniquement l'adaptateur
   de commande à la convention du projet. Ne pas modifier le fonctionnement des autres plugins.

## Contrat d'intégration pour OpenCode

1. Lire `package.json`, le point d'entrée du bot, le chargeur de plugins et au moins deux commandes
   comparables dans DJOUSSE-TECH-MD.
2. Identifier précisément :
   - la convention d'export des commandes ;
   - la façon de récupérer le texte, le chat JID et le client Baileys ;
   - la façon d'envoyer un message (`sock.sendMessage` ou wrapper du projet) ;
   - le système de configuration et le chemin `.env` ;
   - le stockage disponible (SQLite, JSON ou autre).
3. Intégrer la commande sous le nom exact `pronostic`, sans alias `promo`.
4. Appeler `generatePronostic()` depuis `src/engine.js` et formater la réponse avec
   `formatTicket()` / `formatAnalysis()`.
5. Adapter l'envoi au wrapper existant. Ne pas créer une deuxième connexion WhatsApp,
   un second serveur ou une nouvelle instance Baileys.
6. Respecter le mode manuel : la commande répond uniquement au chat où elle a été appelée.
   Aucun envoi en masse, aucun envoi planifié, aucune publication automatique dans les groupes.
7. Ajouter les variables nécessaires au `.env` existant, sans remplacer les secrets déjà présents.
8. Ajouter au README principal une section `## Commande .pronostic` résumant :
   - les commandes disponibles ;
   - les API et variables `.env` ;
   - le fait que les données et probabilités sont indicatives ;
   - l'absence de publication automatique.
9. Ajouter `.env` au `.gitignore` si ce n'est pas déjà fait.
10. Exécuter les tests et signaler les éléments impossibles à vérifier (clés API manquantes,
    quota, couverture de ligue). Ne jamais prétendre qu'un appel réel a réussi sans l'avoir testé.

## Variables `.env`

Voir `.env.example`. Les clés sont à obtenir auprès des fournisseurs. Ne pas mettre de vraies clés
dans Git, le ZIP ou les journaux.

## Logique de prédiction

- Modèle Poisson **attaque/défense séparé domicile / extérieur** : λ domicile = attaque(dom) × défense adverse(ext) / moyenne de buts à domicile de la ligue (et symétriquement pour l'extérieur).
- Les moyennes de ligue sont **calculées depuis `/standings`** (plus de variable `PRONOSTIC_LEAGUE_AVG_GOALS`). Moins de 20 matchs dans l'échantillon : match exclu.
- **Lissage bayésien** : les moyennes d'équipe sont ramenées vers la moyenne de ligue quand l'échantillon est petit (début de saison).
- Si une statistique manque, le match est exclu plutôt que rempli avec une valeur arbitraire.
- Les cotes 1X2 (marché *Match Winner*) de tous les bookmakers sont normalisées (marge retirée) puis moyennées : c'est la probabilité du marché. La cote affichée est la **meilleure cote disponible** (bookmaker indiqué).
- Probabilité finale = `(1 − w) × modèle + w × marché` (`PRONOSTIC_MARKET_WEIGHT`, 0,5 par défaut).
- Un écart modèle/marché supérieur à `PRONOSTIC_MAX_MODEL_MARKET_GAP` écarte le match (information probablement manquante : blessures, compositions…).
- Le nul n'est jamais pronostiqué : si c'est l'issue la plus probable, le match est écarté.
- La sélection est dynamique : au plus `PRONOSTIC_MAX_MATCHES`, avec un plafond demandé optionnel. Elle ne force jamais un nombre minimum.
- Le **score de qualité des données** (0–1) combine taille d'échantillon des équipes, taille de l'échantillon de ligue, accord modèle/marché et nombre de bookmakers. Ce n'est ni une probabilité de victoire ni un taux de réussite validé.
- Les requêtes de cotes ne sont lancées que si la probabilité du modèle peut encore atteindre le seuil (économie de quota).

## Calculs financiers

- La cote combinée est le produit des cotes décimales sélectionnées.
- Le gain brut théorique = mise × cote combinée.
- Le bénéfice théorique = gain brut − mise.
- Le produit des probabilités individuelles est affiché comme approximation seulement si les
  matchs sont distincts et que l'indépendance est une hypothèse raisonnable.
- Aucune mise n'est recommandée. L'utilisateur peut laisser la mise non définie.

## Fiabilité et quotas

- Cache mémoire avec TTL (`PRONOSTIC_CACHE_TTL_SECONDS`) : une 2ᵉ commande rapprochée ne consomme pas de quota.
- Délai (`PRONOSTIC_TIMEOUT_MS`) appliqué à chaque appel, 2 reprises avec attente sur erreurs 429 / 5xx / réseau.
- Budget `PRONOSTIC_MAX_API_CALLS_PER_RUN` : si atteint, le résultat est marqué **analyse partielle**.
- Deux commandes identiques simultanées partagent la même exécution.
- `PRONOSTIC_LEAGUE_IDS` permet de limiter l'analyse aux ligues voulues (recommandé : sans filtre, le budget peut être consommé par des ligues mineures).

## Tests

```bash
npm run check   # syntaxe
npm test        # 19 tests, provider simulé, sans réseau ni clé API
```

Les tests vérifient la logique ; ils ne prouvent **pas** que l'API réelle répond comme prévu pour votre plan et vos ligues.

## Sécurité / limites

- Ne jamais journaliser les clés API.
- Mettre des délais, un cache et une limite de requêtes.
- Respecter les quotas et conditions d'utilisation des fournisseurs.
- Les matchs en direct sont exclus de la génération pré-match.
- Les cotes absentes ne sont pas inventées. Sans cotes, les estimations peuvent être affichées
  mais aucun gain potentiel ne doit être calculé.
- Afficher le timestamp de collecte et la source des données.
- Les paris sont réservés aux adultes selon les lois locales. Le bot ne doit pas encourager
  une personne mineure à parier.
