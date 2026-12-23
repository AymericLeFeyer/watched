// Types partagés entre le serveur et l'interface.

/** Film pour l'instant ; les séries viendront plus tard (elles resteront hors de l'export Letterboxd). */
export type WorkType = 'film' | 'serie';

/**
 * L'état d'une œuvre, calculé :
 * - `pas_vu` : aucun visionnage (ex. un film manquant d'une saga) ;
 * - `a_revoir` : vu, mais trop oublié pour être noté honnêtement (conseil, pas blocage) ;
 * - `a_noter` : vu, note en attente ;
 * - `note` : note donnée.
 */
export type State = 'pas_vu' | 'a_noter' | 'a_revoir' | 'note';
export const STATES: State[] = ['a_noter', 'a_revoir', 'note', 'pas_vu'];
export const STATE_LABEL: Record<State, string> = { pas_vu: 'Pas vu', a_noter: 'À noter', a_revoir: 'À revoir', note: 'Noté' };

export type Pending = 'a_revoir' | 'a_noter' | null;

/** D'où vient un visionnage. */
export type Source = 'manuel' | 'plex' | 'letterboxd';

export interface Viewing {
  id: string;
  workId: string;
  /** AAAA-MM-JJ ; null = vu un jour, date oubliée. */
  date: string | null;
  source: Source;
  /** Déjà vu avant celui-ci (Letterboxd « Rewatch »). */
  rewatch: boolean;
  /** Date à laquelle ce visionnage est parti vers Letterboxd (ou y était déjà, pour l'import). null = pas encore exporté. */
  exportedAt: string | null;
  createdAt: string;
}

export interface Work {
  id: string;
  type: WorkType;
  tmdbId: number | null;
  title: string;
  originalTitle: string | null;
  year: number | null;
  /** Date de sortie TMDb (AAAA-MM-JJ), null si inconnue : ordre de la réserve des tier lists. */
  releaseDate: string | null;
  posterPath: string | null;
  overview: string;
  runtime: number | null;
  /** Collection TMDb (ex. « Harry Potter - Saga ») : base des sagas. */
  collectionId: number | null;
  collectionName: string | null;
  letterboxdUri: string | null;
  /** Note sur 10 (entier 1 à 10) ; vers Letterboxd : ÷ 2. */
  rating: number | null;
  review: string;
  /**
   * Ce qui attend : `a_revoir` (oublié, à revoir avant de noter), `a_noter` (un nouveau visionnage, même si une note
   * existe déjà), null. Une note donnée le lève, un nouveau visionnage le met à `a_noter`.
   */
  pending: Pending;
  state: State;
  createdAt: string;
  updatedAt: string;
}

export interface WorkSummary extends Work {
  viewings: number;
  /** visionnages déjà envoyés à Letterboxd */
  exported: number;
  lastViewed: string | null;
}

export interface WorkDetail extends Work {
  viewingList: Viewing[];
  /** Les sagas du film et son rang dans chaque tier list (renvoyés par GET /api/works/:id). */
  sagas?: { id: string; name: string }[];
  tiers?: { listId: string; name: string; tier: { id: string; label: string; color: string } | null }[];
}

/** Un résultat de recherche TMDb (avec l'œuvre déjà dans Watched, s'il y en a une). */
export interface TmdbResult {
  tmdbId: number;
  title: string;
  originalTitle: string;
  year: number | null;
  releaseDate: string | null;
  posterPath: string | null;
  overview: string;
  popularity: number;
  workId?: string | null;
}

// ── import Letterboxd ──
export interface LbViewing { date: string | null; rewatch: boolean; rating: number | null; review: string | null }
export type MatchStatus = 'matched' | 'ambiguous' | 'unmatched' | 'pending' | 'ignored';
export interface ImportRow {
  id: string;
  name: string;
  year: number | null;
  uri: string | null;
  /** Note sur 10 (déjà convertie depuis les étoiles). */
  rating: number | null;
  review: string | null;
  viewings: LbViewing[];
  lists: string[];
  status: MatchStatus;
  tmdbId: number | null;
  candidates: TmdbResult[];
}
export interface ImportState {
  id: string;
  createdAt: string;
  /** `matching` : recherche TMDb en cours ; `ready` : à relire puis valider ; `done` : appliqué. */
  phase: 'matching' | 'ready' | 'done';
  counts: Record<MatchStatus, number>;
  total: number;
  lists: string[];
  error: string | null;
}

export interface Health { tmdb: boolean; works: number }

// ── export Letterboxd ──
export interface ExportRow {
  viewingId: string; workId: string; tmdbId: number | null; title: string; year: number | null;
  rating: number; date: string | null; rewatch: boolean; review: string;
}
export interface ExportPreview { rows: ExportRow[]; waiting: { workId: string; title: string; state: 'a_noter' | 'a_revoir'; viewings: number }[] }
export interface ExportSummary { id: string; createdAt: string; rows: number }

// ── sagas ──
/** D'où vient une saga : collection TMDb, mot-clé TMDb (ex. MCU), liste Letterboxd, ou faite à la main. */
export type SagaSource = 'tmdb_collection' | 'tmdb_keyword' | 'letterboxd' | 'perso';
export interface Saga { id: string; name: string; source: SagaSource; sourceId: string | null; createdAt: string; updatedAt: string }
export interface SagaSummary extends Saga {
  films: number; seen: number; rewatch: number; unseen: number; rated: number;
  posters: (string | null)[];
  workIds: string[];
}
export interface SagaDetail extends Saga { works: WorkSummary[] }
export interface Named { id: number; name: string }

// ── tier lists ──
export interface Tier { id: string; label: string; color: string }
export const DEFAULT_TIERS: Tier[] = [
  { id: 's', label: 'S', color: '#ff7f7f' }, { id: 'a', label: 'A', color: '#ffbf7f' }, { id: 'b', label: 'B', color: '#ffdf7f' },
  { id: 'c', label: 'C', color: '#bfff7f' }, { id: 'd', label: 'D', color: '#7fbfff' },
];
export interface TierList { id: string; sagaId: string; sagaName: string; name: string; tiers: Tier[]; includeRewatch: boolean; createdAt: string; updatedAt: string }
export interface TierItem { work: WorkSummary; tier: string | null; position: number; score: number; duels: number }
export interface TierListDetail extends TierList { items: TierItem[]; duelsDone: number }
export interface DuelPair { a: WorkSummary; b: WorkSummary; done: number; eligible: number }

// ── bilan annuel ──
export interface BilanFilm {
  workId: string; title: string; year: number | null; posterPath: string | null; rating: number | null;
  /** Visionnages dans l'année (revisionnages compris). */
  viewings: number;
  lastDate: string;
}
export interface Bilan {
  year: number;
  /** Années proposées : celles qui ont des visionnages datés, plus l'année en cours. */
  years: number[];
  films: number; viewings: number; rewatches: number;
  /** Durée cumulée des visionnages, en minutes ; `noRuntime` = visionnages sans durée connue. */
  minutes: number; noRuntime: number;
  /** Moyenne des notes des films vus dans l'année (/10). */
  average: number | null;
  /** Genres les plus vus, comptés par visionnage. */
  genres: { name: string; viewings: number }[];
  /** Visionnages par mois (janvier = 0) ; `busiestMonth` de 1 à 12. */
  months: number[]; busiestMonth: number | null;
  /** Top 10 sur la note (pas sur le rang des duels). */
  top: BilanFilm[];
  /** Films dont TMDb complète encore genres ou durée : le bilan bougera un peu. */
  completing: number;
}
