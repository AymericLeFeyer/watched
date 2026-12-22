// Import initial depuis l'export Letterboxd (ZIP : watched, ratings, diary, reviews, lists/*.csv).
// Les fichiers donnent titre, année et lien Letterboxd mais pas l'id TMDb : chaque film est cherché par titre + année,
// les cas ambigus ou non reconnus attendent une correction à la main avant de valider.
import zlib from 'node:zlib';
import { HttpError } from './http.ts';
import {
  addToList, addViewing, markReviewOnLetterboxd, createImport, findByTmdb, getImport, getWork, importDetail, importRows, insertWork, listViewings,
  setImportPhase, setImportRow, tx, updateWork,
} from './db.ts';
import { matchFilm, movieDetail, type MovieDetail } from './tmdb.ts';
import type { ImportRow, LbViewing } from '../shared/types.ts';

// ── ZIP (lecture seule, méthodes « stocké » et « deflate ») ──
export function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new HttpError(400, 'Ce fichier n’est pas un ZIP');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new HttpError(400, 'ZIP abîmé');
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    if (method === 0) out.set(name, raw);
    else if (method === 8) out.set(name, zlib.inflateRawSync(raw));
  }
  return out;
}

// ── CSV (guillemets, retours à la ligne dans les critiques) ──
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let quoted = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
/** Un tableau CSV en objets, d'après la ligne d'en-tête. */
function records(rows: string[][]): Record<string, string>[] {
  const [head, ...rest] = rows;
  if (!head) return [];
  return rest.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

/** Étoiles Letterboxd (0,5 à 5) → note sur 10. */
export const starsTo10 = (s: string | undefined): number | null => {
  const v = Number(String(s ?? '').replace(',', '.'));
  return s && Number.isFinite(v) && v > 0 ? Math.min(10, Math.max(1, Math.round(v * 2))) : null;
};
const dateOf = (s: string | undefined): string | null => (s && /^\d{4}-\d{2}-\d{2}$/.test(s.trim()) ? s.trim() : null);
const yearOf = (s: string | undefined): number | null => (s && /^\d{4}$/.test(s.trim()) ? Number(s.trim()) : null);

type Parsed = Omit<ImportRow, 'id' | 'status' | 'tmdbId' | 'candidates'>;

/** Rassemble les fichiers de l'export, film par film (clé : titre + année). */
export function parseExport(files: Map<string, Buffer>): { rows: Parsed[]; lists: string[] } {
  const file = (name: string) => {
    // le fichier à la racine de l'export (ou d'un dossier parent), jamais ceux de deleted/ ni orphaned/
    const k = [...files.keys()].find((f) => (f === name || f.endsWith('/' + name)) && !/(^|\/)(deleted|orphaned)\//.test(f));
    return k ? records(parseCsv(files.get(k)!.toString('utf8'))) : [];
  };
  if (!file('watched.csv').length && !file('diary.csv').length) throw new HttpError(400, 'Pas de watched.csv ni de diary.csv : est-ce bien l’export Letterboxd ?');
  const films = new Map<string, Parsed>();
  const keyOf = (r: Record<string, string>) => `${r.Name}\u0000${r.Year}`;
  const film = (r: Record<string, string>): Parsed => {
    const k = keyOf(r);
    let f = films.get(k);
    if (!f) { f = { name: r.Name ?? '?', year: yearOf(r.Year), uri: null, rating: null, review: null, viewings: [], lists: [] }; films.set(k, f); }
    return f;
  };
  for (const r of file('watched.csv')) { const f = film(r); f.uri = r['Letterboxd URI'] || f.uri; }
  for (const r of file('ratings.csv')) { const f = film(r); f.rating = starsTo10(r.Rating); f.uri ??= r['Letterboxd URI'] || null; }
  // critiques, rattachées à leur entrée du journal par la date de visionnage
  const reviews = new Map<string, Record<string, string>>();
  for (const r of file('reviews.csv')) {
    reviews.set(`${keyOf(r)}\u0000${dateOf(r['Watched Date']) ?? ''}`, r);
    const f = film(r);
    if (r.Review?.trim()) f.review = r.Review.trim(); // la dernière en date (l'export est trié par date)
  }
  const usedReviews = new Set<string>();
  for (const r of file('diary.csv')) {
    const f = film(r);
    const date = dateOf(r['Watched Date']) ?? dateOf(r.Date);
    const rk = `${keyOf(r)}\u0000${date ?? ''}`;
    const rev = reviews.get(rk);
    if (rev) usedReviews.add(rk);
    f.viewings.push({ date, rewatch: /^yes$/i.test(r.Rewatch ?? ''), rating: starsTo10(r.Rating), review: rev?.Review?.trim() || null });
  }
  // une critique sans entrée de journal compte comme un visionnage
  for (const [rk, r] of reviews) if (!usedReviews.has(rk)) {
    film(r).viewings.push({ date: dateOf(r['Watched Date']), rewatch: /^yes$/i.test(r.Rewatch ?? ''), rating: starsTo10(r.Rating), review: r.Review?.trim() || null });
  }
  // vu sans date (marqué « vu » sur Letterboxd, sans entrée de journal)
  for (const f of films.values()) if (!f.viewings.length) f.viewings.push({ date: null, rewatch: false, rating: f.rating, review: null });

  // listes : un en-tête de liste, une ligne vide, puis Position,Name,Year,URL,…
  const lists: string[] = [];
  for (const [name, data] of files) {
    if (!/(^|\/)lists\/[^/]+\.csv$/.test(name)) continue;
    const rows = parseCsv(data.toString('utf8'));
    const meta = rows.findIndex((r) => r[0] === 'Date' && r[1] === 'Name');
    const listName = (meta >= 0 ? rows[meta + 1]?.[1] : null) || name.replace(/^.*\//, '').replace(/\.csv$/, '');
    const start = rows.findIndex((r) => r[0] === 'Position');
    if (start < 0) continue;
    lists.push(listName);
    for (const r of records(rows.slice(start))) {
      if (!r.Name) continue;
      const f = films.get(`${r.Name}\u0000${r.Year}`) ?? (() => {
        // film de liste jamais vu : il entre « pas vu »
        const nf: Parsed = { name: r.Name, year: yearOf(r.Year), uri: r.URL || null, rating: null, review: null, viewings: [], lists: [] };
        films.set(`${r.Name}\u0000${r.Year}`, nf);
        return nf;
      })();
      if (!f.lists.includes(listName)) f.lists.push(listName);
    }
  }
  return { rows: [...films.values()], lists };
}

/** Recherche TMDb de toutes les lignes en attente, 4 à la fois. Tourne en arrière-plan ; l'état se lit dans `getImport`. */
export async function runMatching(importId: string, concurrency = 4): Promise<void> {
  const queue = importRows(importId, 'pending');
  const worker = async () => {
    for (let r = queue.shift(); r; r = queue.shift()) {
      try {
        const m = await matchFilm(r.name, r.year);
        const detail = m.tmdbId ? await movieDetail(m.tmdbId) : null;
        setImportRow(r.id, m.status, m.tmdbId, detail, m.candidates);
      } catch (e) {
        setImportRow(r.id, 'unmatched', null, null, []);
        if (e instanceof HttpError && e.status === 503) { setImportPhase(importId, 'ready', e.message); queue.length = 0; return; }
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: concurrency }, worker));
    const imp = getImport(importId);
    if (imp?.phase === 'matching') setImportPhase(importId, 'ready');
  } catch (e) {
    setImportPhase(importId, 'ready', (e as Error).message);
  }
}

export function startImport(zip: Buffer): string {
  const { rows, lists } = parseExport(unzip(zip));
  if (!rows.length) throw new HttpError(400, 'Aucun film dans cet export');
  const id = createImport(rows, lists);
  void runMatching(id);
  return id;
}

/** Correction à la main : un autre film TMDb pour cette ligne, ou l'ignorer. */
export async function resolveRow(rowId: string, tmdbId: number | null): Promise<void> {
  if (tmdbId === null) return setImportRow(rowId, 'ignored', null, null);
  setImportRow(rowId, 'matched', tmdbId, await movieDetail(tmdbId));
}

const fieldsOf = (d: MovieDetail, uri: string | null) => ({
  type: 'film' as const, tmdbId: d.tmdbId, title: d.title, originalTitle: d.originalTitle || null, year: d.year, posterPath: d.posterPath,
  overview: d.overview, runtime: d.runtime, collectionId: d.collectionId, collectionName: d.collectionName, letterboxdUri: uri, genres: d.genres ?? null,
});

/**
 * Applique l'import : chaque film reconnu entre (ou complète celui déjà là), avec sa note, sa critique et ses visionnages,
 * marqués comme déjà présents sur Letterboxd. Un visionnage déjà connu (même date) n'est pas doublé.
 */
export function applyImport(importId: string): { films: number; viewings: number } {
  const imp = getImport(importId);
  if (!imp) throw new HttpError(404, 'Import introuvable');
  if (imp.phase !== 'ready') throw new HttpError(409, imp.phase === 'done' ? 'Import déjà appliqué' : 'La recherche TMDb n’est pas finie');
  const at = new Date().toISOString();
  let films = 0, viewings = 0;
  tx(() => {
    for (const r of importRows(importId, 'matched')) {
      const d = importDetail(r.id) as MovieDetail | null;
      if (!d) continue;
      let id = findByTmdb(d.tmdbId);
      if (!id) id = insertWork(fieldsOf(d, r.uri), { rating: r.rating, review: r.review ?? '' });
      else {
        const w = getWork(id)!;
        updateWork(id, {
          ...(w.rating === null && r.rating !== null ? { rating: r.rating } : {}),
          ...(!w.review && r.review ? { review: r.review } : {}),
          ...(!w.letterboxdUri && r.uri ? { letterboxdUri: r.uri } : {}),
        });
      }
      const known = new Set(listViewings(id).map((v) => v.date ?? ''));
      for (const v of r.viewings as LbViewing[]) {
        if (known.has(v.date ?? '')) continue;
        known.add(v.date ?? '');
        addViewing(id, { date: v.date, source: 'letterboxd', rewatch: v.rewatch, exportedAt: at }, false);
        viewings++;
      }
      r.lists.forEach((l) => addToList(l, id, 0));
      // seule une critique venue de Letterboxd y est déjà ; celle écrite dans Watched partira au prochain export
      if (r.review && getWork(id)!.review === r.review) markReviewOnLetterboxd(id);
      films++;
    }
    setImportPhase(importId, 'done');
  });
  return { films, viewings };
}
