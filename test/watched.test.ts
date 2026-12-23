// Watched contre un faux TMDb : ajout, états, visionnages, « à revoir » en lot, import Letterboxd.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { Bilan, ImportState, TmdbResult, WorkDetail, WorkSummary } from '../shared/types.ts';

// ── faux TMDb ──
interface Movie { id: number; title: string; original_title: string; release_date: string; collection?: { id: number; name: string } }
const MOVIES: Movie[] = [
  { id: 671, title: 'Harry Potter à l’école des sorciers', original_title: "Harry Potter and the Philosopher's Stone", release_date: '2001-11-16', collection: { id: 1241, name: 'Harry Potter - Saga' } },
  { id: 120, title: 'Le Seigneur des anneaux : La Communauté de l’anneau', original_title: 'The Lord of the Rings: The Fellowship of the Ring', release_date: '2001-12-18' },
  { id: 27205, title: 'Inception', original_title: 'Inception', release_date: '2010-07-15' },
  { id: 1001, title: 'Dune', original_title: 'Dune', release_date: '1984-12-14' },
  { id: 438631, title: 'Dune', original_title: 'Dune', release_date: '2021-09-15' },
  { id: 2001, title: 'Solaris', original_title: 'Solaris', release_date: '1972-03-20' },
  { id: 2002, title: 'Solaris', original_title: 'Solaris', release_date: '1972-11-02' },
  { id: 1726, title: 'Iron Man', original_title: 'Iron Man', release_date: '2008-04-30' },
  { id: 1724, title: 'L’Incroyable Hulk', original_title: 'The Incredible Hulk', release_date: '2008-06-12' },
  { id: 24428, title: 'Avengers', original_title: 'The Avengers', release_date: '2012-04-25' },
  { id: 99999, title: 'Avengers : Secret Wars', original_title: 'Avengers: Secret Wars', release_date: '' },
  { id: 672, title: 'Harry Potter et la Chambre des secrets', original_title: 'Harry Potter and the Chamber of Secrets', release_date: '2002-11-13', collection: { id: 1241, name: 'Harry Potter - Saga' } },
  { id: 3001, title: 'Film sans durée', original_title: 'No Runtime', release_date: '2011-01-01' }, // TMDb répond runtime 0
];
const MCU = [1726, 1724, 24428, 99999];
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const notified: Record<string, unknown>[] = [];
const tmdb = http.createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  const send = (code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (url.pathname === '/notify') {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { notified.push({ ...JSON.parse(b), auth: req.headers.authorization }); send(200, { ok: true }); });
    return;
  }
  if (url.searchParams.get('api_key') !== 'cle') return send(401, {});
  const raw = (m: Movie) => ({ id: m.id, title: m.title, original_title: m.original_title, release_date: m.release_date, poster_path: `/p${m.id}.jpg`, overview: '', popularity: 1 });
  if (url.pathname === '/search/movie') {
    const q = fold(url.searchParams.get('query') ?? ''), year = url.searchParams.get('year');
    const hits = MOVIES.filter((m) => (fold(m.title).includes(q) || fold(m.original_title).includes(q)) && (!year || m.release_date.startsWith(year)));
    return send(200, { results: hits.map(raw) });
  }
  if (url.pathname === '/search/collection') return send(200, { results: [{ id: 1241, name: 'Harry Potter - Saga' }] });
  if (url.pathname === '/collection/1241') return send(200, { name: 'Harry Potter - Saga', parts: MOVIES.filter((m) => m.collection?.id === 1241).map(raw) });
  if (url.pathname === '/search/keyword') return send(200, { results: [{ id: 180547, name: 'marvel cinematic universe (mcu)' }] });
  if (url.pathname === '/discover/movie') {
    const released = MOVIES.filter((m) => MCU.includes(m.id) && m.release_date && m.release_date <= (url.searchParams.get('primary_release_date.lte') ?? '9'));
    return send(200, { results: released.map(raw), total_pages: 1 });
  }
  const m = /^\/movie\/(\d+)$/.exec(url.pathname);
  const movie = m && MOVIES.find((x) => x.id === Number(m[1]));
  if (movie) {
    const genres = movie.id === 2001 ? [{ id: 18, name: 'Drame' }, { id: 878, name: 'Science-Fiction' }] : [{ id: 878, name: 'Science-Fiction' }];
    return send(200, { ...raw(movie), runtime: movie.id === 3001 ? 0 : movie.id === 2001 ? 90 : 120, belongs_to_collection: movie.collection ?? null, genres });
  }
  send(404, {});
});

// ── un petit ZIP (méthode deflate) ──
function zip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text), comp = zlib.deflateRawSync(data), n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, n, comp); centrals.push(central, n);
    offset += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

let server: ChildProcess;
let base = '';
const call = async <T = unknown>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await fetch(base + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json() as T & { error?: string };
  if (!r.ok) throw new Error(`${r.status} ${j.error}`);
  return j;
};
const until = async (fn: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((ok) => setTimeout(ok, 50)); } throw new Error('délai dépassé'); };

