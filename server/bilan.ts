// Bilan annuel, façon Wrapped : ce qui a été vu dans l'année civile (visionnages datés, revisionnages compris).
// Les genres et durées qui manquent (fiches importées ou ajoutées par une saga) sont demandés à TMDb en arrière-plan.
import { db } from './db.ts';
import { movieDetail, tmdbReady } from './tmdb.ts';
import type { Bilan, BilanFilm } from '../shared/types.ts';

interface Row { work_id: string; date: string; tmdb_id: number | null; title: string; year: number | null; poster_path: string | null; runtime: number | null; rating: number | null; genres: string | null; rewatch: number }

/** Les années où il y a au moins un visionnage daté, plus l'année en cours, de la plus récente à la plus ancienne. */
export function bilanYears(current = new Date().getFullYear()): number[] {
  const rows = db.prepare("SELECT DISTINCT substr(date, 1, 4) AS y FROM viewings WHERE date IS NOT NULL").all() as { y: string }[];
  return [...new Set([current, ...rows.map((r) => Number(r.y)).filter((y) => y >= 1900)])].sort((a, b) => b - a);
}

export function bilan(year: number): Bilan {
  const rows = db.prepare(`SELECT v.work_id, v.date, v.rewatch, w.tmdb_id, w.title, w.year, w.poster_path, w.runtime, w.rating, w.genres
      FROM viewings v JOIN works w ON w.id = v.work_id
      WHERE w.type = 'film' AND v.date >= ? AND v.date <= ? ORDER BY v.date`).all(`${year}-01-01`, `${year}-12-31`) as unknown as Row[];

  const films = new Map<string, BilanFilm>();
  const months = Array.from({ length: 12 }, () => 0);
  const genres = new Map<string, number>();
  let minutes = 0, noRuntime = 0, incomplete = 0, rewatches = 0;
  for (const r of rows) {
    const month = Number(r.date.slice(5, 7));
    if (month >= 1 && month <= 12) months[month - 1]!++;
    // revisionnage : marqué « revu » (film déjà vu avant, même une autre année) ou revu dans l'année
    if (r.rewatch || films.has(r.work_id)) rewatches++;
    if (r.runtime) minutes += r.runtime; else noRuntime++;
    for (const g of parseGenres(r.genres) ?? []) genres.set(g, (genres.get(g) ?? 0) + 1);
    const f = films.get(r.work_id);
    if (f) { f.viewings++; f.lastDate = r.date; continue; }
    if (r.tmdb_id !== null && (r.genres === null || r.runtime === null) && !failed.has(r.work_id)) incomplete++;
    films.set(r.work_id, { workId: r.work_id, title: r.title, year: r.year, posterPath: r.poster_path, rating: r.rating, viewings: 1, lastDate: r.date });
  }
  if (incomplete) void complete(year);

  const busiest = Math.max(...months);
  const top = [...films.values()].filter((f) => f.rating !== null)
    // à note égale : le plus vu, puis le plus récent
    .sort((a, b) => b.rating! - a.rating! || b.viewings - a.viewings || b.lastDate.localeCompare(a.lastDate) || a.title.localeCompare(b.title, 'fr'))
    .slice(0, 10);
  const rated = [...films.values()].filter((f) => f.rating !== null);
  return {
    year, years: bilanYears(),
    films: films.size, viewings: rows.length, rewatches,
    minutes, noRuntime,
    average: rated.length ? Math.round(rated.reduce((s, f) => s + f.rating!, 0) / rated.length * 10) / 10 : null,
    genres: [...genres].map(([name, viewings]) => ({ name, viewings })).sort((a, b) => b.viewings - a.viewings || a.name.localeCompare(b.name, 'fr')).slice(0, 8),
    months, busiestMonth: busiest ? months.indexOf(busiest) + 1 : null,
    top,
    completing: tmdbReady() ? incomplete : 0,
  };
}

const parseGenres = (s: string | null): string[] | null => {
  if (s === null) return null;
  try { const v = JSON.parse(s); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
};

// ── complément TMDb, en arrière-plan ──
let running = false;
/** Fiches que TMDb n'a pas su compléter (erreur autre que 404) : pas de nouvel essai avant le prochain démarrage. */
const failed = new Set<string>();

async function complete(year: number): Promise<void> {
  if (running || !tmdbReady()) return;
  running = true;
  try {
    const todo = db.prepare(`SELECT DISTINCT w.id, w.tmdb_id FROM works w JOIN viewings v ON v.work_id = w.id
        WHERE w.type = 'film' AND w.tmdb_id IS NOT NULL AND (w.genres IS NULL OR w.runtime IS NULL) AND v.date >= ? AND v.date <= ?`)
      .all(`${year}-01-01`, `${year}-12-31`) as { id: string; tmdb_id: number }[];
    const queue = todo.filter((t) => !failed.has(t.id));
    const worker = async () => {
      for (let t = queue.shift(); t; t = queue.shift()) {
        try {
          const d = await movieDetail(t.tmdb_id);
          // durée inconnue de TMDb : 0, sinon la fiche serait redemandée sans fin
          db.prepare('UPDATE works SET genres = ?, runtime = COALESCE(runtime, ?) WHERE id = ?').run(JSON.stringify(d.genres), d.runtime ?? 0, t.id);
        } catch (e) {
          // film retiré de TMDb : sans genre ni durée, pour ne pas redemander
          if ((e as { status?: number }).status === 404) db.prepare("UPDATE works SET genres = COALESCE(genres, '[]'), runtime = COALESCE(runtime, 0) WHERE id = ?").run(t.id);
          else { failed.add(t.id); console.warn(`Bilan : TMDb ${t.tmdb_id} :`, (e as Error).message); }
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  } finally { running = false; }
}
