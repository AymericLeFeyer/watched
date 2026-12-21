// L'API : œuvres, visionnages, recherche TMDb, import Letterboxd.
import { z } from 'zod';
import { route, parse, fields, notFound, bad } from './http.ts';
import {
  addViewing, deleteViewing, deleteWork, findByTmdb, getImport, getViewing, getWork, importRows, insertWork, lastImport,
  listNames, listWorks, markRewatch, updateViewing, updateWork, workIdsByTmdb, deleteImport,
} from './db.ts';
import { movieDetail, searchMovies, tmdbReady } from './tmdb.ts';
import { applyImport, resolveRow, startImport } from './letterboxd.ts';
import type { Health, MatchStatus } from '../shared/types.ts';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ');
const rating = z.number().int().min(1, 'Note de 1 à 10').max(10, 'Note de 1 à 10').nullable();
const id = z.string().min(1);

route('GET', '/api/health', (): Health => ({ tmdb: tmdbReady(), works: listWorks().length }));

// ── œuvres ──
route('GET', '/api/works', () => listWorks());
route('GET', '/api/works/:id', ({ params }) => getWork(params.id!) ?? (() => { throw notFound(); })());

/**
 * Ajoute un film depuis TMDb. `seen` dit ce qu'on sait :
 * - `today` / `date` : vu ce jour-là (avec éventuellement une note : il est alors noté, sinon « à noter ») ;
 * - `forgot` : déjà vu, date et souvenir perdus → « à revoir » ;
 * - `no` : pas vu (ex. pour compléter une saga).
 * Un film déjà présent n'est pas doublé : le visionnage s'ajoute à sa fiche.
 */
route('POST', '/api/works', async ({ body }) => {
  const f = fields({
    tmdbId: z.number().int().positive(),
    seen: z.enum(['date', 'forgot', 'no']).default('date'),
    date: day.nullable().default(null),
    rating: rating.default(null),
    review: z.string().max(20_000).default(''),
  }, body) as { tmdbId: number; seen: 'date' | 'forgot' | 'no'; date: string | null; rating: number | null; review: string };
  if (f.seen === 'date' && !f.date) throw bad('Date de visionnage manquante');
  let wid = findByTmdb(f.tmdbId);
  if (!wid) {
    const d = await movieDetail(f.tmdbId);
    wid = insertWork({
      type: 'film', tmdbId: d.tmdbId, title: d.title, originalTitle: d.originalTitle || null, year: d.year, posterPath: d.posterPath,
      overview: d.overview, runtime: d.runtime, collectionId: d.collectionId, collectionName: d.collectionName, letterboxdUri: null,
    });
  }
  if (f.seen === 'date') addViewing(wid, { date: f.date, source: 'manuel' });
  if (f.seen === 'forgot') markRewatch([wid], true);
  if (f.rating !== null || f.review) updateWork(wid, { ...(f.rating !== null ? { rating: f.rating } : {}), ...(f.review ? { review: f.review } : {}) });
  return getWork(wid);
});

route('PATCH', '/api/works/:id', ({ params, body }) => {
  if (!getWork(params.id!)) throw notFound();
  const p = fields({ rating, review: z.string().max(20_000), pending: z.enum(['a_revoir', 'a_noter']).nullable() }, body, true);
  updateWork(params.id!, p);
  return getWork(params.id!);
});
route('DELETE', '/api/works/:id', ({ params }) => { deleteWork(params.id!); return { ok: true }; });

/** Plusieurs films d'un coup en « à revoir » (ou l'inverse). */
route('POST', '/api/works/rewatch', ({ body }) => {
  const { ids, on } = parse(z.object({ ids: z.array(id).min(1).max(2000), on: z.boolean().default(true) }), body);
  return { updated: markRewatch(ids, on) };
});

// ── visionnages ──
route('POST', '/api/works/:id/viewings', ({ params, body }) => {
  if (!getWork(params.id!)) throw notFound();
  const { date } = fields({ date: day.nullable().default(null) }, body) as { date: string | null };
  addViewing(params.id!, { date, source: 'manuel' });
  return getWork(params.id!);
});
route('PATCH', '/api/viewings/:id', ({ params, body }) => {
  const v = getViewing(params.id!);
  if (!v) throw notFound();
  updateViewing(v.id, fields({ date: day.nullable(), rewatch: z.boolean() }, body, true));
  return getWork(v.workId);
});
route('DELETE', '/api/viewings/:id', ({ params }) => {
  const v = getViewing(params.id!);
  if (!v) throw notFound();
  deleteViewing(v.id);
  return getWork(v.workId);
});

// ── TMDb ──
route('GET', '/api/tmdb/search', async ({ query }) => {
  const q = (query.get('q') || '').trim();
  if (!q) return [];
  const results = await searchMovies(q, Number(query.get('year')) || null);
  const known = workIdsByTmdb(results.map((r) => r.tmdbId));
  return results.slice(0, 20).map((r) => ({ ...r, workId: known.get(r.tmdbId) ?? null }));
});

// ── import Letterboxd ──
route('POST', '/api/import/letterboxd', ({ body }) => {
  const { zip } = parse(z.object({ zip: z.string().min(10) }), body);
  const data = Buffer.from(zip.replace(/^data:[^,]*,/, ''), 'base64');
  return getImport(startImport(data));
});
route('GET', '/api/import', () => ({ current: lastImport(), lists: listNames() }));
route('GET', '/api/import/:id', ({ params, query }) => {
  const imp = getImport(params.id!);
  if (!imp) throw notFound();
  const status = query.get('status') as MatchStatus | null;
  return { ...imp, rows: status ? importRows(imp.id, status) : [] };
});
route('POST', '/api/import/rows/:id', async ({ params, body }) => {
  const { tmdbId } = parse(z.object({ tmdbId: z.number().int().positive().nullable() }), body);
  await resolveRow(params.id!, tmdbId);
  return { ok: true };
});
route('POST', '/api/import/:id/apply', ({ params }) => applyImport(params.id!));
route('DELETE', '/api/import/:id', ({ params }) => { deleteImport(params.id!); return { ok: true }; });
