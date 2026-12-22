// Export vers Letterboxd : un CSV au format d'import de Letterboxd (importé à la main sur letterboxd.com/import).
// Ne part que ce qui n'est jamais parti (date d'export sur chaque visionnage, pas une date globale) et seulement les
// films notés : un film « à revoir » ou « à noter » attend sa note. Marqué exporté dès la génération du CSV.
import { db, newId, tx } from './db.ts';
import { HttpError } from './http.ts';

import type { ExportPreview, ExportRow, ExportSummary } from '../shared/types.ts';

/** Ce qui partirait maintenant, et ce qui attend une note. Les séries ne partent jamais (Letterboxd = films). */
export function preview(): ExportPreview {
  const pending = db.prepare(`SELECT v.id AS viewing_id, v.date, v.rewatch, w.id AS work_id, w.tmdb_id, w.title, w.original_title, w.year,
      w.rating, w.review, w.review_exported, w.pending
    FROM viewings v JOIN works w ON w.id = v.work_id
    WHERE v.exported_at IS NULL AND w.type = 'film'
    ORDER BY COALESCE(v.date, ''), v.created_at`).all() as {
    viewing_id: string; date: string | null; rewatch: number; work_id: string; tmdb_id: number | null; title: string; original_title: string | null;
    year: number | null; rating: number | null; review: string; review_exported: string | null; pending: string | null;
  }[];
  const rows: ExportRow[] = [];
  const waiting = new Map<string, ExportPreview['waiting'][number]>();
  for (const p of pending) {
    if (p.rating === null || p.pending) {
      const w = waiting.get(p.work_id) ?? { workId: p.work_id, title: p.title, state: p.pending === 'a_revoir' ? 'a_revoir' as const : 'a_noter' as const, viewings: 0 };
      w.viewings++;
      waiting.set(p.work_id, w);
      continue;
    }
    rows.push({
      viewingId: p.viewing_id, workId: p.work_id, tmdbId: p.tmdb_id, title: p.original_title || p.title, year: p.year,
      rating: p.rating / 2, date: p.date, rewatch: !!p.rewatch, review: '',
    });
  }
  // la critique part avec le dernier visionnage exporté du film, seulement si elle a changé depuis le dernier export
  const last = new Map<string, ExportRow>();
  for (const r of rows) last.set(r.workId, r);
  for (const [workId, r] of last) {
    const p = pending.find((x) => x.work_id === workId)!;
    if (p.review.trim() && p.review !== p.review_exported) r.review = p.review.trim();
  }
  return { rows, waiting: [...waiting.values()] };
}

const cell = (v: string | number | null): string => {
  const s = v === null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Colonnes reconnues par l'import de Letterboxd. */
export function toCsv(rows: ExportRow[]): string {
  const head = ['tmdbID', 'Title', 'Year', 'Rating', 'WatchedDate', 'Rewatch', 'Review'];
  const lines = rows.map((r) => [r.tmdbId, r.title, r.year, r.rating, r.date, r.rewatch ? 'true' : 'false', r.review].map(cell).join(','));
  return [head.join(','), ...lines].join('\n') + '\n';
}

/** Génère le CSV, le garde (pour le retélécharger) et marque ses visionnages comme exportés. */
export function createExport(): ExportSummary {
  const { rows } = preview();
  if (!rows.length) throw new HttpError(409, 'Rien de nouveau à exporter');
  const id = newId(), at = new Date().toISOString(), csv = toCsv(rows);
  tx(() => {
    db.prepare('INSERT INTO exports (id, created_at, rows, csv) VALUES (?, ?, ?, ?)').run(id, at, rows.length, csv);
    const mark = db.prepare('UPDATE viewings SET exported_at = ?, export_id = ? WHERE id = ?');
    for (const r of rows) mark.run(at, id, r.viewingId);
    const sent = db.prepare('UPDATE works SET review_exported = review WHERE id = ?');
    for (const w of new Set(rows.map((r) => r.workId))) sent.run(w);
  });
  return { id, createdAt: at, rows: rows.length };
}

export const listExports = (): ExportSummary[] =>
  (db.prepare('SELECT id, created_at, rows FROM exports ORDER BY created_at DESC').all() as { id: string; created_at: string; rows: number }[])
    .map((e) => ({ id: e.id, createdAt: e.created_at, rows: e.rows }));

export function exportCsv(id: string): { csv: string; createdAt: string } {
  const r = db.prepare('SELECT csv, created_at FROM exports WHERE id = ?').get(id) as { csv: string; created_at: string } | undefined;
  if (!r) throw new HttpError(404, 'Export introuvable');
  return { csv: r.csv, createdAt: r.created_at };
}
