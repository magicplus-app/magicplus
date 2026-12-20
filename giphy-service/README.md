# Service GIPHY MagicPlus

Le service expose `GET /v1/gifs?q=...`. Il exige un jeton de session MagicPlus valide et verifie aupres du relais que l'appareil est lie a un compte. Les recherches sont limitees par compte et les tentatives par adresse. La cle GIPHY ne sort jamais du serveur.

Sur server01, renseigner `GIPHY_API_KEY` dans `/srv/magicplus/giphy/credentials.env`, puis recreer le conteneur avec :

```sh
sudo docker compose -f /srv/magicplus/giphy/docker-compose.yml up -d --force-recreate
```

La cle vide laisse le service demarre mais la recherche authentifiee renvoie 503. Le controle `/health` est accessible uniquement depuis le conteneur. Ne pas ajouter la cle au depot.
