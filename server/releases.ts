// Les dates de sortie qui manquent (fiches d'avant la colonne, films complétés sans TMDb) sont demandées à TMDb en
// arrière-plan : au démarrage et à l'ouverture d'une tier list (sa réserve est rangée dans l'ordre des sorties).
import { db } from './db.ts';
import { movieDetail, tmdbReady } from './tmdb.ts';

let running = false;
/** Fiches que TMDb n'a pas su compléter (erreur autre que 404) : pas de nouvel essai avant le prochain démarrage. */
const failed = new Set<string>();

export async function completeReleaseDates(): Promise<void> {
  if (running || !tmdbReady()) return;
  const todo = (db.prepare("SELECT id, tmdb_id FROM works WHERE type = 'film' AND tmdb_id IS NOT NULL AND release_date IS NULL").all() as { id: string; tmdb_id: number }[])
    .filter((t) => !failed.has(t.id));
  if (!todo.length) return;
  running = true;
  try {
    const set = db.prepare('UPDATE works SET release_date = ? WHERE id = ?');
    const worker = async () => {
      for (let t = todo.shift(); t; t = todo.shift()) {
        try { set.run((await movieDetail(t.tmdb_id)).releaseDate ?? '', t.id); }
        catch (e) {
          // film retiré de TMDb : date inconnue, pour ne pas redemander
          if ((e as { status?: number }).status === 404) set.run('', t.id);
          else { failed.add(t.id); console.warn(`Dates de sortie : TMDb ${t.tmdb_id} :`, (e as Error).message); }
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
  } finally { running = false; }
}
