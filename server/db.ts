// La base SQLite : œuvres, visionnages, imports Letterboxd. Migrations à la suite, jamais modifiées une fois publiées.
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { DB_FILE } from './config.ts';
import type { ImportRow, ImportState, MatchStatus, Pending, Source, State, Viewing, Work, WorkDetail, WorkSummary, WorkType } from '../shared/types.ts';

export const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

const MIGRATIONS = [
  `CREATE TABLE works (
     id TEXT PRIMARY KEY, type TEXT NOT NULL DEFAULT 'film', tmdb_id INTEGER, title TEXT NOT NULL, original_title TEXT,
     year INTEGER, poster_path TEXT, overview TEXT NOT NULL DEFAULT '', runtime INTEGER,
     collection_id INTEGER, collection_name TEXT, letterboxd_uri TEXT,
     rating INTEGER, review TEXT NOT NULL DEFAULT '', pending TEXT,
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL
   );
   CREATE UNIQUE INDEX idx_works_tmdb ON works (type, tmdb_id) WHERE tmdb_id IS NOT NULL;
   CREATE TABLE viewings (
     id TEXT PRIMARY KEY, work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
     date TEXT, source TEXT NOT NULL, rewatch INTEGER NOT NULL DEFAULT 0, exported_at TEXT, created_at TEXT NOT NULL
   );
   CREATE INDEX idx_viewings_work ON viewings (work_id, date);
   CREATE TABLE imports (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, phase TEXT NOT NULL, lists TEXT NOT NULL, error TEXT);
   CREATE TABLE import_rows (
     id TEXT PRIMARY KEY, import_id TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE, position INTEGER NOT NULL,
     data TEXT NOT NULL, status TEXT NOT NULL, tmdb_id INTEGER, candidates TEXT NOT NULL DEFAULT '[]', detail TEXT
   );
   CREATE INDEX idx_import_rows ON import_rows (import_id, status);
   -- les listes Letterboxd importées : elles deviendront des sagas
   CREATE TABLE letterboxd_lists (name TEXT NOT NULL, position INTEGER NOT NULL, work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE, PRIMARY KEY (name, work_id));`,
  // exports CSV vers Letterboxd (gardés pour pouvoir les retélécharger), sagas, tier lists
  `CREATE TABLE exports (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, rows INTEGER NOT NULL, csv TEXT NOT NULL);
   ALTER TABLE viewings ADD COLUMN export_id TEXT REFERENCES exports(id) ON DELETE SET NULL;
   -- la critique telle qu'elle est sur Letterboxd : elle ne repart que si elle a changé
   ALTER TABLE works ADD COLUMN review_exported TEXT;
   UPDATE works SET review_exported = review WHERE review != '' AND EXISTS (SELECT 1 FROM viewings v WHERE v.work_id = works.id AND v.source = 'letterboxd');
   CREATE TABLE sagas (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL, source_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
   );
   CREATE TABLE saga_works (
     saga_id TEXT NOT NULL REFERENCES sagas(id) ON DELETE CASCADE, work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
     position REAL NOT NULL, PRIMARY KEY (saga_id, work_id)
   );
   CREATE INDEX idx_saga_works_work ON saga_works (work_id);
   -- les films retirés à la main d'une saga : « Mettre à jour » ne les remet pas
   CREATE TABLE saga_removed (saga_id TEXT NOT NULL REFERENCES sagas(id) ON DELETE CASCADE, tmdb_id INTEGER NOT NULL, PRIMARY KEY (saga_id, tmdb_id));
   CREATE TABLE tierlists (
     id TEXT PRIMARY KEY, saga_id TEXT NOT NULL REFERENCES sagas(id) ON DELETE CASCADE, name TEXT NOT NULL, tiers TEXT NOT NULL,
     include_rewatch INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
   );
   CREATE TABLE tier_items (
     tierlist_id TEXT NOT NULL REFERENCES tierlists(id) ON DELETE CASCADE, work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
     tier TEXT, position REAL NOT NULL DEFAULT 0, score REAL NOT NULL DEFAULT 1000, duels INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (tierlist_id, work_id)
   );
   CREATE TABLE duels (
     id TEXT PRIMARY KEY, tierlist_id TEXT NOT NULL REFERENCES tierlists(id) ON DELETE CASCADE,
     winner TEXT NOT NULL, loser TEXT NOT NULL, at TEXT NOT NULL
   );`,
  // genres TMDb (JSON, noms en français) pour le bilan ; NULL = pas encore demandés à TMDb
  `ALTER TABLE works ADD COLUMN genres TEXT;`,
  // les comptes Plex vus par le webhook : leur nom exact sert à remplir PLEX_ACCOUNTS
  `CREATE TABLE plex_accounts (
     title TEXT PRIMARY KEY, account_id INTEGER, events INTEGER NOT NULL DEFAULT 0, last_event TEXT, last_at TEXT NOT NULL, counted INTEGER NOT NULL
   );`,
  // date de sortie TMDb (réserve des tier lists dans l'ordre des sorties) ; NULL = pas encore demandée, '' = inconnue
  `ALTER TABLE works ADD COLUMN release_date TEXT;`,
];
const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
for (let v = version; v < MIGRATIONS.length; v++) {
  db.exec('BEGIN');
  try { db.exec(MIGRATIONS[v]!); db.exec(`PRAGMA user_version = ${v + 1}`); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const newId = (): string => crypto.randomUUID();
const now = (): string => new Date().toISOString();

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// ── œuvres ──
interface WorkRow {
  id: string; type: string; tmdb_id: number | null; title: string; original_title: string | null; year: number | null; release_date: string | null; poster_path: string | null;
  overview: string; runtime: number | null; collection_id: number | null; collection_name: string | null; letterboxd_uri: string | null;
  rating: number | null; review: string; pending: string | null; created_at: string; updated_at: string;
  n_viewings: number; n_exported: number; last_viewed: string | null;
}

/** L'état d'une œuvre : pas vu sans visionnage ; sinon ce qui attend (à revoir, à noter) ; sinon noté s'il y a une note. */
export function stateOf(viewings: number, pending: Pending, rating: number | null): State {
  if (!viewings) return 'pas_vu';
  if (pending === 'a_revoir') return 'a_revoir';
  if (pending === 'a_noter' || rating === null) return 'a_noter';
  return 'note';
}

const toWork = (r: WorkRow): WorkSummary => ({
  id: r.id, type: r.type as WorkType, tmdbId: r.tmdb_id, title: r.title, originalTitle: r.original_title, year: r.year, releaseDate: r.release_date || null, posterPath: r.poster_path,
  overview: r.overview, runtime: r.runtime, collectionId: r.collection_id, collectionName: r.collection_name, letterboxdUri: r.letterboxd_uri,
  rating: r.rating, review: r.review, pending: (r.pending as Pending) ?? null, state: stateOf(r.n_viewings, (r.pending as Pending) ?? null, r.rating),
  createdAt: r.created_at, updatedAt: r.updated_at, viewings: r.n_viewings, exported: r.n_exported, lastViewed: r.last_viewed,
});

const SELECT_WORK = `SELECT w.*,
  (SELECT COUNT(*) FROM viewings v WHERE v.work_id = w.id) AS n_viewings,
  (SELECT COUNT(*) FROM viewings v WHERE v.work_id = w.id AND v.exported_at IS NOT NULL) AS n_exported,
  (SELECT MAX(COALESCE(v.date, '')) FROM viewings v WHERE v.work_id = w.id) AS last_viewed
  FROM works w`;

export function listWorks(): WorkSummary[] {
  const rows = db.prepare(`${SELECT_WORK} ORDER BY w.updated_at DESC`).all() as unknown as WorkRow[];
  return rows.map(toWork).map((w) => ({ ...w, lastViewed: w.lastViewed || null }));
}
export function getWork(id: string): WorkDetail | null {
  const r = db.prepare(`${SELECT_WORK} WHERE w.id = ?`).get(id) as WorkRow | undefined;
  if (!r) return null;
  const w = toWork(r);
  return { ...w, lastViewed: w.lastViewed || null, viewingList: listViewings(id) } as WorkDetail;
}
export function findByTmdb(tmdbId: number, type: WorkType = 'film'): string | null {
  const r = db.prepare('SELECT id FROM works WHERE type = ? AND tmdb_id = ?').get(type, tmdbId) as { id: string } | undefined;
  return r?.id ?? null;
}
export function workIdsByTmdb(ids: number[]): Map<number, string> {
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const rows = db.prepare(`SELECT id, tmdb_id FROM works WHERE type = 'film' AND tmdb_id IN (${ids.map(() => '?').join(',')})`).all(...ids) as { id: string; tmdb_id: number }[];
  for (const r of rows) out.set(r.tmdb_id, r.id);
  return out;
}

export type WorkFields = Pick<Work, 'type' | 'tmdbId' | 'title' | 'originalTitle' | 'year' | 'posterPath' | 'overview' | 'runtime' | 'collectionId' | 'collectionName' | 'letterboxdUri'>
  & { genres?: string[] | null; releaseDate?: string | null };
const genresJson = (g: string[] | null | undefined): string | null => (g ? JSON.stringify(g) : null);
export function insertWork(f: WorkFields, extra: { rating?: number | null; review?: string; pending?: Pending } = {}): string {
  const id = newId(), t = now();
  db.prepare(`INSERT INTO works (id, type, tmdb_id, title, original_title, year, poster_path, overview, runtime, collection_id, collection_name,
      letterboxd_uri, rating, review, pending, genres, release_date, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, f.type, f.tmdbId, f.title, f.originalTitle, f.year, f.posterPath, f.overview, f.runtime, f.collectionId, f.collectionName,
      f.letterboxdUri, extra.rating ?? null, extra.review ?? '', extra.pending ?? null, genresJson(f.genres), f.releaseDate ?? null, t, t);
  return id;
}

/** Modifie les champs envoyés. Donner une note (même la même) lève « à revoir » / « à noter » : c'est un conseil, pas un blocage. */
export function updateWork(id: string, patch: Partial<Pick<Work, 'rating' | 'review' | 'pending' | 'letterboxdUri'>>): void {
  const sets: string[] = []; const params: (string | number | null)[] = [];
  if ('rating' in patch) { sets.push('rating = ?'); params.push(patch.rating ?? null); if (!('pending' in patch) && patch.rating !== null) sets.push('pending = NULL'); }
  if ('review' in patch) { sets.push('review = ?'); params.push(patch.review ?? ''); }
  if ('pending' in patch) { sets.push('pending = ?'); params.push(patch.pending ?? null); }
  if ('letterboxdUri' in patch) { sets.push('letterboxd_uri = ?'); params.push(patch.letterboxdUri ?? null); }
  if (!sets.length) return;
  sets.push('updated_at = ?'); params.push(now());
  db.prepare(`UPDATE works SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
}
/** Passe plusieurs œuvres en « à revoir » d'un coup (ex. toute une saga). Celles jamais vues deviennent « vues, date oubliée ». */
export function markRewatch(ids: string[], on: boolean): number {
  return tx(() => {
    let n = 0;
    for (const id of ids) {
      const w = getWork(id);
      if (!w) continue;
      if (on) {
        if (!w.viewingList.length) addViewing(id, { date: null, source: 'manuel' }, false);
        db.prepare("UPDATE works SET pending = 'a_revoir', updated_at = ? WHERE id = ?").run(now(), id);
      } else if (w.pending === 'a_revoir') {
        db.prepare('UPDATE works SET pending = NULL, updated_at = ? WHERE id = ?').run(now(), id);
      }
      n++;
    }
    return n;
  });
}
export const deleteWork = (id: string): void => { db.prepare('DELETE FROM works WHERE id = ?').run(id); };
export function deleteWorks(ids: string[]): number {
  const del = db.prepare('DELETE FROM works WHERE id = ?');
  return tx(() => ids.reduce((n, id) => n + Number(del.run(id).changes), 0));
}

// ── visionnages ──
interface ViewingRow { id: string; work_id: string; date: string | null; source: string; rewatch: number; exported_at: string | null; created_at: string }
const toViewing = (r: ViewingRow): Viewing => ({
  id: r.id, workId: r.work_id, date: r.date, source: r.source as Source, rewatch: !!r.rewatch, exportedAt: r.exported_at, createdAt: r.created_at,
});
export function listViewings(workId: string): Viewing[] {
  return (db.prepare("SELECT * FROM viewings WHERE work_id = ? ORDER BY COALESCE(date, '') DESC, created_at DESC").all(workId) as unknown as ViewingRow[]).map(toViewing);
}
export function getViewing(id: string): Viewing | null {
  const r = db.prepare('SELECT * FROM viewings WHERE id = ?').get(id) as ViewingRow | undefined;
  return r ? toViewing(r) : null;
}
/**
 * Ajoute un visionnage. `rewatch` vaut vrai s'il y en avait déjà un. Par défaut (`toRate`), l'œuvre passe « à noter » :
 * un film « à revoir » qu'on vient de revoir, ou un film noté qu'on revoit.
 */
export function addViewing(workId: string, v: { date: string | null; source: Source; rewatch?: boolean; exportedAt?: string | null }, toRate = true): Viewing {
  const before = (db.prepare('SELECT COUNT(*) AS n FROM viewings WHERE work_id = ?').get(workId) as { n: number }).n;
  const id = newId(), t = now();
  db.prepare('INSERT INTO viewings (id, work_id, date, source, rewatch, exported_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, workId, v.date, v.source, (v.rewatch ?? before > 0) ? 1 : 0, v.exportedAt ?? null, t);
  if (toRate) db.prepare("UPDATE works SET pending = 'a_noter', updated_at = ? WHERE id = ?").run(t, workId);
  else db.prepare('UPDATE works SET updated_at = ? WHERE id = ?').run(t, workId);
  return getViewing(id)!;
}
export function updateViewing(id: string, patch: { date?: string | null; rewatch?: boolean }): void {
  const sets: string[] = []; const params: (string | number | null)[] = [];
  if ('date' in patch) { sets.push('date = ?'); params.push(patch.date ?? null); }
  if ('rewatch' in patch) { sets.push('rewatch = ?'); params.push(patch.rewatch ? 1 : 0); }
  if (sets.length) db.prepare(`UPDATE viewings SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
}
export const deleteViewing = (id: string): void => { db.prepare('DELETE FROM viewings WHERE id = ?').run(id); };
/** Un visionnage tel qu'en base, pour le remettre à l'identique (« Annuler » après « Pas vu »). */
export type ViewingBackup = Pick<Viewing, 'id' | 'date' | 'source' | 'rewatch' | 'exportedAt'> & { exportId: string | null };
/** « Pas vu » : le film perd ses visionnages (il sort de « à noter » / « à revoir »), sa note reste. Renvoie de quoi annuler. */
export function markUnseen(workId: string): { viewings: ViewingBackup[]; pending: Pending } {
  return tx(() => {
    const rows = db.prepare('SELECT * FROM viewings WHERE work_id = ?').all(workId) as unknown as (ViewingRow & { export_id: string | null })[];
    const pending = ((db.prepare('SELECT pending FROM works WHERE id = ?').get(workId) as { pending: string | null }).pending as Pending) ?? null;
    db.prepare('DELETE FROM viewings WHERE work_id = ?').run(workId);
    db.prepare('UPDATE works SET pending = NULL, updated_at = ? WHERE id = ?').run(now(), workId);
    return { viewings: rows.map((r) => ({ id: r.id, date: r.date, source: r.source as Source, rewatch: !!r.rewatch, exportedAt: r.exported_at, exportId: r.export_id })), pending };
  });
}
export function restoreViewings(workId: string, b: { viewings: ViewingBackup[]; pending: Pending }): void {
  tx(() => {
    const ins = db.prepare('INSERT OR IGNORE INTO viewings (id, work_id, date, source, rewatch, exported_at, export_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const v of b.viewings) ins.run(v.id, workId, v.date, v.source, v.rewatch ? 1 : 0, v.exportedAt, v.exportId, now());
    db.prepare('UPDATE works SET pending = ?, updated_at = ? WHERE id = ?').run(b.pending, now(), workId);
  });
}

// ── imports Letterboxd ──
interface ImportDbRow { id: string; created_at: string; phase: string; lists: string; error: string | null }
export function createImport(rows: Omit<ImportRow, 'id' | 'status' | 'tmdbId' | 'candidates'>[], lists: string[]): string {
  const id = newId();
  tx(() => {
    db.prepare("INSERT INTO imports (id, created_at, phase, lists, error) VALUES (?, ?, 'matching', ?, NULL)").run(id, now(), JSON.stringify(lists));
    const ins = db.prepare("INSERT INTO import_rows (id, import_id, position, data, status) VALUES (?, ?, ?, ?, 'pending')");
    rows.forEach((r, i) => ins.run(newId(), id, i, JSON.stringify(r)));
  });
  return id;
}
interface ImportRowDb { id: string; data: string; status: string; tmdb_id: number | null; candidates: string; detail: string | null }
const toImportRow = (r: ImportRowDb): ImportRow => ({
  ...(JSON.parse(r.data) as Omit<ImportRow, 'id' | 'status' | 'tmdbId' | 'candidates'>),
  id: r.id, status: r.status as MatchStatus, tmdbId: r.tmdb_id, candidates: JSON.parse(r.candidates),
});
export function importRows(importId: string, status?: MatchStatus): ImportRow[] {
  const rows = status
    ? db.prepare('SELECT * FROM import_rows WHERE import_id = ? AND status = ? ORDER BY position').all(importId, status)
    : db.prepare('SELECT * FROM import_rows WHERE import_id = ? ORDER BY position').all(importId);
  return (rows as unknown as ImportRowDb[]).map(toImportRow);
}
export function getImportRow(id: string): (ImportRow & { importId: string }) | null {
  const r = db.prepare('SELECT * FROM import_rows WHERE id = ?').get(id) as (ImportRowDb & { import_id: string }) | undefined;
  return r ? { ...toImportRow(r), importId: r.import_id } : null;
}
/** Le résultat de la recherche d'une ligne ; `detail` = la fiche TMDb du film retenu (null s'il n'y en a pas). */
export function setImportRow(id: string, status: MatchStatus, tmdbId: number | null, detail: unknown, candidates?: unknown[]): void {
  const d = detail ? JSON.stringify(detail) : null;
  if (candidates) db.prepare('UPDATE import_rows SET status = ?, tmdb_id = ?, detail = ?, candidates = ? WHERE id = ?').run(status, tmdbId, d, JSON.stringify(candidates), id);
  else db.prepare('UPDATE import_rows SET status = ?, tmdb_id = ?, detail = ? WHERE id = ?').run(status, tmdbId, d, id);
}
export function importDetail(rowId: string): unknown {
  const r = db.prepare('SELECT detail FROM import_rows WHERE id = ?').get(rowId) as { detail: string | null } | undefined;
  return r?.detail ? JSON.parse(r.detail) : null;
}
export function getImport(id: string): ImportState | null {
  const r = db.prepare('SELECT * FROM imports WHERE id = ?').get(id) as ImportDbRow | undefined;
  if (!r) return null;
  const counts: Record<MatchStatus, number> = { matched: 0, ambiguous: 0, unmatched: 0, pending: 0, ignored: 0 };
  for (const c of db.prepare('SELECT status, COUNT(*) AS n FROM import_rows WHERE import_id = ? GROUP BY status').all(id) as { status: MatchStatus; n: number }[]) counts[c.status] = c.n;
  return {
    id: r.id, createdAt: r.created_at, phase: r.phase as ImportState['phase'], lists: JSON.parse(r.lists), error: r.error,
    counts, total: Object.values(counts).reduce((a, b) => a + b, 0),
  };
}
export function lastImport(): ImportState | null {
  const r = db.prepare("SELECT id FROM imports WHERE phase != 'done' ORDER BY created_at DESC LIMIT 1").get() as { id: string } | undefined;
  return r ? getImport(r.id) : null;
}
export const setImportPhase = (id: string, phase: ImportState['phase'], error: string | null = null): void => {
  db.prepare('UPDATE imports SET phase = ?, error = ? WHERE id = ?').run(phase, error, id);
};
export const deleteImport = (id: string): void => { db.prepare('DELETE FROM imports WHERE id = ?').run(id); };
export function addToList(name: string, workId: string, position: number): void {
  db.prepare('INSERT OR IGNORE INTO letterboxd_lists (name, position, work_id) VALUES (?, ?, ?)').run(name, position, workId);
}
export function listNames(): { name: string; films: number }[] {
  return db.prepare('SELECT name, COUNT(*) AS films FROM letterboxd_lists GROUP BY name ORDER BY name').all() as { name: string; films: number }[];
}

/**
 * « Ce n'est pas le bon film » : la fiche prend un autre film TMDb en gardant note, critique et visionnages.
 * Si ce film est déjà dans Watched, les deux fiches fusionnent (visionnages, sagas ; la note et la critique de la fiche
 * corrigée l'emportent si elles existent). Renvoie l'id de la fiche qui reste.
 */
export function relinkWork(id: string, f: WorkFields): string {
  return tx(() => {
    const other = f.tmdbId !== null ? findByTmdb(f.tmdbId, f.type) : null;
    if (other && other !== id) {
      const src = getWork(id)!;
      db.prepare('UPDATE viewings SET work_id = ? WHERE work_id = ?').run(other, id);
      db.prepare('INSERT OR IGNORE INTO saga_works (saga_id, work_id, position) SELECT saga_id, ?, position FROM saga_works WHERE work_id = ?').run(other, id);
      db.prepare('INSERT OR IGNORE INTO tier_items (tierlist_id, work_id, tier, position, score, duels) SELECT tierlist_id, ?, tier, position, score, duels FROM tier_items WHERE work_id = ?').run(other, id);
      db.prepare('INSERT OR IGNORE INTO letterboxd_lists (name, position, work_id) SELECT name, position, ? FROM letterboxd_lists WHERE work_id = ?').run(other, id);
      const patch: Parameters<typeof updateWork>[1] = {};
      if (src.rating !== null) patch.rating = src.rating;
      if (src.review) patch.review = src.review;
      if (src.letterboxdUri) patch.letterboxdUri = src.letterboxdUri;
      if (src.pending) patch.pending = src.pending;
      updateWork(other, patch);
      db.prepare('DELETE FROM works WHERE id = ?').run(id);
      return other;
    }
    db.prepare(`UPDATE works SET type = ?, tmdb_id = ?, title = ?, original_title = ?, year = ?, poster_path = ?, overview = ?, runtime = ?,
        collection_id = ?, collection_name = ?, genres = ?, release_date = ?, updated_at = ? WHERE id = ?`)
      .run(f.type, f.tmdbId, f.title, f.originalTitle, f.year, f.posterPath, f.overview, f.runtime, f.collectionId, f.collectionName, genresJson(f.genres), f.releaseDate ?? null, now(), id);
    return id;
  });
}

/** Les fiches d'un film TMDb : créée « pas vue » si elle n'existe pas (pour compléter une saga). */
export function ensureWork(f: WorkFields): string {
  return (f.tmdbId !== null ? findByTmdb(f.tmdbId, f.type) : null) ?? insertWork(f);
}
/** La critique actuelle est celle qui est sur Letterboxd (import, export). */
export const markReviewOnLetterboxd = (id: string): void => { db.prepare('UPDATE works SET review_exported = review WHERE id = ?').run(id); };
