// Watched contre un faux TMDb : ajout, états, visionnages, « à revoir » en lot, import Letterboxd.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import zlib from 'node:zlib';
import { spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import type { ImportState, TmdbResult, WorkDetail, WorkSummary } from '../shared/types.ts';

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
];
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const tmdb = http.createServer((req, res) => {
  const url = new URL(req.url!, 'http://x');
  const send = (code: number, data: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (url.searchParams.get('api_key') !== 'cle') return send(401, {});
  const raw = (m: Movie) => ({ id: m.id, title: m.title, original_title: m.original_title, release_date: m.release_date, poster_path: `/p${m.id}.jpg`, overview: '', popularity: 1 });
  if (url.pathname === '/search/movie') {
    const q = fold(url.searchParams.get('query') ?? ''), year = url.searchParams.get('year');
    const hits = MOVIES.filter((m) => (fold(m.title).includes(q) || fold(m.original_title).includes(q)) && (!year || m.release_date.startsWith(year)));
    return send(200, { results: hits.map(raw) });
  }
  const m = /^\/movie\/(\d+)$/.exec(url.pathname);
  const movie = m && MOVIES.find((x) => x.id === Number(m[1]));
  if (movie) return send(200, { ...raw(movie), runtime: 120, belongs_to_collection: movie.collection ?? null });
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
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_FILE: ':memory:', TMDB_TOKEN: 'cle', TMDB_URL: tmdbUrl },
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
  const again = await call<WorkDetail>('POST', '/api/works', { tmdbId: 27205, seen: 'date', date: '2026-12-23', rating: 10 });
  assert.equal(again.id, w.id);
  assert.equal(again.viewingList.length, 3);
  assert.equal(again.state, 'note');
  await assert.rejects(call('PATCH', `/api/works/${w.id}`, { rating: 11 }), /400/);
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
