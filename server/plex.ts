// Plex : à la fin d'un film (`media.scrobble`), un visionnage `plex` du jour, le film passe « à noter », et le
// Vidéothécaire du QG est prévenu pour demander la note sur Telegram.
import { NOTIFY_TOKEN, NOTIFY_URL, PLEX_ACCOUNTS } from './config.ts';
import { addViewing, db, ensureWork, getWork } from './db.ts';
import { matchFilm, movieDetail, workFields } from './tmdb.ts';

export interface PlexPayload {
  event?: string;
  Account?: { id?: number; title?: string };
  Metadata?: { type?: string; title?: string; originalTitle?: string; year?: number; Guid?: { id?: string }[] };
}
export type ScrobbleResult = { done: false; reason: string } | { done: true; workId: string; title: string; duplicate: boolean };

/** Date du jour à Paris (un film fini à 0 h 30 compte pour ce jour-là, comme sur Letterboxd). */
export const parisDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });

/** Un compte de PLEX_ACCOUNTS (vide = tous). */
export const countedAccount = (title: string | undefined): boolean => !PLEX_ACCOUNTS.length || PLEX_ACCOUNTS.includes((title ?? '').toLowerCase());

/** Retient chaque compte qui envoie un événement : son nom exact (Account.title) est celui à mettre dans PLEX_ACCOUNTS. */
function seen(p: PlexPayload): void {
  const title = p.Account?.title;
  if (!title) return;
  db.prepare(`INSERT INTO plex_accounts (title, account_id, events, last_event, last_at, counted) VALUES (?, ?, 1, ?, ?, ?)
      ON CONFLICT (title) DO UPDATE SET account_id = excluded.account_id, events = events + 1, last_event = excluded.last_event,
      last_at = excluded.last_at, counted = excluded.counted`)
    .run(title, typeof p.Account?.id === 'number' ? p.Account.id : null, p.event ?? null, new Date().toISOString(), countedAccount(title) ? 1 : 0);
}
export interface PlexAccount { title: string; accountId: number | null; events: number; lastEvent: string | null; lastAt: string; counted: boolean }
export function plexAccounts(): { filter: string[]; accounts: PlexAccount[] } {
  const rows = db.prepare('SELECT * FROM plex_accounts ORDER BY last_at DESC').all() as { title: string; account_id: number | null; events: number; last_event: string | null; last_at: string; counted: number }[];
  return {
    filter: PLEX_ACCOUNTS,
    accounts: rows.map((r) => ({ title: r.title, accountId: r.account_id, events: r.events, lastEvent: r.last_event, lastAt: r.last_at, counted: countedAccount(r.title) })),
  };
}

export async function scrobble(p: PlexPayload): Promise<ScrobbleResult> {
  seen(p);
  if (p.event !== 'media.scrobble') return { done: false, reason: `événement ignoré : ${p.event ?? '?'}` };
  const m = p.Metadata;
  if (m?.type !== 'movie') return { done: false, reason: `pas un film : ${m?.type ?? '?'}` };
  if (!countedAccount(p.Account?.title)) return { done: false, reason: `compte ignoré : ${p.Account?.title}` };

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
