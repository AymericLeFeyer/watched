// Sagas : un groupe de films, importé d'une collection TMDb (Harry Potter), d'un mot-clé TMDb (le MCU n'a pas de
// collection unique), d'une liste Letterboxd, ou fait à la main. Les films jamais vus y entrent « pas vus » : la saga
// montre ce qui manque. On ajoute et retire librement ; « Mettre à jour » rapporte les nouveaux films de la source.
import { db, ensureWork, findByTmdb, getWork, listWorks, markRewatch, newId, tx } from './db.ts';
import { HttpError, notFound } from './http.ts';
import { collectionParts, keywordMovies, workFieldsLite } from './tmdb.ts';
import type { Saga, SagaDetail, SagaSource, SagaSummary, TmdbResult, WorkSummary } from '../shared/types.ts';

interface SagaRow { id: string; name: string; source: string; source_id: string | null; created_at: string; updated_at: string }
const toSaga = (r: SagaRow): Saga => ({ id: r.id, name: r.name, source: r.source as SagaSource, sourceId: r.source_id, createdAt: r.created_at, updatedAt: r.updated_at });
const now = () => new Date().toISOString();

const byYear = (a: WorkSummary, b: WorkSummary) => (a.year ?? 9999) - (b.year ?? 9999) || a.title.localeCompare(b.title, 'fr');

function sagaWorks(sagaId: string, all = listWorks()): WorkSummary[] {
  const ids = new Set((db.prepare('SELECT work_id FROM saga_works WHERE saga_id = ?').all(sagaId) as { work_id: string }[]).map((r) => r.work_id));
  return all.filter((w) => ids.has(w.id)).sort(byYear);
}

export function listSagas(): SagaSummary[] {
  const all = listWorks();
  return (db.prepare('SELECT * FROM sagas ORDER BY name').all() as unknown as SagaRow[]).map((r) => {
    const works = sagaWorks(r.id, all);
    return {
      ...toSaga(r), films: works.length, seen: works.filter((w) => w.state !== 'pas_vu').length, rewatch: works.filter((w) => w.state === 'a_revoir').length,
      unseen: works.filter((w) => w.state === 'pas_vu').length, rated: works.filter((w) => w.rating !== null).length,
      posters: works.filter((w) => w.posterPath).slice(0, 4).map((w) => w.posterPath), workIds: works.map((w) => w.id),
    };
  });
}
export function getSaga(id: string): SagaDetail | null {
  const r = db.prepare('SELECT * FROM sagas WHERE id = ?').get(id) as SagaRow | undefined;
  return r ? { ...toSaga(r), works: sagaWorks(id) } : null;
}
/** Les sagas d'un film (pour sa fiche). */
export const sagasOf = (workId: string): { id: string; name: string }[] =>
  db.prepare('SELECT s.id, s.name FROM sagas s JOIN saga_works sw ON sw.saga_id = s.id WHERE sw.work_id = ? ORDER BY s.name').all(workId) as { id: string; name: string }[];

export function addWork(sagaId: string, workId: string): void {
  const tmdb = getWork(workId)?.tmdbId;
  if (tmdb) db.prepare('DELETE FROM saga_removed WHERE saga_id = ? AND tmdb_id = ?').run(sagaId, tmdb);
  db.prepare('INSERT OR IGNORE INTO saga_works (saga_id, work_id, position) VALUES (?, ?, 0)').run(sagaId, workId);
  db.prepare('UPDATE sagas SET updated_at = ? WHERE id = ?').run(now(), sagaId);
}
/**
 * Retire un film d'une saga. Un film « pas vu » qui n'est plus dans aucune saga disparaît de Watched : il n'y était
 * que pour la saga (un court métrage remonté par un mot-clé, par exemple).
 */
export function removeWork(sagaId: string, workId: string): void {
  tx(() => {
    db.prepare('DELETE FROM saga_works WHERE saga_id = ? AND work_id = ?').run(sagaId, workId);
    const tmdb = getWork(workId)?.tmdbId;
    if (tmdb) db.prepare('INSERT OR IGNORE INTO saga_removed (saga_id, tmdb_id) VALUES (?, ?)').run(sagaId, tmdb);
    db.prepare('DELETE FROM tier_items WHERE work_id = ? AND tierlist_id IN (SELECT id FROM tierlists WHERE saga_id = ?)').run(workId, sagaId);
    const w = getWork(workId);
    const elsewhere = (db.prepare('SELECT COUNT(*) AS n FROM saga_works WHERE work_id = ?').get(workId) as { n: number }).n;
    if (w && w.state === 'pas_vu' && !elsewhere && !w.review) db.prepare('DELETE FROM works WHERE id = ?').run(workId);
  });
}

