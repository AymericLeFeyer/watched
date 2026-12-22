// Plex : à la fin d'un film (`media.scrobble`), un visionnage `plex` du jour, le film passe « à noter », et le
// Vidéothécaire du QG est prévenu pour demander la note sur Telegram.
import { NOTIFY_TOKEN, NOTIFY_URL, PLEX_ACCOUNTS } from './config.ts';
import { addViewing, db, ensureWork, getWork } from './db.ts';
import { matchFilm, movieDetail, workFields } from './tmdb.ts';

export interface PlexPayload {
  event?: string;
  Account?: { title?: string };
  Metadata?: { type?: string; title?: string; originalTitle?: string; year?: number; Guid?: { id?: string }[] };
}
export type ScrobbleResult = { done: false; reason: string } | { done: true; workId: string; title: string; duplicate: boolean };

/** Date du jour à Paris (un film fini à 0 h 30 compte pour ce jour-là, comme sur Letterboxd). */
export const parisDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

export async function scrobble(p: PlexPayload): Promise<ScrobbleResult> {
  if (p.event !== 'media.scrobble') return { done: false, reason: `événement ignoré : ${p.event ?? '?'}` };
  const m = p.Metadata;
  if (m?.type !== 'movie') return { done: false, reason: `pas un film : ${m?.type ?? '?'}` };
  const account = (p.Account?.title ?? '').toLowerCase();
  if (PLEX_ACCOUNTS.length && !PLEX_ACCOUNTS.includes(account)) return { done: false, reason: `compte ignoré : ${p.Account?.title}` };

  let tmdbId = Number(m.Guid?.map((g) => /^tmdb:\/\/(\d+)$/.exec(g.id ?? '')?.[1]).find(Boolean)) || null;
  if (!tmdbId) {
    const r = await matchFilm(m.originalTitle || m.title || '', m.year ?? null);
    tmdbId = r.status === 'matched' ? r.tmdbId : null;
    if (!tmdbId && m.originalTitle && m.title) { const r2 = await matchFilm(m.title, m.year ?? null); tmdbId = r2.status === 'matched' ? r2.tmdbId : null; }
  }
  if (!tmdbId) return { done: false, reason: `film introuvable sur TMDb : ${m.title} (${m.year ?? '?'})` };

  const workId = ensureWork(workFields(await movieDetail(tmdbId), null));
  const day = parisDay();
  // Plex peut renvoyer le même scrobble (deux lecteurs, reprise) : un seul visionnage Plex par jour et par film
  const dup = db.prepare("SELECT 1 FROM viewings WHERE work_id = ? AND source = 'plex' AND date = ?").get(workId, day);
  if (!dup) addViewing(workId, { date: day, source: 'plex' });
  const w = getWork(workId)!;
  if (!dup) void notify(w.id);
  return { done: true, workId, title: w.title, duplicate: !!dup };
}

/** Prévient le Vidéothécaire (sans bloquer : s'il ne répond pas, le film reste « à noter » dans Watched). */
export async function notify(workId: string): Promise<void> {
  if (!NOTIFY_URL) return;
  const w = getWork(workId);
  if (!w) return;
  try {
    const r = await fetch(NOTIFY_URL, {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', ...(NOTIFY_TOKEN ? { authorization: `Bearer ${NOTIFY_TOKEN}` } : {}) },
      body: JSON.stringify({
        event: 'a_noter', workId: w.id, title: w.title, year: w.year, rating: w.rating,
        poster: w.posterPath ? `https://image.tmdb.org/t/p/w342${w.posterPath}` : null,
        viewings: w.viewingList.length,
      }),
    });
    if (!r.ok) console.warn(`Vidéothécaire : ${r.status} ${await r.text().catch(() => '')}`.slice(0, 300));
  } catch (e) { console.warn('Vidéothécaire injoignable :', (e as Error).message); }
}
