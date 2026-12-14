# DJOUSSE-TECH-APK — Dépôt de déploiement Solare

## Structure du dépôt

```
/home/container/
├── index.js              # Point d'entrée (require('./server/index.js'))
├── package.json          # Dépendances Node.js
├── .env.example          # Modèle de configuration
├── server/               # API serveur complet
│   ├── engine/           # worker.js (1 PID + 1 worker_thread par user)
│   ├── routes/           # health, access, me, admin
│   ├── sessions/         # manager.js (cycle de vie workers)
│   └── tools/            # hash-code.js
└── bot/                  # Moteur WhatsApp existant
    ├── index.js
    ├── src/              # commandes, handlers, lib, etc.
    └── plugins/          # plugins additionnels
```

## Fichiers inclus

- `index.js` — Point d'entrée : `require('./server/index.js');`
- `package.json` — Dépendances (sans baileys, avec ffmpeg-static)
- `.env.example` — Modèle de configuration
- `server/` — API REST + WebSocket (health, access, me, sessions, groupes, protections, etc.)
- `bot/` — Moteur WhatsApp complet (commandes, groupes, protections, réactions)

## Commande de démarrage

Le panneau Solare utilise cette commande au démarrage :

```bash
if [[ -f /home/container/package.json ]]; then npm install --omit=dev --no-audit --no-fund; fi; node /home/container/index.js
```

Note : La seconde condition `if [[ -n "" ]]` est toujours fausse (chaîne vide), elle ne fera donc jamais de deuxième installation de dépendances.

## Configuration requise

1. **Docker Image** : Node.js 22
2. **Main file** : `index.js`
3. **Extra npm packages** : Laisser vide (déjà dans package.json)

## Étapes de déploiement sur Solare

1. Téléverser ce dépôt dans `/home/container` sur Solare
2. Le panneau exécutera automatiquement `npm install --omit=dev`
3. Démarrez le serveur : `node /home/container/index.js`
4. Vérifier : `http://votre-ip:26517/health`

## Configuration .env

Copiez `.env.example` vers `.env` et configurez :

```env
ACCESS_CODE=votre-code-secret
ADMIN_TOKEN=votre-jeton-admin
MAX_SLOTS=4
```

## Dossiers importants

- **`server/engine/worker.js`** : Isole chaque utilisateur dans `storage/users/<slotId>/`
- **`server/routes/me.js`** : Toutes les API `/me/*`
- **`bot/src/commandes/02-groupe/`** : Commandes groupes/protections
- **`www/js/server-link.js`** : Transport REST + WebSocket