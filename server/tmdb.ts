// TMDb : recherche de films et fiche détaillée (affiche, année, collection).
import { TMDB_LANG, TMDB_TOKEN, TMDB_URL } from './config.ts';
import { HttpError } from './http.ts';
import type { TmdbResult } from '../shared/types.ts';

export const tmdbReady = (): boolean => !!TMDB_TOKEN;

async function get<T>(pathname: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  if (!TMDB_TOKEN) throw new HttpError(503, 'TMDb n’est pas configuré (variable TMDB_TOKEN de la stack)');
  const url = new URL(TMDB_URL + pathname);
  url.searchParams.set('language', TMDB_LANG);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  // un jeton v4 est un JWT (« eyJ… ») ; sinon c'est une clé v3
  const headers: Record<string, string> = { accept: 'application/json' };
  if (TMDB_TOKEN.startsWith('eyJ')) headers.authorization = `Bearer ${TMDB_TOKEN}`;
  else url.searchParams.set('api_key', TMDB_TOKEN);
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
    if (r.status === 429 && attempt < 3) { await new Promise((ok) => setTimeout(ok, 1000 * (attempt + 1))); continue; }
    if (r.status === 404) throw new HttpError(404, 'Film introuvable sur TMDb');
    if (!r.ok) throw new HttpError(502, `TMDb a répondu ${r.status}`);
    return await r.json() as T;
  }
}

interface RawMovie { id: number; title?: string; original_title?: string; release_date?: string; poster_path?: string | null; overview?: string; popularity?: number }
const yearOf = (d?: string): number | null => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);
const toResult = (m: RawMovie): TmdbResult => ({
  tmdbId: m.id, title: m.title || m.original_title || '?', originalTitle: m.original_title || m.title || '',
  year: yearOf(m.release_date), releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(m.release_date ?? '') ? m.release_date! : null, posterPath: m.poster_path ?? null, overview: m.overview ?? '', popularity: m.popularity ?? 0,
});

export async function searchMovies(query: string, year?: number | null): Promise<TmdbResult[]> {
  const r = await get<{ results: RawMovie[] }>('/search/movie', { query, include_adult: 'false', ...(year ? { year } : {}) });
  return r.results.map(toResult);
}

export interface MovieDetail extends TmdbResult {
  runtime: number | null;
  collectionId: number | null;
  collectionName: string | null;
  /** Genres en français (« Science-Fiction », « Drame »…). */
  genres: string[];
}
export async function movieDetail(id: number): Promise<MovieDetail> {
  const m = await get<RawMovie & { runtime?: number | null; belongs_to_collection?: { id: number; name: string } | null; genres?: { name: string }[] }>(`/movie/${id}`);
  return {
    ...toResult(m), runtime: m.runtime || null,
    collectionId: m.belongs_to_collection?.id ?? null, collectionName: m.belongs_to_collection?.name ?? null,
    genres: (m.genres ?? []).map((g) => g.name).filter(Boolean),
  };
}

/** Pour comparer des titres : sans accents, casse, ponctuation ni article de tête. */
export const fold = (s: string): string =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^(the|a|an|le|la|les|l) /, '');

/**
 * Retrouve un film Letterboxd (titre + année) sur TMDb. Letterboxd donne le titre d'origine ou anglais :
 * un seul candidat de la bonne année (± 1 an) dont le titre correspond → trouvé ; plusieurs → ambigu ; aucun → non reconnu.
 */
export async function matchFilm(name: string, year: number | null): Promise<{ status: 'matched' | 'ambiguous' | 'unmatched'; tmdbId: number | null; candidates: TmdbResult[] }> {
  let results = await searchMovies(name, year);
  if (!results.length && year) results = await searchMovies(name);
  const near = results.filter((r) => !year || (r.year !== null && Math.abs(r.year - year) <= 1));
  const candidates = (near.length ? near : results).slice(0, 6);
  if (!near.length) return { status: candidates.length ? 'ambiguous' : 'unmatched', tmdbId: null, candidates };
  const want = fold(name);
  const sameTitle = near.filter((r) => fold(r.title) === want || fold(r.originalTitle) === want);
  const exact = sameTitle.filter((r) => r.year === year);
  if (exact.length === 1) return { status: 'matched', tmdbId: exact[0]!.tmdbId, candidates };
  if (!exact.length && sameTitle.length === 1) return { status: 'matched', tmdbId: sameTitle[0]!.tmdbId, candidates };
  if (near.length === 1) return { status: 'matched', tmdbId: near[0]!.tmdbId, candidates };
  return { status: 'ambiguous', tmdbId: null, candidates };
}

/** Les champs d'une fiche Watched à partir de la fiche TMDb. */
export const workFields = (d: MovieDetail, letterboxdUri: string | null = null) => ({
  type: 'film' as const, tmdbId: d.tmdbId, title: d.title, originalTitle: d.originalTitle || null, year: d.year, releaseDate: d.releaseDate, posterPath: d.posterPath,
  overview: d.overview, runtime: d.runtime, collectionId: d.collectionId, collectionName: d.collectionName, letterboxdUri, genres: d.genres,
});
/** Pour un film d'une liste (collection, mot-clé) : sans durée ni collection, complétées si on l'ouvre plus tard. */
export const workFieldsLite = (r: TmdbResult, collection: { id: number; name: string } | null = null) => ({
  type: 'film' as const, tmdbId: r.tmdbId, title: r.title, originalTitle: r.originalTitle || null, year: r.year, releaseDate: r.releaseDate, posterPath: r.posterPath,
  overview: r.overview, runtime: null, collectionId: collection?.id ?? null, collectionName: collection?.name ?? null, letterboxdUri: null,
});

export interface Named { id: number; name: string }
export async function searchCollections(query: string): Promise<Named[]> {
  const r = await get<{ results: { id: number; name: string }[] }>('/search/collection', { query });
  return r.results.map((c) => ({ id: c.id, name: c.name }));
}
export async function collectionParts(id: number): Promise<{ name: string; parts: TmdbResult[] }> {
  const r = await get<{ name: string; parts: RawMovie[] }>(`/collection/${id}`);
  return { name: r.name, parts: r.parts.map(toResult).filter((p) => p.year !== null) };
}
export async function searchKeywords(query: string): Promise<Named[]> {
  const r = await get<{ results: { id: number; name: string }[] }>('/search/keyword', { query });
  return r.results.map((k) => ({ id: k.id, name: k.name }));
}
/** Tous les films sortis d'un mot-clé TMDb (ex. « marvel cinematic universe (mcu) »), 10 pages au plus. */
export async function keywordMovies(id: number): Promise<TmdbResult[]> {
  const out: TmdbResult[] = [];
  const today = new Date().toISOString().slice(0, 10);
  for (let page = 1; page <= 10; page++) {
    const r = await get<{ results: RawMovie[]; total_pages: number }>('/discover/movie', {
      // sans les making-of, courts et documentaires que le mot-clé ramène aussi
      with_keywords: id, sort_by: 'primary_release_date.asc', 'primary_release_date.lte': today, 'with_runtime.gte': 60, without_genres: 99, page,
    });
    out.push(...r.results.map(toResult));
    if (page >= r.total_pages) break;
  }
  return out;
}
