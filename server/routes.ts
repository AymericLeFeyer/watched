// L'API : œuvres, visionnages, recherche TMDb, import Letterboxd.
import { z } from 'zod';
import { route, parse, fields, notFound, bad, Raw, HttpError } from './http.ts';
import {
  addViewing, deleteViewing, deleteWork, markUnseen, restoreViewings, deleteWorks, findByTmdb, getImport, getViewing, getWork, importRows, insertWork, lastImport,
  listNames, listWorks, markRewatch, updateViewing, updateWork, workIdsByTmdb, deleteImport, relinkWork, ensureWork,
} from './db.ts';
import { movieDetail, searchMovies, tmdbReady, workFields, searchCollections, searchKeywords } from './tmdb.ts';
import { createExport, exportCsv, listExports, preview } from './export.ts';
import { addWork, createSaga, deleteSaga, getSaga, listSagas, refreshSaga, removeWork, renameSaga, sagasOf } from './sagas.ts';
import {
  applyRanking, createTierList, deleteTierList, getTierList, listTierLists, nextDuel, placeItem, recordDuel, resetDuels, tiersOf, undoDuel, updateTierList,
} from './tierlists.ts';
import { completeReleaseDates } from './releases.ts';
import { bilan } from './bilan.ts';
import { applyImport, resolveRow, startImport } from './letterboxd.ts';
import { importPlexHistory, plexAccounts, scrobble, type PlexPayload } from './plex.ts';
import { PLEX_TOKEN } from './config.ts';
import { timingSafeEqual } from 'node:crypto';
import type { Health, MatchStatus } from '../shared/types.ts';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format AAAA-MM-JJ');
const rating = z.number().int().min(1, 'Note de 1 à 10').max(10, 'Note de 1 à 10').nullable();
const id = z.string().min(1);

route('GET', '/api/health', (): Health => ({ tmdb: tmdbReady(), works: listWorks().length }));

// ── œuvres ──
route('GET', '/api/works', () => listWorks());
route('GET', '/api/works/:id', ({ params }) => {
  const w = getWork(params.id!);
  if (!w) throw notFound();
  return { ...w, sagas: sagasOf(w.id), tiers: tiersOf(w.id) };
});