before(async () => {
  await new Promise<void>((ok) => tmdb.listen(0, '127.0.0.1', ok));
  const tmdbUrl = `http://127.0.0.1:${(tmdb.address() as AddressInfo).port}`;
  const port = 33000 + Math.floor(Math.random() * 1000);
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.ts'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_FILE: ':memory:', TMDB_TOKEN: 'cle', TMDB_URL: tmdbUrl, PLEX_WEBHOOK_TOKEN: 'plexsecret', NOTIFY_URL: `${tmdbUrl}/notify`, NOTIFY_TOKEN: 'qg' },
    stdio: 'inherit',
  });
  await until(async () => fetch(base + '/healthz').then((r) => r.ok, () => false));
});
after(() => { server.kill(); tmdb.close(); });

test('recherche TMDb : résultats, film déjà présent signalé', async () => {
  const r = await call<TmdbResult[]>('GET', '/api/tmdb/search?q=inception');
  assert.equal(r[0]!.tmdbId, 27205);
  assert.equal(r[0]!.workId, null);
});

test('ajout vu au cinéma : à noter, puis noté ; revu → à noter à nouveau', async () => {
  let w = await call<WorkDetail>('POST', '/api/works', { tmdbId: 27205, seen: 'date', date: '2026-12-20' });
  assert.equal(w.state, 'a_noter');
  assert.equal(w.viewingList.length, 1);
  assert.equal(w.viewingList[0]!.rewatch, false);
  w = await call<WorkDetail>('PATCH', `/api/works/${w.id}`, { rating: 9, review: 'Toupie.' });
  assert.equal(w.state, 'note');
  assert.equal(w.rating, 9);
  w = await call<WorkDetail>('POST', `/api/works/${w.id}/viewings`, { date: '2026-12-22' });
  assert.equal(w.state, 'a_noter', 'un nouveau visionnage redemande une note');
  assert.equal(w.viewingList[0]!.rewatch, true);
  w = await call<WorkDetail>('PATCH', `/api/works/${w.id}`, { rating: 9 });
  assert.equal(w.state, 'note', 'garder la même note suffit');
  // le même film ajouté de nouveau : pas de doublon, un visionnage de plus
  const again = await call<WorkDetail>('POST', '/api/works', { tmdbId: 27205, seen: 'date', date: '2026-12-19', rating: 10 });
  assert.equal(again.id, w.id);
  assert.equal(again.viewingList.length, 3);
  assert.equal(again.state, 'note');
  await assert.rejects(call('PATCH', `/api/works/${w.id}`, { rating: 11 }), /400/);
  await assert.rejects(call('POST', `/api/works/${w.id}/viewings`, { date: '2999-01-01' }), /futur/);
});

test('à revoir : ajout « déjà vu, oublié », en lot, levé par un visionnage ou une note', async () => {
  const hp = await call<WorkDetail>('POST', '/api/works', { tmdbId: 671, seen: 'forgot' });
  assert.equal(hp.state, 'a_revoir');
  assert.equal(hp.viewingList[0]!.date, null);
  assert.equal(hp.collectionName, 'Harry Potter - Saga');
  const lotr = await call<WorkDetail>('POST', '/api/works', { tmdbId: 120, seen: 'no' });
  assert.equal(lotr.state, 'pas_vu');
  await call('POST', '/api/works/rewatch', { ids: [hp.id, lotr.id] });
  let all = await call<WorkSummary[]>('GET', '/api/works');
  assert.deepEqual(all.filter((w) => w.state === 'a_revoir').map((w) => w.id).sort(), [hp.id, lotr.id].sort());
  // revu → à noter ; noté sans revoir → noté (un conseil, pas un blocage)
  let w = await call<WorkDetail>('POST', `/api/works/${hp.id}/viewings`, { date: '2026-12-21' });
  assert.equal(w.state, 'a_noter');
  w = await call<WorkDetail>('PATCH', `/api/works/${lotr.id}`, { rating: 8 });
  assert.equal(w.state, 'note');
  // supprimer tous les visionnages → pas vu
  w = await call<WorkDetail>('GET', `/api/works/${hp.id}`);
  for (const v of w.viewingList) w = await call<WorkDetail>('DELETE', `/api/viewings/${v.id}`);
  assert.equal(w.state, 'pas_vu');
});

