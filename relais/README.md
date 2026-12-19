# Relais MagicPlus

Serveur de référence sur Internet pour les appareils MagicPlus : messages, médias et comptes,
**chiffrés de bout en bout par les appareils**. Le relais ne voit jamais le contenu des messages
et des fichiers, ni les mots de passe.

- Adresse publique : `https://magicplus-service.iptron.xyz` (tunnel `server01`).
- Le relais écoute en local / sur le réseau Docker sur le port `8787`.
- **Rétention** : par défaut, les messages et médias chiffrés sont conservés **sans limite de durée**
  jusqu'à suppression manuelle (`MAGICPLUS_RELAIS_MESSAGE_DAYS=0`, `MAGICPLUS_RELAIS_BLOB_DAYS=0`).
- **Stockage S3 (Garage)** : dès que `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` et
  `S3_SECRET_ACCESS_KEY` sont définis, les paquets de messages et les médias (en upload multipart
  par parties de 8 Mo) sont stockés chiffrés dans S3/Garage ; SQLite ne conserve que les métadonnées,
  les clés publiques et la clé du relais.
- **Accélération LAN** : l'application cliente passe par le serveur par défaut ; si deux appareils
  sont détectés sur le même réseau local, elle utilise le LAN comme accélérateur facultatif tout en
  archivant sur le serveur.

## Routes principales

- `GET /v1/info` : version, clé publique, mode de stockage (`s3` ou `local`), rétention (`indefinite`).
- `POST /v1/auth/challenge`, `POST /v1/auth/session` : authentification par clé X25519.
- `POST /v1/messages`, `GET /v1/messages?after=0&wait=25`, `POST /v1/messages/ack` : envoi, relevé
  (long-poll) et archivage (`acked = 1` en rétention indéterminée).
- `GET /v1/messages/history?after=0&limit=100` : historique chiffré de l'appareil.
- `DELETE /v1/messages/{id}`, `POST /v1/messages/delete` : suppression manuelle définitive.
- `POST /v1/blobs`, `PUT /v1/blobs/{id}/parts/{n}`, `POST /v1/blobs/{id}/complete`,
  `GET /v1/blobs/{id}`, `DELETE /v1/blobs/{id}` : médias chiffrés (S3 multipart ou disque local) et
  suppression manuelle par l'auteur.
- `/v1/accounts/...` : comptes, coffres chiffrés et listes d'appareils signées.

## Héberger avec Docker Compose (relais + Garage S3 + Cloudflare Tunnel)

```sh
cd magicplus/relais
cp .env.example .env      # renseigner TUNNEL_TOKEN et les identifiants S3 Garage
docker compose up -d --build
```

Vérifier : `curl https://magicplus-service.iptron.xyz/v1/info`.

## Variables d'environnement

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `MAGICPLUS_RELAIS_DATA` | `/srv/magicplus/data` | Dossier de `relais.db` et `cle-relais` |
| `MAGICPLUS_RELAIS_BIND` | `127.0.0.1:8787` | Adresse d'écoute |
| `MAGICPLUS_RELAIS_MESSAGE_DAYS` | `0` | Rétention des messages (`0` = indéterminée) |
| `MAGICPLUS_RELAIS_BLOB_DAYS` | `0` | Rétention des médias (`0` = indéterminée) |
| `MAGICPLUS_RELAIS_MAX_STORAGE_BYTES` | `0` | Quota médias par appareil (`0` = illimité) |
| `MAGICPLUS_RELAIS_MAX_PENDING_BYTES` | `0` | Quota file d'attente (`0` = illimité) |
| `MAGICPLUS_RELAIS_MAX_PENDING_MESSAGES` | `0` | Nb max messages en attente (`0` = illimité) |
| `S3_ENDPOINT` | *(vide)* | Endpoint S3 (ex. `http://magicplus-garage:3900`) |
| `S3_REGION` | `garage` | Région SigV4 |
| `S3_BUCKET` | *(vide)* | Bucket S3 (ex. `magicplus-blobs`) |
| `S3_ACCESS_KEY_ID` | *(vide)* | Clé d'accès S3 |
| `S3_SECRET_ACCESS_KEY` | *(vide)* | Clé secrète S3 |
| `S3_FORCE_PATH_STYLE` | `true` | Style de chemin (recommandé pour Garage / MinIO) |