/** « Ce n'est pas le bon film » : la fiche prend un autre film TMDb, en gardant note, critique et visionnages. */
route('POST', '/api/works/:id/relink', async ({ params, body }) => {
  if (!getWork(params.id!)) throw notFound();
  const { tmdbId } = parse(z.object({ tmdbId: z.number().int().positive() }), body);
  const keep = relinkWork(params.id!, workFields(await movieDetail(tmdbId), getWork(params.id!)!.letterboxdUri));
  return getWork(keep);
});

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
  if (f.date && f.date > new Date().toISOString().slice(0, 10)) throw bad('Cette date est dans le futur');
  let wid = findByTmdb(f.tmdbId);
  if (!wid) {
    wid = insertWork(workFields(await movieDetail(f.tmdbId)));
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
/** « Pas vu » : retire tous les visionnages ; la réponse sert à annuler (`/restore`). */
route('POST', '/api/works/:id/unseen', ({ params }) => { if (!getWork(params.id!)) throw notFound(); return markUnseen(params.id!); });
route('POST', '/api/works/:id/restore', ({ params, body }) => {
  if (!getWork(params.id!)) throw notFound();
  const b = parse(z.object({
    viewings: z.array(z.object({ id: z.string().uuid(), date: day.nullable(), source: z.enum(['manuel', 'plex', 'letterboxd']), rewatch: z.boolean(), exportedAt: z.string().max(40).nullable(), exportId: z.string().max(40).nullable() })).max(500),
    pending: z.enum(['a_revoir', 'a_noter']).nullable(),
  }), body);
  restoreViewings(params.id!, b);
  return getWork(params.id!);
});

/** Plusieurs films d'un coup en « à revoir » (ou l'inverse). */
route('POST', '/api/works/delete', ({ body }) => {
  const { ids } = parse(z.object({ ids: z.array(id).min(1).max(2000) }), body);
  return { deleted: deleteWorks(ids) };
});
route('POST', '/api/works/rewatch', ({ body }) => {
  const { ids, on } = parse(z.object({ ids: z.array(id).min(1).max(2000), on: z.boolean().default(true) }), body);
  return { updated: markRewatch(ids, on) };
});

// ── visionnages ──
route('POST', '/api/works/:id/viewings', ({ params, body }) => {
  if (!getWork(params.id!)) throw notFound();
  const { date } = fields({ date: day.nullable().default(null) }, body) as { date: string | null };
  if (date && date > new Date().toISOString().slice(0, 10)) throw bad('Cette date est dans le futur');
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

route('GET', '/api/tmdb/collections', async ({ query }) => {
  const q = (query.get('q') || '').trim();
  return q ? (await searchCollections(q)).slice(0, 15) : [];
});
route('GET', '/api/tmdb/keywords', async ({ query }) => {
  const q = (query.get('q') || '').trim();
  return q ? (await searchKeywords(q)).slice(0, 15) : [];
});

// ── export Letterboxd ──
route('GET', '/api/export', () => ({ ...preview(), history: listExports() }));
route('POST', '/api/export', () => createExport());
route('GET', '/api/export/:id/csv', ({ params }) => {
  const { csv, createdAt } = exportCsv(params.id!);
  const name = `watched-letterboxd-${createdAt.slice(0, 16).replace(/[T:]/g, '-')}.csv`;
  return new Raw('text/csv; charset=utf-8', Buffer.from(csv), { 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' });
});

// ── sagas ──
const sagaSource = z.enum(['tmdb_collection', 'tmdb_keyword', 'letterboxd', 'perso']);
route('GET', '/api/sagas', () => listSagas());
route('POST', '/api/sagas', async ({ body }) => {
  const b = parse(z.object({
    name: z.string().max(200).optional(), source: sagaSource, sourceId: z.union([z.string(), z.number()]).transform(String).nullable().optional(),
    missingAs: z.enum(['pas_vu', 'a_revoir']).default('pas_vu'),
  }), body);
  return createSaga(b);
});
route('GET', '/api/sagas/:id', ({ params }) => getSaga(params.id!) ?? (() => { throw notFound(); })());
route('PATCH', '/api/sagas/:id', ({ params, body }) => {
  const { name } = parse(z.object({ name: z.string().trim().min(1, 'Nom vide').max(200) }), body);
  renameSaga(params.id!, name);
  return getSaga(params.id!);
});
route('DELETE', '/api/sagas/:id', ({ params }) => { deleteSaga(params.id!); return { ok: true }; });
route('POST', '/api/sagas/:id/refresh', async ({ params }) => refreshSaga(params.id!));
/** Ajoute un film à la saga : un film de Watched (`workId`) ou un film TMDb (`tmdbId`, créé « pas vu » s'il manque). */
route('POST', '/api/sagas/:id/works', async ({ params, body }) => {
  if (!getSaga(params.id!)) throw notFound();
  const b = parse(z.object({ workId: z.string().optional(), tmdbId: z.number().int().positive().optional() }), body);
  let wid = b.workId ?? null;
  if (!wid && b.tmdbId) wid = findByTmdb(b.tmdbId) ?? ensureWork(workFields(await movieDetail(b.tmdbId)));
  if (!wid || !getWork(wid)) throw bad('Film manquant');
  addWork(params.id!, wid);
  return getSaga(params.id!);
});
route('DELETE', '/api/sagas/:id/works/:workId', ({ params }) => { removeWork(params.id!, params.workId!); return getSaga(params.id!); });

// ── tier lists ──
const tier = z.object({ id: z.string().min(1).max(20), label: z.string().min(1).max(20), color: z.string().regex(/^#[0-9a-f]{6}$/i) });
route('GET', '/api/tierlists', ({ query }) => listTierLists(query.get('saga') || undefined));
route('POST', '/api/tierlists', ({ body }) => {
  const b = parse(z.object({ sagaId: z.string().min(1), name: z.string().max(200).optional() }), body);
  return createTierList(b.sagaId, b.name);
});
route('GET', '/api/tierlists/:id', ({ params }) => { void completeReleaseDates(); return getTierList(params.id!); });
route('PATCH', '/api/tierlists/:id', ({ params, body }) => {
  updateTierList(params.id!, parse(z.object({ name: z.string().trim().min(1).max(200).optional(), includeRewatch: z.boolean().optional(), tiers: z.array(tier).min(1).max(12).optional() }), body));
  return getTierList(params.id!);
});
route('DELETE', '/api/tierlists/:id', ({ params }) => { deleteTierList(params.id!); return { ok: true }; });
route('PUT', '/api/tierlists/:id/items/:workId', ({ params, body }) => {
  const b = parse(z.object({ tier: z.string().nullable(), index: z.number().int().min(0).default(9999) }), body);
  placeItem(params.id!, params.workId!, b.tier, b.index);
  return getTierList(params.id!);
});
route('GET', '/api/tierlists/:id/duel', ({ params }) => ({ pair: nextDuel(params.id!) }));
route('POST', '/api/tierlists/:id/duel', ({ params, body }) => {
  const b = parse(z.object({ winner: z.string().min(1), loser: z.string().min(1) }), body);
  recordDuel(params.id!, b.winner, b.loser);
  return { pair: nextDuel(params.id!) };
});
route('POST', '/api/tierlists/:id/duel/undo', ({ params }) => { undoDuel(params.id!); return { pair: nextDuel(params.id!) }; });
route('POST', '/api/tierlists/:id/duel/reset', ({ params }) => { resetDuels(params.id!); return getTierList(params.id!); });
route('POST', '/api/tierlists/:id/apply', ({ params }) => { applyRanking(params.id!); return getTierList(params.id!); });

// ── bilan annuel ──
route('GET', '/api/bilan', ({ query }) => {
  const year = Number(query.get('year') || new Date().getFullYear());
  if (!Number.isInteger(year) || year < 1900 || year > 2999) throw bad('Année invalide');
  return bilan(year);
});

// ── Plex ──
const sameToken = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Webhook de Plex (Paramètres → Webhooks) : `…/api/plex/webhook?token=PLEX_WEBHOOK_TOKEN`. */
route('POST', '/api/plex/webhook', async ({ body, query }) => {
  if (!PLEX_TOKEN || !sameToken(query.get('token') ?? '', PLEX_TOKEN)) throw new HttpError(401, 'Jeton du webhook Plex invalide');
  const r = await scrobble(body as PlexPayload);
  if (r.done) console.log(`Plex : ${r.title}${r.duplicate ? ' (déjà noté aujourd’hui)' : ' → à noter'}`);
  else if (r.reason.startsWith('compte ignoré')) console.log(`Plex : ${r.reason}`);
  return r;
});
/** Reprise de l'historique Plex (liste préparée sur le serveur Plex : films vus, jours de visionnage, notes). */
route('POST', '/api/import/plex', async ({ body }) => {
  const { films } = parse(z.object({ films: z.array(z.object({
    tmdbId: z.number().int().positive().nullable(), title: z.string().trim().min(1).max(500), year: z.number().int().min(1870).max(2200).nullable(),
    rating, viewings: z.array(day.nullable()).max(500),
  })).min(1).max(5000) }), body);
  const today = new Date().toISOString().slice(0, 10);
  if (films.some((f) => f.viewings.some((d) => d && d > today))) throw bad('Une date de visionnage est dans le futur');
  return importPlexHistory(films);
});
/** Les comptes Plex vus par le webhook (nom exact pour PLEX_ACCOUNTS) et le filtre en place. */
route('GET', '/api/plex/accounts', () => plexAccounts());