test('import Letterboxd : notes ×2, journal, critiques, ambigus corrigés, listes', async () => {
  const files = {
    'watched.csv': 'Date,Name,Year,Letterboxd URI\n2020-01-01,Inception,2010,https://boxd.it/a\n2020-01-02,Dune,2021,https://boxd.it/b\n2020-01-03,Solaris,1972,https://boxd.it/c\n2020-01-04,Film Inconnu,1999,https://boxd.it/d\n',
    'ratings.csv': 'Date,Name,Year,Letterboxd URI,Rating\n2020-01-01,Inception,2010,https://boxd.it/a,4.5\n2020-01-02,Dune,2021,https://boxd.it/b,3\n',
    'diary.csv': 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2021-10-01,Dune,2021,https://boxd.it/x,3,,,2021-09-30\n2022-01-01,Dune,2021,https://boxd.it/y,3,Yes,,2022-01-01\n2020-01-01,Inception,2010,https://boxd.it/z,4.5,,,2026-12-20\n',
    'reviews.csv': 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date\n2021-10-01,Dune,2021,https://boxd.it/x,3,,"Du sable, ""beaucoup"".\nVraiment.",,2021-09-30\n',
    'lists/sf.csv': 'Letterboxd list export v7\nDate,Name,Tags,URL,Description\n2022-01-01,SF,,https://boxd.it/l,\n\nPosition,Name,Year,URL,Description\n1,Dune,2021,https://boxd.it/b,\n2,Solaris,1972,https://boxd.it/c,\n',
  };
  let imp = await call<ImportState>('POST', '/api/import/letterboxd', { zip: zip(files).toString('base64') });
  await until(async () => (imp = await call<ImportState>('GET', `/api/import/${imp.id}`)).phase === 'ready');
  assert.equal(imp.total, 4);
  assert.deepEqual(imp.lists, ['SF']);
  assert.equal(imp.counts.matched, 2, 'Inception et Dune (2021, pas celui de 1984)');
  assert.equal(imp.counts.ambiguous, 1, 'deux Solaris de 1972');
  assert.equal(imp.counts.unmatched, 1);
  await assert.rejects(call('POST', `/api/import/${imp.id}/apply`).then(() => call('POST', `/api/import/${imp.id}/apply`)), /409/);
  // l'import est appliqué : on vérifie le résultat, sans les lignes encore à corriger
  const works = await call<WorkSummary[]>('GET', '/api/works');
  const dune = works.find((w) => w.tmdbId === 438631)!;
  assert.equal(dune.rating, 6, '3 étoiles = 6/10');
  assert.equal(dune.state, 'note');
  const d = await call<WorkDetail>('GET', `/api/works/${dune.id}`);
  assert.equal(d.viewingList.length, 2);
  assert.ok(d.viewingList.every((v) => v.source === 'letterboxd' && v.exportedAt), 'déjà sur Letterboxd');
  assert.equal(d.viewingList[0]!.rewatch, true);
  assert.equal(d.review, 'Du sable, "beaucoup".\nVraiment.');
  // Inception existait (3 visionnages, 9/10) : sa note reste, le visionnage du 2026-12-20 n'est pas doublé
  const inc = await call<WorkDetail>('GET', `/api/works/${works.find((w) => w.tmdbId === 27205)!.id}`);
  assert.equal(inc.rating, 10);
  assert.equal(inc.viewingList.length, 3);
});

test('import Letterboxd : correction à la main avant de valider', async () => {
  // deleted/ et orphaned/ (vrais exports) passent avant dans le ZIP : ils ne doivent pas être lus
  const files = {
    'deleted/watched.csv': 'Date,Name,Year,Letterboxd URI\n2020-01-01,Inception,2010,https://boxd.it/a\n',
    'orphaned/diary.csv': 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2020-01-01,Inception,2010,https://boxd.it/z,1,,,2020-01-01\n',
    'watched.csv': 'Date,Name,Year,Letterboxd URI\n2020-01-03,Solaris,1972,https://boxd.it/c\n2020-01-04,Film Inconnu,1999,https://boxd.it/d\n',
  };
  let imp = await call<ImportState>('POST', '/api/import/letterboxd', { zip: zip(files).toString('base64') });
  await until(async () => (imp = await call<ImportState>('GET', `/api/import/${imp.id}`)).phase === 'ready');
  const amb = await call<ImportState & { rows: { id: string; candidates: TmdbResult[] }[] }>('GET', `/api/import/${imp.id}?status=ambiguous`);
  assert.equal(amb.rows[0]!.candidates.length, 2);
  await call('POST', `/api/import/rows/${amb.rows[0]!.id}`, { tmdbId: 2002 });
  const un = await call<ImportState & { rows: { id: string }[] }>('GET', `/api/import/${imp.id}?status=unmatched`);
  await call('POST', `/api/import/rows/${un.rows[0]!.id}`, { tmdbId: null });
  const res = await call<{ films: number; viewings: number }>('POST', `/api/import/${imp.id}/apply`);
  assert.deepEqual(res, { films: 1, viewings: 1 });
  const sol = (await call<WorkSummary[]>('GET', '/api/works')).find((w) => w.tmdbId === 2002)!;
  assert.equal(sol.state, 'a_noter', 'vu sans note');
});

test('ZIP qui n’en est pas un : erreur lisible', async () => {
  await assert.rejects(call('POST', '/api/import/letterboxd', { zip: Buffer.from('pas un zip du tout').toString('base64') }), /400.*ZIP/);
});

// ── correction du film, export, sagas, tier lists ──
interface Exp { rows: { workId: string; title: string; rating: number; date: string | null; rewatch: boolean; review: string }[]; waiting: { workId: string; state: string }[]; history: { id: string }[] }
const csvOf = async (id: string) => (await fetch(`${base}/api/export/${id}/csv`)).text();

