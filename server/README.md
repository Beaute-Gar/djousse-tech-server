# Serveur DJOUSSE TECH (API de contrôle)

API REST + WebSocket qui pilote le moteur WhatsApp embarqué (`www/nodejs`),
avec un **emplacement isolé par utilisateur** (`storage/users/<slotId>/`).

- Port : `SERVER_PORT` (panel Solare) → `PORT` → `26517`, bind `0.0.0.0`
- Aucune dépendance externe dans `server/` (Node natif uniquement)
- Interface mobile inchangée : seul le transport est branché ici

## Démarrage local

```bash
# 1. code d'accès (hash)
node server/tools/hash-code.js "MON-CODE"

# 2. .env à la racine (copier server/env.example)
#    ACCESS_CODE_HASH=..., ADMIN_TOKEN=..., MAX_SLOTS=4

# 3. lancement
node server/index.js

# 4. vérifications
curl http://127.0.0.1:26517/health
curl -X POST http://127.0.0.1:26517/access/activate \
     -H "Content-Type: application/json" -d "{\"code\":\"MON-CODE\",\"deviceName\":\"test\"}"
curl http://127.0.0.1:26517/me -H "Authorization: Bearer <token>"
```

## Déploiement Solare

1. `powershell -ExecutionPolicy Bypass -File scripts/pack-server.ps1`
2. Envoyer le `.zip` en SFTP (`ams02.solare.cc:2022`, utilisateur `djousse.ab2d130e`)
3. Extraire dans `/home/container` (le `index.js` racine devient `MAIN_FILE`)
4. Créer `.env` avec `ACCESS_CODE` (premier démarrage) + `ADMIN_TOKEN`
5. `Restart` depuis le panel, puis vérifier `http://164.152.123.70:26517/health`

## Routes

| Méthode | Route | Auth |
|---|---|---|
| GET | `/health`, `/` | publique |
| POST | `/access/activate` | code licence |
| GET | `/me`, `/me/status`, `/me/stats`, `/me/logs` | Bearer slot |
| GET/PUT | `/me/config`, `/me/protections` | Bearer slot |
| POST | `/me/bot/start|stop|restart` | Bearer slot |
| POST | `/me/whatsapp/pairing`, `/me/whatsapp/disconnect` | Bearer slot |
| GET | `/me/sessions`, `/me/groups`, `/me/events` | Bearer slot |
| GET/POST/DELETE | `/admin/slots…`, `/admin/licence`, `/admin/stats` | Bearer admin |
| WS | `/ws?token=…` | Bearer slot |

## Stockage

```
storage/
  server/slots.json          # emplacements (jetons hachés)
  server/licence.json        # hash scrypt de la licence
  server/logs/               # journaux serveur
  users/<slotId>/config.json # réglages de l'emplacement
  users/<slotId>/storage/    # sessions Baileys, base JSON, downloads, logs
```
