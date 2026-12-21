# CLAUDE.md — Watched

Journal de films perso (séries plus tard : champ `type`). **Watched est la source de vérité, Letterboxd n'est qu'une copie.**
Node 24 TypeScript (type stripping), `node:http`, `node:sqlite`, zod ; interface React 19 + Vite + Tailwind 4 + Vibe Design (même base que `~/Git/projets`).
Synthèse de cadrage d'origine : `~/Downloads/synthese-watched.md`.

## Décisions (22/12/2026)
- **Notes sur 10** (entiers 1–10). Vers Letterboxd : ÷ 2 (0,5–5 ★, sans perte) ; import Letterboxd : × 2.
- Un visionnage est **marqué exporté dès la génération du CSV** (`exported_at` sur chaque visionnage, pas une date globale).
- Films « à revoir » : exclus des duels de tier list par défaut, option pour les inclure.
- Note et rang des duels **indépendants**.

## Modèle (`shared/types.ts`, `server/db.ts`)
- `works` : une œuvre (film), fiche TMDb (titre, année, affiche, durée, collection), note /10, critique, `pending`.
- `viewings` : un visionnage par ligne, date (null = vu un jour, date oubliée), source (`manuel` | `plex` | `letterboxd`), `rewatch`, `exported_at`.
- **État calculé** (`stateOf`) : pas de visionnage → `pas_vu` ; `pending = a_revoir` → `a_revoir` ; `pending = a_noter` ou pas de note → `a_noter` ; sinon `note`.
  - nouveau visionnage → `pending = a_noter` (même un film noté : il faut confirmer ou changer la note) ;
  - donner une note (même la même) → `pending = null` : « à revoir » est un conseil, pas un blocage ;
  - « à revoir » en lot (`POST /api/works/rewatch`) : un film jamais vu y reçoit un visionnage sans date.
- `letterboxd_lists` : les listes importées, futures sagas.

## Import Letterboxd (`server/letterboxd.ts`)
ZIP d'export (lecteur ZIP maison, pas de dépendance) → films regroupés par titre + année (watched, ratings, diary, reviews, lists/*.csv)
→ recherche TMDb en arrière-plan (4 à la fois, `matchFilm` : titre + année ± 1) → lignes `matched` / `ambiguous` / `unmatched`
→ correction à la main dans l'écran Import → « Valider » : films créés ou complétés, visionnages `source = letterboxd` avec
`exported_at` = date de l'import (déjà sur Letterboxd), sans doubler une date déjà connue. Pas d'API Letterboxd, pas de navigateur simulé.

## API
`GET /api/health`, `GET/POST /api/works`, `GET/PATCH/DELETE /api/works/:id`, `POST /api/works/rewatch {ids, on}`,
`POST /api/works/:id/viewings`, `PATCH/DELETE /api/viewings/:id`, `GET /api/tmdb/search?q=`,
`POST /api/import/letterboxd {zip: base64}`, `GET /api/import`, `GET /api/import/:id?status=`, `POST /api/import/rows/:id {tmdbId|null}`,
`POST /api/import/:id/apply`, `DELETE /api/import/:id`. Pas d'auth : Pangolin (watched.lefeyer.fr) ou réseau local.

## Suite prévue
2. Plex (webhook `media.scrobble` → visionnage `plex`, `pending = a_noter`) + Telegram via le Vidéothécaire du QG (boutons de note, sujet Loisirs).
3. Export CSV Letterboxd (`tmdbID, Title, Year, Rating (÷2), WatchedDate, Rewatch, Review`) + avertissement si on modifie un visionnage exporté.
4. Sagas (collections TMDb, listes Letterboxd, mot-clé MCU) et tier lists (manuel, puis duels). 5. Bilan annuel.

## Déploiement
Commit sur main puis `~/.claude/bin/ship ~/Git/watched` (pipeline Release → stack Dockhand `watched`, port 3320). `TMDB_TOKEN` dans l'env de la stack.
Tests : `npm test` (faux TMDb, ZIP fabriqué), `npm run typecheck`.