test('export Letterboxd : seulement les films notés, note ÷ 2, critique une seule fois, puis plus rien', async () => {
  let p = await call<Exp>('GET', '/api/export');
  const works = await call<WorkSummary[]>('GET', '/api/works');
  const inc = works.find((w) => w.tmdbId === 27205)!;
  const sol = works.find((w) => w.tmdbId === 2002)!;
  assert.ok(p.rows.every((r) => r.workId !== sol.id), 'les visionnages importés de Letterboxd y sont déjà');
  const incRows = p.rows.filter((r) => r.workId === inc.id);
  assert.equal(incRows.length, 3);
  assert.ok(incRows.every((r) => r.rating === 5), '10/10 = 5 étoiles');
  assert.equal(incRows.filter((r) => r.review).length, 1, 'la critique part une fois, avec le dernier visionnage');
  assert.equal(incRows.at(-1)!.review, 'Toupie.');
  // un film « à noter » attend
  const w = await call<WorkDetail>('POST', `/api/works/${inc.id}/viewings`, { date: '2026-12-15' });
  assert.equal(w.state, 'a_noter');
  p = await call<Exp>('GET', '/api/export');
  assert.ok(p.waiting.some((x) => x.workId === inc.id) && !p.rows.some((r) => r.workId === inc.id));
  await call('PATCH', `/api/works/${inc.id}`, { rating: 7 });
  const e = await call<{ id: string; rows: number }>('POST', '/api/export');
  const csv = await csvOf(e.id);
  assert.match(csv.split('\n')[0]!, /^tmdbID,Title,Year,Rating,WatchedDate,Rewatch,Review$/);
  assert.match(csv, /\n27205,Inception,2010,3\.5,2026-12-15,true,\n/, 'la note de 7/10 part en 3,5');
  assert.match(csv, /\n27205,Inception,2010,3\.5,2026-12-22,true,Toupie\.\n/, 'la critique, sur le visionnage le plus récent');
  assert.match(csv, /\n120,The Lord of the Rings: The Fellowship of the Ring,2001,4,,false,\n/, 'vu sans date : sans WatchedDate');
  await assert.rejects(call('POST', '/api/export'), /409/);
  // nouvelle visite et même critique : elle ne repart pas ; critique changée : elle repart
  await call('POST', `/api/works/${inc.id}/viewings`, { date: '2026-12-16' });
  await call('PATCH', `/api/works/${inc.id}`, { rating: 7 });
  p = await call<Exp>('GET', '/api/export');
  assert.equal(p.rows.find((r) => r.workId === inc.id)!.review, '');
  await call('PATCH', `/api/works/${inc.id}`, { review: 'Toupie qui tombe.' });
  p = await call<Exp>('GET', '/api/export');
  assert.equal(p.rows.find((r) => r.workId === inc.id)!.review, 'Toupie qui tombe.');
  // un visionnage exporté porte sa date d'export
  const d = await call<WorkDetail>('GET', `/api/works/${inc.id}`);
  assert.ok(d.viewingList.find((v) => v.date === '2026-12-15')!.exportedAt);
  assert.equal(d.viewingList.find((v) => v.date === '2026-12-16')!.exportedAt, null);
});

test('ce n’est pas le bon film : la fiche change de film, note et visionnages gardés ; fusion si le film existe', async () => {
  const sol = (await call<WorkSummary[]>('GET', '/api/works')).find((w) => w.tmdbId === 2002)!;
  await call('PATCH', `/api/works/${sol.id}`, { rating: 8, review: 'Long.' });
  let w = await call<WorkDetail>('POST', `/api/works/${sol.id}/relink`, { tmdbId: 2001 });
  assert.equal(w.id, sol.id);
  assert.equal(w.tmdbId, 2001);
  assert.equal(w.rating, 8);
  assert.equal(w.viewingList.length, 1);
  // vers un film déjà là : une seule fiche reste, avec les visionnages des deux
  const lotr = (await call<WorkSummary[]>('GET', '/api/works')).find((x) => x.tmdbId === 120)!;
  w = await call<WorkDetail>('POST', `/api/works/${sol.id}/relink`, { tmdbId: 120 });
  assert.equal(w.id, lotr.id);
  assert.equal(w.viewingList.length, 2);
  assert.equal(w.review, 'Long.');
  await assert.rejects(call('GET', `/api/works/${sol.id}`), /404/);
});

interface SagaD { id: string; name: string; works: WorkSummary[] }
interface TL { id: string; includeRewatch: boolean; tiers: { id: string }[]; items: { work: WorkSummary; tier: string | null; score: number; duels: number }[]; duelsDone: number }
interface Duel { pair: { a: WorkSummary; b: WorkSummary; eligible: number } | null }