/** Les films de la source d'une saga (TMDb ou liste Letterboxd). */
async function sourceFilms(source: SagaSource, sourceId: string | null): Promise<{ name: string | null; films: TmdbResult[]; collection: { id: number; name: string } | null; workIds?: string[] }> {
  if (source === 'tmdb_collection') {
    const c = await collectionParts(Number(sourceId));
    return { name: c.name, films: c.parts, collection: { id: Number(sourceId), name: c.name } };
  }
  if (source === 'tmdb_keyword') return { name: null, films: await keywordMovies(Number(sourceId)), collection: null };
  if (source === 'letterboxd') {
    const ids = (db.prepare('SELECT work_id FROM letterboxd_lists WHERE name = ? ORDER BY position').all(sourceId) as { work_id: string }[]).map((r) => r.work_id);
    return { name: sourceId, films: [], collection: null, workIds: ids };
  }
  return { name: null, films: [], collection: null };
}

/**
 * Crée la saga. `missingAs` : ce que deviennent les films qui n'étaient pas encore dans Watched — « pas vus » (défaut) ou
 * « à revoir » (vus il y a longtemps, ex. tout le MCU : ils ne partent pas vers Letterboxd tant qu'ils ne sont pas notés).
 */
export async function createSaga(input: { name?: string; source: SagaSource; sourceId?: string | null; missingAs?: 'pas_vu' | 'a_revoir' }): Promise<SagaDetail> {
  if (input.source !== 'perso' && !input.sourceId) throw new HttpError(400, 'Source manquante');
  const src = await sourceFilms(input.source, input.sourceId ?? null);
  const name = (input.name?.trim() || src.name || '').trim();
  if (!name) throw new HttpError(400, 'Donne un nom à la saga');
  const id = newId(), t = now();
  const created: string[] = [];
  tx(() => {
    db.prepare('INSERT INTO sagas (id, name, source, source_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, name, input.source, input.sourceId ?? null, t, t);
    for (const f of src.films) {
      const known = findByTmdb(f.tmdbId);
      const wid = known ?? ensureWork(workFieldsLite(f, src.collection));
      if (!known) created.push(wid);
      addWork(id, wid);
    }
    for (const w of src.workIds ?? []) addWork(id, w);
  });
  if (input.missingAs === 'a_revoir' && created.length) markRewatch(created, true);
  return getSaga(id)!;
}

/** Rapporte les films apparus depuis dans la source (un nouveau Marvel) ; n'enlève rien de ce qu'on a retiré ou ajouté. */
export async function refreshSaga(id: string): Promise<{ added: number }> {
  const s = getSaga(id);
  if (!s) throw notFound();
  const src = await sourceFilms(s.source, s.sourceId);
  const before = new Set(s.works.map((w) => w.tmdbId));
  const removed = new Set((db.prepare('SELECT tmdb_id FROM saga_removed WHERE saga_id = ?').all(id) as { tmdb_id: number }[]).map((r) => r.tmdb_id));
  let added = 0;
  tx(() => {
    for (const f of src.films) {
      if (before.has(f.tmdbId) || removed.has(f.tmdbId)) continue;
      addWork(id, ensureWork(workFieldsLite(f, src.collection)));
      added++;
    }
    for (const w of src.workIds ?? []) if (!s.works.some((x) => x.id === w)) { addWork(id, w); added++; }
    db.prepare('UPDATE sagas SET updated_at = ? WHERE id = ?').run(now(), id);
  });
  return { added };
}

export function renameSaga(id: string, name: string): void {
  if (!getSaga(id)) throw notFound();
  db.prepare('UPDATE sagas SET name = ?, updated_at = ? WHERE id = ?').run(name.trim(), now(), id);
}
/** Supprime la saga (et ses tier lists). Ses films « pas vus » qui ne sont dans aucune autre saga partent aussi. */
export function deleteSaga(id: string): void {
  const s = getSaga(id);
  if (!s) return;
  for (const w of s.works) removeWork(id, w.id);
  db.prepare('DELETE FROM sagas WHERE id = ?').run(id);
}
