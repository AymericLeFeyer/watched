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
- `letterboxd_lists` : les listes importées (source possible d'une saga).
- `sagas` / `saga_works` / `saga_removed` (`server/sagas.ts`) : source `tmdb_collection` | `tmdb_keyword` (MCU = mot-clé « marvel cinematic universe (mcu) », pas de collection) | `letterboxd` | `perso`. À la création, `missingAs` : les films absents de Watched entrent `pas_vu` ou `a_revoir` (MCU : à revoir). Films à venir exclus (`primary_release_date.lte` = aujourd'hui). Retirer un film « pas vu » qui n'est dans aucune autre saga l'efface ; « Mettre à jour » ne remet pas les films retirés.
- `tierlists` / `tier_items` / `duels` (`server/tierlists.ts`) : une tier list par saga (ou plusieurs), rangs S–D modifiables, réserve = `tier NULL`, affichée dans l'ordre des sorties (`works.release_date`, TMDb, complétée en arrière-plan par `server/releases.ts` au démarrage et à l'ouverture d'une tier list). Les films vus de la saga y entrent seuls. Duels : Elo (K = 32), le film qui a le moins combattu contre un score proche jamais affronté ; « à revoir » exclus sauf `include_rewatch` ; annuler = rejouer tous les duels ; « Répartir dans les rangs » coupe le classement en parts égales. Jamais de lien avec la note.
- **Export** (`server/export.ts`) : visionnages jamais exportés des films **notés et sans `pending`** (« à noter » et « à revoir » attendent) ; note ÷ 2 ; critique jointe au visionnage le plus récent seulement si elle diffère de `works.review_exported` (celle déjà sur Letterboxd) ; CSV gardé dans `exports` pour le retélécharger. Modifier une note, une critique ou un visionnage déjà parti → `confirm()` dans la fiche (à refaire à la main sur Letterboxd).
- « Ce n'est pas le bon film » : `POST /api/works/:id/relink {tmdbId}` (fusion si le film existe déjà).

## Import Letterboxd (`server/letterboxd.ts`)
ZIP d'export (lecteur ZIP maison, pas de dépendance) → films regroupés par titre + année (watched, ratings, diary, reviews, lists/*.csv)
→ recherche TMDb en arrière-plan (4 à la fois, `matchFilm` : titre + année ± 1) → lignes `matched` / `ambiguous` / `unmatched`
→ correction à la main dans l'écran Import → « Valider » : films créés ou complétés, visionnages `source = letterboxd` avec
`exported_at` = date de l'import (déjà sur Letterboxd), sans doubler une date déjà connue. Pas d'API Letterboxd, pas de navigateur simulé.

## Interface
Barre latérale : Mes films (bouton Ajouter, filtre « À revoir » ; `/a-revoir` y renvoie ; filtre/tri/recherche dans l'adresse ; au survol d'un film « à noter » : 1–10, « À revoir », « Pas vu »), Tier lists (`/tierlists`, accès direct), Sagas, Bilan, Réglages.

## API
`GET /api/health`, `GET/POST /api/works`, `GET/PATCH/DELETE /api/works/:id`, `POST /api/works/rewatch {ids, on}`, `POST /api/works/delete {ids}`, `POST /api/plex/webhook?token=` (multipart Plex),
`POST /api/works/:id/viewings`, `PATCH/DELETE /api/viewings/:id`, `GET /api/tmdb/search?q=`,
`POST /api/import/letterboxd {zip: base64}`, `GET /api/import`, `GET /api/import/:id?status=`, `POST /api/import/rows/:id {tmdbId|null}`,
`POST /api/import/:id/apply`, `DELETE /api/import/:id`, `POST /api/works/:id/relink`,
`GET/POST /api/export`, `GET /api/export/:id/csv`, `GET /api/tmdb/collections|keywords?q=`,
`GET/POST /api/sagas`, `GET/PATCH/DELETE /api/sagas/:id`, `POST /api/sagas/:id/refresh`, `POST /api/sagas/:id/works {workId|tmdbId}`, `DELETE /api/sagas/:id/works/:workId`,
`GET/POST /api/tierlists`, `GET/PATCH/DELETE /api/tierlists/:id`, `PUT /api/tierlists/:id/items/:workId {tier, index}`,
`GET/POST /api/tierlists/:id/duel`, `POST /api/tierlists/:id/duel/undo|reset`, `POST /api/tierlists/:id/apply`, `GET /api/bilan?year=`, `GET /api/plex/accounts`, `POST /api/import/plex`, `POST /api/works/:id/unseen` (« Pas vu » : retire les visionnages, renvoie de quoi annuler) puis `POST /api/works/:id/restore`. Pas d'auth : Pangolin (watched.lefeyer.fr) ou réseau local.

## Plex et Telegram (`server/plex.ts`)
Plex (LXC 120, 192.168.68.86) → webhook en IP locale `http://192.168.68.87:3320/api/plex/webhook?token=PLEX_WEBHOOK_TOKEN`
(formulaire multipart, champ `payload`). `media.scrobble` d'un film (`PLEX_ACCOUNTS` facultatif) → film trouvé par `tmdb://` du Guid,
sinon titre + année → visionnage `plex` du jour (Paris), un seul par jour → « à noter » → `NOTIFY_URL` (le Vidéothécaire du QG,
`Bearer NOTIFY_TOKEN` = AGENT_TOKEN du QG) envoie l'affiche et les boutons 1–10 / « à revoir » dans Loisirs ; le clic revient
par le QG en `PATCH /api/works/:id`. Si le QG ne répond pas, le film reste « à noter » dans Watched.
L'adresse complète du webhook est dans `~/Git/watched/.plex-webhook-url` (non versionné).
Reprise de l'historique : `POST /api/import/plex {films: [{tmdbId|null, title, year, rating, viewings: [jour|null]}]}` (liste préparée sur le LXC Plex : films vus/notés du compte propriétaire, hors AyLabs ; films marqués « vus » en lot → date oubliée) ; pas de doublon de jour, note Plex seulement si Watched n'en a pas. Faite le 23/12/2026 depuis le serveur puis depuis l'historique plex.tv (API community.plex.tv `activityFeed`, types RATING / WATCH_HISTORY, filtré sur le compte ; les marquages « vu » en lot y apparaissent comme des visionnages : repérés à la minute et remis en date oubliée).
Chaque compte qui envoie un événement est retenu (`plex_accounts`) : `GET /api/plex/accounts` donne son nom exact (Account.title)
à mettre dans `PLEX_ACCOUNTS` de la stack, et dit s'il compte avec le filtre en place.

## Bilan annuel (`server/bilan.ts`, page `/bilan/:year?`)
Année civile (l'année en cours par défaut), visionnages **datés** de l'année seulement (revisionnages compris ; un « à revoir »
sans date n'entre dans aucune année) : films, visionnages, heures, note moyenne, mois par mois, genres (par visionnage),
top 10 sur la note (pas le rang des duels). `works.genres` (JSON, TMDb) ; genres et durées manquants demandés à TMDb en
arrière-plan à l'ouverture du bilan (`completing`).

## Suite prévue
- Partage du bilan en image (pas pour l'instant).

## Déploiement
Commit sur main puis `~/.claude/bin/ship ~/Git/watched` (pipeline Release → stack Dockhand `watched`, port 3320). `TMDB_TOKEN` dans l'env de la stack.
Tests : `npm test` (faux TMDb, ZIP fabriqué), `npm run typecheck`.