test('sagas : collection TMDb (manquants « pas vus »), mot-clé MCU (manquants « à revoir », pas les films à venir)', async () => {
  const hp = await call<SagaD>('POST', '/api/sagas', { source: 'tmdb_collection', sourceId: 1241 });
  assert.equal(hp.name, 'Harry Potter - Saga');
  assert.deepEqual(hp.works.map((w) => [w.tmdbId, w.state]), [[671, 'pas_vu'], [672, 'pas_vu']]);
  // Avengers déjà vu et noté avant : il garde sa note ; les autres entrent « à revoir » ; Secret Wars (pas sorti) n'entre pas
  await call('POST', '/api/works', { tmdbId: 24428, seen: 'date', date: '2026-11-01', rating: 9 });
  const mcu = await call<SagaD>('POST', '/api/sagas', { name: 'MCU', source: 'tmdb_keyword', sourceId: 180547, missingAs: 'a_revoir' });
  assert.deepEqual(mcu.works.map((w) => [w.tmdbId, w.state]), [[1726, 'a_revoir'], [1724, 'a_revoir'], [24428, 'note']]);
  // « à revoir » : hors de l'export tant qu'ils ne sont pas notés
  const p = await call<Exp>('GET', '/api/export');
  const ironMan = mcu.works[0]!;
  assert.ok(!p.rows.some((r) => r.workId === ironMan.id) && p.waiting.some((w) => w.workId === ironMan.id && w.state === 'a_revoir'));
  // retirer un film « pas vu » d'une saga l'efface de Watched ; « Mettre à jour » ne le remet pas
  const hp2 = hp.works[1]!;
  await call('DELETE', `/api/sagas/${hp.id}/works/${hp2.id}`);
  await assert.rejects(call('GET', `/api/works/${hp2.id}`), /404/);
  const r = await call<{ added: number }>('POST', `/api/sagas/${hp.id}/refresh`);
  assert.equal(r.added, 0);
  // ajout libre d'un film TMDb
  const again = await call<SagaD>('POST', `/api/sagas/${hp.id}/works`, { tmdbId: 672 });
  assert.equal(again.works.length, 2);
  const fiche = await call<WorkDetail>('GET', `/api/works/${ironMan.id}`);
  assert.deepEqual(fiche.sagas!.map((s) => s.name), ['MCU']);
});

test('tier list MCU : vus seulement, rangement à la main, duels sans les « à revoir » sauf option', async () => {
  const mcu = (await call<{ id: string; name: string }[]>('GET', '/api/sagas')).find((s) => s.name === 'MCU')!;
  let tl = await call<TL>('POST', '/api/tierlists', { sagaId: mcu.id });
  tl = await call<TL>('GET', `/api/tierlists/${tl.id}`);
  assert.equal(tl.items.length, 3, 'les 3 films vus (dont les « à revoir »)');
  const [im, hulk, av] = ['Iron Man', 'L’Incroyable Hulk', 'Avengers'].map((t) => tl.items.find((i) => i.work.title === t)!.work);
  assert.equal(im!.releaseDate, '2008-04-30', 'date de sortie TMDb : ordre de la réserve');
  assert.ok(im!.releaseDate! < hulk!.releaseDate!);
  tl = await call<TL>('PUT', `/api/tierlists/${tl.id}/items/${av!.id}`, { tier: 's', index: 0 });
  assert.equal(tl.items.find((i) => i.work.id === av!.id)!.tier, 's');
  // un seul film noté : pas de duel possible tant que les « à revoir » sont exclus
  assert.equal((await call<Duel>('GET', `/api/tierlists/${tl.id}/duel`)).pair, null);
  await call('PATCH', `/api/tierlists/${tl.id}`, { includeRewatch: true });
  let d = await call<Duel>('GET', `/api/tierlists/${tl.id}/duel`);
  assert.equal(d.pair!.eligible, 3);
  // Avengers gagne tout, Iron Man bat Hulk
  for (let i = 0; i < 12 && d.pair; i++) {
    const ids = [d.pair.a.id, d.pair.b.id];
    const winner = ids.includes(av!.id) ? av!.id : ids.includes(im!.id) ? im!.id : ids[0]!;
    d = await call<Duel>('POST', `/api/tierlists/${tl.id}/duel`, { winner, loser: ids.find((x) => x !== winner) });
  }
  tl = await call<TL>('GET', `/api/tierlists/${tl.id}`);
  assert.equal(tl.duelsDone, 12);
  const score = (id: string) => tl.items.find((i) => i.work.id === id)!.score;
  assert.ok(score(av!.id) > score(im!.id) && score(im!.id) > score(hulk!.id));
  // annuler le dernier duel
  await call('POST', `/api/tierlists/${tl.id}/duel/undo`);
  assert.equal((await call<TL>('GET', `/api/tierlists/${tl.id}`)).duelsDone, 11);
  // répartir dans les rangs : du meilleur au moins bon
  tl = await call<TL>('POST', `/api/tierlists/${tl.id}/apply`);
  const order = tl.tiers.map((t) => t.id);
  const rank = (id: string) => order.indexOf(tl.items.find((i) => i.work.id === id)!.tier!);
  assert.ok(rank(av!.id) < rank(im!.id) && rank(im!.id) < rank(hulk!.id));
  // la note ne bouge pas
  assert.equal((await call<WorkDetail>('GET', `/api/works/${av!.id}`)).rating, 9);
});

