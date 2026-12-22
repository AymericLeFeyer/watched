<div align="center">

<img src="web/public/icon.svg" alt="" width="72" />

# Watched

**Mon journal de films.**<br/>
Noter chaque film vu, retrouver ce que j’en ai pensé et quand je l’ai vu. Watched est la référence ; Letterboxd n’en est qu’une copie.

[![Image Docker](https://github.com/aymericlefeyer/watched/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/aymericlefeyer/watched/actions/workflows/release.yml)
![Node ≥ 24](https://img.shields.io/badge/node-%E2%89%A5%2024-417e38?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-2b4593?logo=typescript&logoColor=white)
[![Vibe Design](https://img.shields.io/badge/Vibe%20Design-1.9.0-0ea5e9)](https://github.com/AymericLeFeyer/vibe-design)

</div>

## Ce que ça fait

- **Fiche film** : note sur 10, critique, visionnages (chacun avec sa date), affiche et infos de [TMDb](https://www.themoviedb.org).
- **Quatre états** : *Pas vu*, *À noter*, *À revoir* (trop oublié pour être noté honnêtement : un conseil, pas un blocage), *Noté*.
- **Ajout à la main** par recherche TMDb, par exemple en sortant du cinéma. Un film déjà là reçoit un visionnage de plus.
- **À revoir en lot** : sélectionner plusieurs films (toute une saga) et les passer « à revoir » ; une liste les rassemble, filtrable par saga.
- **Import Letterboxd** : le ZIP d’export (journal, notes, critiques, listes), chaque film retrouvé sur TMDb par titre et année, un écran pour corriger les cas ambigus.

- **Export Letterboxd** : un CSV au format d’import de Letterboxd, avec seulement ce qui n’y est pas encore (note ÷ 2) ; un avertissement si on corrige ce qui y est déjà.
- **Sagas** : depuis une collection TMDb, un mot-clé TMDb (le MCU) ou à la main ; on voit ce qui manque.
- **Tier lists** : à la main (glisser-déposer) ou par duels (deux films, on choisit ; le classement se construit), sans toucher aux notes.

À venir : visionnages Plex et note par Telegram, bilan de l’année.

## Lancer

```bash
npm install
TMDB_TOKEN=… npm run dev     # API sur :3320 (PORT)
API_PORT=3320 npm run dev:web
```

`TMDB_TOKEN` : jeton de lecture TMDb (v4) ou clé d’API (v3). Tests : `npm test` (faux TMDb), `npm run typecheck`.

## Déploiement

Image publiée sur GHCR à chaque push sur `main` (`.github/workflows/release.yml`), stack Dockhand `watched` (port 3320, volume `watched-data`).