test('suppression en lot : les films partent, « exported » signale ceux déjà sur Letterboxd', async () => {
  const works = await call<WorkSummary[]>('GET', '/api/works');
  const sol = works.find((w) => w.exported > 0)!;
  assert.ok(sol, 'un film importé de Letterboxd y est déjà');
  assert.ok(works.some((w) => w.viewings > 0 && w.exported === 0), 'un film jamais exporté');
  const a = await call<WorkDetail>('POST', '/api/works', { tmdbId: 1724, seen: 'forgot' });
  const r = await call<{ deleted: number }>('POST', '/api/works/delete', { ids: [a.id, sol.id] });
  assert.equal(r.deleted, 2);
  const after = await call<WorkSummary[]>('GET', '/api/works');
  assert.ok(!after.some((w) => w.id === a.id || w.id === sol.id));
});

test('webhook Plex : film fini → visionnage Plex du jour, « à noter », Vidéothécaire prévenu ; une seule fois', async () => {
  const send = (payload: unknown, token = 'plexsecret') => {
    const b = 'plexBOUNDARY';
    const body = `--${b}\r\nContent-Disposition: form-data; name="payload"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(payload)}\r\n`
      + `--${b}\r\nContent-Disposition: form-data; name="thumb"; filename="poster.jpg"\r\nContent-Type: image/jpeg\r\n\r\n\xff\xd8\xff\r\n--${b}--\r\n`;
    return fetch(`${base}/api/plex/webhook?token=${token}`, { method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${b}` }, body });
  };
  const movie = (extra: object) => ({ event: 'media.scrobble', Account: { title: 'aylabs' }, Metadata: { type: 'movie', ...extra } });
  assert.equal((await send(movie({ title: 'Avengers', Guid: [{ id: 'tmdb://24428' }] }), 'faux')).status, 401);
  const r = await (await send(movie({ title: 'Avengers', year: 2012, Guid: [{ id: 'imdb://tt0848228' }, { id: 'tmdb://24428' }] }))).json() as { done: boolean; workId: string; duplicate: boolean };
  assert.ok(r.done && !r.duplicate);
  let w = await call<WorkDetail>('GET', `/api/works/${r.workId}`);
  assert.equal(w.state, 'a_noter');
  assert.ok(w.viewingList.some((v) => v.source === 'plex' && v.date !== null));
  await until(async () => notified.length === 1);
  assert.equal(notified[0]!.workId, r.workId);
  assert.equal(notified[0]!.auth, 'Bearer qg');
  // le même scrobble renvoyé : rien de plus
  const again = await (await send(movie({ title: 'Avengers', Guid: [{ id: 'tmdb://24428' }] }))).json() as { duplicate: boolean };
  assert.ok(again.duplicate);
  w = await call<WorkDetail>('GET', `/api/works/${r.workId}`);
  assert.equal(w.viewingList.filter((v) => v.source === 'plex').length, 1);
  // sans identifiant TMDb : recherche par titre + année
  const byTitle = await (await send(movie({ title: 'Iron Man', year: 2008 }))).json() as { done: boolean };
  assert.ok(byTitle.done);
  // un épisode, une pause : ignorés
  assert.equal(((await (await send({ event: 'media.scrobble', Metadata: { type: 'episode', title: 'Pilote' } })).json()) as { done: boolean }).done, false);
  assert.equal(((await (await send({ event: 'media.pause', Metadata: { type: 'movie', title: 'Avengers' } })).json()) as { done: boolean }).done, false);
  // un autre compte, filtre vide : il compte ; chaque compte est retenu avec son nom exact pour PLEX_ACCOUNTS
  await send({ event: 'media.play', Account: { id: 1, title: 'AyLabs' }, Metadata: { type: 'movie', title: 'Avengers' } });
  const acc = await call<{ filter: string[]; accounts: { title: string; accountId: number | null; events: number; counted: boolean }[] }>('GET', '/api/plex/accounts');
  assert.deepEqual(acc.filter, []);
  assert.deepEqual(acc.accounts.map((a) => a.title).sort(), ['AyLabs', 'aylabs']);
  assert.equal(acc.accounts.find((a) => a.title === 'aylabs')!.events, 3);
  assert.equal(acc.accounts.find((a) => a.title === 'AyLabs')!.accountId, 1);
  assert.ok(acc.accounts.every((a) => a.counted));
  // noter depuis Telegram = la même route que la fiche
  w = await call<WorkDetail>('PATCH', `/api/works/${r.workId}`, { rating: 8 });
  assert.equal(w.state, 'note');
});

test('bilan annuel : visionnages datés de l’année, revisionnages compris, heures, genres, mois, top 10 sur la note', async () => {
  const solaris = await call<WorkDetail>('POST', '/api/works', { tmdbId: 2001, seen: 'date', date: '2015-03-02', rating: 7 });
  await call('POST', `/api/works/${solaris.id}/viewings`, { date: '2015-03-20' });
  await call('PATCH', `/api/works/${solaris.id}`, { rating: 7 });
  const dune = await call<WorkDetail>('POST', '/api/works', { tmdbId: 438631, seen: 'date', date: '2015-07-14', rating: 9 });
  await call('POST', '/api/works', { tmdbId: 1001, seen: 'date', date: '2014-12-31', rating: 10 }); // l'année d'avant
  await call('POST', `/api/works/${dune.id}/viewings`, { date: null }); // sans date : hors bilan
  const b = await call<Bilan>('GET', '/api/bilan?year=2015');
  assert.equal(b.films, 2);
  assert.equal(b.viewings, 3);
  assert.equal(b.rewatches, 2, 'Solaris revu dans l’année + Dune, déjà vu avant (import) : marqué revu');
  assert.equal(b.minutes, 90 * 2 + 120);
  assert.deepEqual(b.genres, [{ name: 'Science-Fiction', viewings: 3 }, { name: 'Drame', viewings: 2 }]);
  assert.equal(b.busiestMonth, 3);
  assert.equal(b.months[2], 2);
  assert.deepEqual(b.top.map((f) => [f.title, f.rating]), [['Dune', 9], ['Solaris', 7]]);
  assert.equal(b.average, 8);
  assert.ok(b.years.includes(2015) && b.years.includes(2014) && b.years.includes(new Date().getFullYear()));
  const empty = await call<Bilan>('GET', '/api/bilan?year=1990');
  assert.equal(empty.films, 0);
  assert.equal(empty.busiestMonth, null);
  await assert.rejects(call('GET', '/api/bilan?year=abc'), /400/);
});

test('bilan : les films sans genres ni durée (ajoutés par une saga) sont complétés par TMDb en arrière-plan', async () => {
  // Iron Man est entré par la saga MCU (mot-clé), sans durée ni genres ; le webhook Plex ne les complète pas
  const works = await call<WorkSummary[]>('GET', '/api/works');
  const ironMan = works.find((w) => w.tmdbId === 1726)!;
  assert.equal(ironMan.runtime, null);
  await call('POST', `/api/works/${ironMan.id}/viewings`, { date: '2013-05-01' });
  const first = await call<Bilan>('GET', '/api/bilan?year=2013');
  assert.equal(first.completing, 1);
  await until(async () => (await call<Bilan>('GET', '/api/bilan?year=2013')).completing === 0);
  const b = await call<Bilan>('GET', '/api/bilan?year=2013');
  assert.equal(b.minutes, 120);
  assert.deepEqual(b.genres, [{ name: 'Science-Fiction', viewings: 1 }]);
});

test('bilan : un film dont TMDb ne connaît pas la durée ne relance pas le complément sans fin', async () => {
  const w = await call<WorkDetail>('POST', '/api/works', { tmdbId: 3001, seen: 'date', date: '2012-02-02' });
  await call('POST', `/api/works/${w.id}/viewings`, { date: '2012-02-03' });
  await call('GET', '/api/bilan?year=2012');
  await until(async () => (await call<Bilan>('GET', '/api/bilan?year=2012')).completing === 0);
  const b = await call<Bilan>('GET', '/api/bilan?year=2012');
  assert.equal(b.minutes, 0);
  assert.equal(b.noRuntime, 2, 'compté par visionnage');
  assert.equal(b.films, 1);
  assert.equal(b.average, null, 'aucune note');
  assert.deepEqual(b.top, []);
});

test('bilan : bornes de l’année civile, et une année aberrante (faute de saisie) n’est pas proposée', async () => {
  const w = await call<WorkDetail>('POST', '/api/works', { tmdbId: 27205, seen: 'date', date: '2008-01-01' });
  for (const date of ['2008-12-31', '2007-12-31', '2009-01-01', '0202-05-05']) await call('POST', `/api/works/${w.id}/viewings`, { date });
  const b = await call<Bilan>('GET', '/api/bilan?year=2008');
  assert.equal(b.viewings, 2);
  assert.equal(b.months[0], 1);
  assert.equal(b.months[11], 1);
  assert.equal(b.busiestMonth, 1, 'à égalité, le premier mois');
  assert.ok(b.years.every((y) => y >= 1900), `années proposées : ${b.years.join(', ')}`);
  assert.deepEqual(b.years, [...b.years].sort((x, y) => y - x));
});

test('migration : une base d’avant le bilan garde ses films, sans genres jusqu’au complément', async () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'watched-'));
  const file = join(dir, 'watched.db');
  const port = 34000 + Math.floor(Math.random() * 1000);
  const url = `http://127.0.0.1:${port}`;
  const boot = async (): Promise<ChildProcess> => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.ts'], {
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_FILE: file, TMDB_TOKEN: '' }, stdio: 'ignore',
    });
    await until(async () => fetch(url + '/healthz').then((r) => r.ok, () => false));
    return child;
  };
  const stop = (child: ChildProcess) => new Promise<void>((ok) => { child.once('exit', () => ok()); child.kill(); });
  try {
    await stop(await boot());
    // retour au schéma d'avant la migration 3 (et les suivantes), avec une fiche dedans
    const old = new DatabaseSync(file);
    old.exec(`DROP TABLE IF EXISTS plex_accounts; ALTER TABLE works DROP COLUMN release_date; ALTER TABLE works DROP COLUMN genres; PRAGMA user_version = 2;
      INSERT INTO works (id, tmdb_id, title, year, runtime, rating, created_at, updated_at) VALUES ('w1', 27205, 'Inception', 2010, 148, 9, 'x', 'x');
      INSERT INTO viewings (id, work_id, date, source, created_at) VALUES ('v1', 'w1', '2019-06-01', 'manuel', 'x');`);
    old.close();
    const child = await boot();
    const b = await (await fetch(url + '/api/bilan?year=2019')).json() as Bilan;
    await stop(child);
    assert.equal(b.films, 1);
    assert.equal(b.minutes, 148);
    assert.deepEqual(b.genres, []);
    assert.equal(b.completing, 0, 'sans jeton TMDb, la page ne se recharge pas en boucle');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('reprise de l’historique Plex : visionnages sans doublon, note Plex seulement si Watched n’en a pas, titre + année sans Guid', async () => {
  const find = async (tmdbId: number) => (await call<WorkSummary[]>('GET', '/api/works')).find((w) => w.tmdbId === tmdbId);
  const inception = (await find(27205))!;
  assert.ok(inception.rating !== null, 'Inception déjà noté dans Watched');
  const hp2Before = await find(672);
  const films = [
    { tmdbId: 27205, title: 'Inception', year: 2010, rating: 3, viewings: ['2014-03-03', null] },
    { tmdbId: null, title: 'Dune', year: 2021, rating: null, viewings: ['2015-05-05', '2015-05-05'] },
    { tmdbId: null, title: 'Solaris', year: 1972, rating: 8, viewings: ['2015-06-06'] },
    { tmdbId: 672, title: 'Harry Potter et la Chambre des secrets', year: 2002, rating: 8, viewings: [null] },
    { tmdbId: 777777, title: 'Inconnu de TMDb', year: 2020, rating: null, viewings: ['2015-07-07'] },
  ];
  const r = await call<{ films: number; viewings: number; rated: number; unmatched: string[] }>('POST', '/api/import/plex', { films });
  assert.deepEqual(r.unmatched, ['Inconnu de TMDb (2020)', 'Solaris (1972)'], 'deux Solaris en 1972 : pas de choix au hasard ; un Guid inconnu de TMDb n’arrête pas tout');
  assert.equal(r.films, 3);
  const inc = await call<WorkDetail>('GET', `/api/works/${inception.id}`);
  assert.equal(inc.rating, inception.rating, 'la note de Watched reste');
  assert.ok(inc.viewingList.some((v) => v.date === '2014-03-03' && v.source === 'plex'));
  assert.ok(!inc.viewingList.some((v) => v.date === null && v.source === 'plex'), 'pas de « date oubliée » sur un film déjà vu');
  const dune = (await find(438631))!;
  const duneD = await call<WorkDetail>('GET', `/api/works/${dune.id}`);
  assert.equal(duneD.viewingList.filter((v) => v.date === '2015-05-05').length, 1, 'un jour en double ne compte qu’une fois');
  const hp2 = (await find(672))!;
  assert.equal(hp2.rating, hp2Before?.rating ?? 8);
  assert.ok(hp2.viewings >= 1);
  // l'historique plex.tv donne ensuite la vraie date : elle remplace le « date oubliée »
  await call('POST', '/api/import/plex', { films: [{ tmdbId: 672, title: 'Harry Potter et la Chambre des secrets', year: 2002, rating: null, viewings: ['2016-02-02'] }] });
  const hp2D = await call<WorkDetail>('GET', `/api/works/${hp2.id}`);
  assert.ok(hp2D.viewingList.some((v) => v.date === '2016-02-02'));
  assert.ok(!hp2D.viewingList.some((v) => v.date === null && v.source === 'plex'));
  // relancer ne double rien
  const again = await call<{ viewings: number; rated: number }>('POST', '/api/import/plex', { films });
  assert.equal(again.viewings, 0);
  assert.equal(again.rated, 0);
});

test('« pas vu » : les visionnages partent (le film sort de « à noter »), « annuler » les remet à l’identique', async () => {
  const w = await call<WorkDetail>('POST', '/api/works', { tmdbId: 1724, seen: 'date', date: '2017-01-01' });
  const before = await call<WorkDetail>('GET', `/api/works/${w.id}`);
  assert.ok(before.viewingList.length >= 1);
  const b = await call<{ viewings: { id: string }[]; pending: string | null }>('POST', `/api/works/${w.id}/unseen`, {});
  assert.equal(b.viewings.length, before.viewingList.length);
  const after = await call<WorkDetail>('GET', `/api/works/${w.id}`);
  assert.equal(after.viewingList.length, 0);
  assert.equal(after.state, 'pas_vu');
  const back = await call<WorkDetail>('POST', `/api/works/${w.id}/restore`, b);
  assert.deepEqual(back.viewingList.map((v) => v.id).sort(), before.viewingList.map((v) => v.id).sort());
  assert.equal(back.state, before.state);
});
