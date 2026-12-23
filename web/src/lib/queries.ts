// Données de l'appli : lectures et écritures (react-query).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  Bilan, DuelPair, ExportPreview, ExportSummary, Health, ImportRow, ImportState, MatchStatus, Named, SagaDetail, SagaSource, SagaSummary, Tier,
  TierList, TierListDetail, TmdbResult, WorkDetail, WorkSummary,
} from '@shared/types';
import { api } from './api';

export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: () => api<Health>('/api/health'), refetchInterval: 60_000 });
/** Le bilan d'une année ; se recharge tant que TMDb complète des fiches (genres, durées). */
export const useBilan = (year: number) => useQuery({
  queryKey: ['bilan', year], queryFn: () => api<Bilan>(`/api/bilan?year=${year}`),
  refetchInterval: (q) => (q.state.data?.completing ? 2000 : false),
});
export const useWorks = () => useQuery({ queryKey: ['works'], queryFn: () => api<WorkSummary[]>('/api/works') });
export const useWork = (id: string) => useQuery({ queryKey: ['work', id], queryFn: () => api<WorkDetail>(`/api/works/${encodeURIComponent(id)}`) });
export const useSearch = (q: string) => useQuery({
  queryKey: ['tmdb', q], enabled: q.trim().length > 1, staleTime: 5 * 60_000,
  queryFn: () => api<TmdbResult[]>(`/api/tmdb/search?q=${encodeURIComponent(q.trim())}`),
});

export function useRefresh() {
  const qc = useQueryClient();
  return () => { for (const key of ['works', 'work', 'bilan', 'health', 'tmdb', 'import', 'export', 'sagas', 'saga']) void qc.invalidateQueries({ queryKey: [key] }); };
}
const onError = (e: Error) => toast.error(e.message);

export interface AddFilm { tmdbId: number; seen: 'date' | 'forgot' | 'no'; date?: string | null; rating?: number | null; review?: string }
export interface UnseenBackup {
  viewings: { id: string; date: string | null; source: 'manuel' | 'plex' | 'letterboxd'; rewatch: boolean; exportedAt: string | null; exportId: string | null }[];
  pending: 'a_revoir' | 'a_noter' | null;
}
export function useWorkActions() {
  const refresh = useRefresh();
  const add = useMutation({ mutationFn: (a: AddFilm) => api<WorkDetail>('/api/works', 'POST', a), onSuccess: refresh, onError });
  const update = useMutation({
    mutationFn: ({ id, ...patch }: { id: string; rating?: number | null; review?: string; pending?: 'a_revoir' | 'a_noter' | null }) => api<WorkDetail>(`/api/works/${id}`, 'PATCH', patch),
    onSuccess: refresh, onError,
  });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/works/${id}`, 'DELETE'), onSuccess: refresh, onError });
  const rewatch = useMutation({ mutationFn: (b: { ids: string[]; on: boolean }) => api<{ updated: number }>('/api/works/rewatch', 'POST', b), onSuccess: refresh, onError });
  const addViewing = useMutation({ mutationFn: ({ id, date }: { id: string; date: string | null }) => api<WorkDetail>(`/api/works/${id}/viewings`, 'POST', { date }), onSuccess: refresh, onError });
  const updateViewing = useMutation({ mutationFn: ({ id, ...p }: { id: string; date?: string | null; rewatch?: boolean }) => api<WorkDetail>(`/api/viewings/${id}`, 'PATCH', p), onSuccess: refresh, onError });
  const removeViewing = useMutation({ mutationFn: (id: string) => api<WorkDetail>(`/api/viewings/${id}`, 'DELETE'), onSuccess: refresh, onError });
  const removeMany = useMutation({ mutationFn: (ids: string[]) => api<{ deleted: number }>('/api/works/delete', 'POST', { ids }), onSuccess: refresh, onError });
  // « Pas vu » : la réponse (visionnages retirés) sert à « Annuler »
  const unseen = useMutation({ mutationFn: (id: string) => api<UnseenBackup>(`/api/works/${id}/unseen`, 'POST', {}), onSuccess: refresh, onError });
  const restore = useMutation({ mutationFn: ({ id, ...b }: UnseenBackup & { id: string }) => api<WorkDetail>(`/api/works/${id}/restore`, 'POST', b), onSuccess: refresh, onError });
  return { add, update, remove, removeMany, rewatch, addViewing, updateViewing, removeViewing, unseen, restore };
}

// ── import Letterboxd ──
export const useImportState = () => useQuery({
  queryKey: ['import'], queryFn: () => api<{ current: ImportState | null; lists: { name: string; films: number }[] }>('/api/import'),
  refetchInterval: (q) => (q.state.data?.current?.phase === 'matching' ? 1500 : false),
});
export const useImportRows = (id: string | undefined, status: MatchStatus) => useQuery({
  queryKey: ['import', id, status], enabled: !!id,
  queryFn: () => api<ImportState & { rows: ImportRow[] }>(`/api/import/${id}?status=${status}`),
});
export function useImportActions() {
  const refresh = useRefresh();
  const upload = useMutation({ mutationFn: (zip: string) => api<ImportState>('/api/import/letterboxd', 'POST', { zip }), onSuccess: refresh, onError });
  const resolve = useMutation({ mutationFn: ({ id, tmdbId }: { id: string; tmdbId: number | null }) => api(`/api/import/rows/${id}`, 'POST', { tmdbId }), onSuccess: refresh, onError });
  const apply = useMutation({ mutationFn: (id: string) => api<{ films: number; viewings: number }>(`/api/import/${id}/apply`, 'POST'), onSuccess: refresh, onError });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/api/import/${id}`, 'DELETE'), onSuccess: refresh, onError });
  return { upload, resolve, apply, cancel };
}

// ── correction, export, sagas, tier lists ──

export function useRelink() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: ({ id, tmdbId }: { id: string; tmdbId: number }) => api<WorkDetail>(`/api/works/${id}/relink`, 'POST', { tmdbId }), onSuccess: refresh, onError });
}

export const useExport = () => useQuery({ queryKey: ['export'], queryFn: () => api<ExportPreview & { history: ExportSummary[] }>('/api/export') });
export function useCreateExport() {
  const qc = useQueryClient(); const refresh = useRefresh();
  return useMutation({ mutationFn: () => api<ExportSummary>('/api/export', 'POST'), onSuccess: () => { refresh(); void qc.invalidateQueries({ queryKey: ['export'] }); }, onError });
}

export const useSagas = () => useQuery({ queryKey: ['sagas'], queryFn: () => api<SagaSummary[]>('/api/sagas') });
export const useSaga = (id: string) => useQuery({ queryKey: ['saga', id], queryFn: () => api<SagaDetail>(`/api/sagas/${encodeURIComponent(id)}`) });
export const useTmdbNamed = (kind: 'collections' | 'keywords', q: string) => useQuery({
  queryKey: ['tmdb', kind, q], enabled: q.trim().length > 1, staleTime: 5 * 60_000,
  queryFn: () => api<Named[]>(`/api/tmdb/${kind}?q=${encodeURIComponent(q.trim())}`),
});
function useSagaRefresh() {
  const qc = useQueryClient(); const refresh = useRefresh();
  return () => { refresh(); for (const k of ['sagas', 'saga', 'tierlists', 'tierlist', 'export']) void qc.invalidateQueries({ queryKey: [k] }); };
}
export function useSagaActions() {
  const refresh = useSagaRefresh();
  const create = useMutation({
    mutationFn: (b: { name?: string; source: SagaSource; sourceId?: string | number | null; missingAs?: 'pas_vu' | 'a_revoir' }) => api<SagaDetail>('/api/sagas', 'POST', b),
    onSuccess: refresh, onError,
  });
  const rename = useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api<SagaDetail>(`/api/sagas/${id}`, 'PATCH', { name }), onSuccess: refresh, onError });
  const remove = useMutation({ mutationFn: (id: string) => api(`/api/sagas/${id}`, 'DELETE'), onSuccess: refresh, onError });
  const update = useMutation({ mutationFn: (id: string) => api<{ added: number }>(`/api/sagas/${id}/refresh`, 'POST'), onSuccess: refresh, onError });
  const addWork = useMutation({ mutationFn: ({ id, ...b }: { id: string; workId?: string; tmdbId?: number }) => api<SagaDetail>(`/api/sagas/${id}/works`, 'POST', b), onSuccess: refresh, onError });
  const removeWork = useMutation({ mutationFn: ({ id, workId }: { id: string; workId: string }) => api<SagaDetail>(`/api/sagas/${id}/works/${workId}`, 'DELETE'), onSuccess: refresh, onError });
  return { create, rename, remove, update, addWork, removeWork };
}

export const useTierLists = (sagaId?: string) => useQuery({ queryKey: ['tierlists', sagaId ?? 'all'], queryFn: () => api<TierList[]>(`/api/tierlists${sagaId ? `?saga=${sagaId}` : ''}`) });
export const useTierList = (id: string) => useQuery({ queryKey: ['tierlist', id], queryFn: () => api<TierListDetail>(`/api/tierlists/${encodeURIComponent(id)}`) });
export const useDuel = (id: string, enabled: boolean) => useQuery({ queryKey: ['duel', id], enabled, staleTime: Infinity, queryFn: () => api<{ pair: DuelPair | null }>(`/api/tierlists/${id}/duel`) });
export function useTierActions(id: string) {
  const qc = useQueryClient(); const refresh = useSagaRefresh();
  const setList = (d: TierListDetail) => { qc.setQueryData(['tierlist', id], d); refresh(); };
  const setDuel = (d: { pair: DuelPair | null }) => { qc.setQueryData(['duel', id], d); void qc.invalidateQueries({ queryKey: ['tierlist', id] }); };
  const create = useMutation({ mutationFn: (b: { sagaId: string; name?: string }) => api<TierList>('/api/tierlists', 'POST', b), onSuccess: refresh, onError });
  const patch = useMutation({ mutationFn: (b: { name?: string; includeRewatch?: boolean; tiers?: Tier[] }) => api<TierListDetail>(`/api/tierlists/${id}`, 'PATCH', b), onSuccess: (d) => { setList(d); void qc.invalidateQueries({ queryKey: ['duel', id] }); }, onError });
  const remove = useMutation({ mutationFn: () => api(`/api/tierlists/${id}`, 'DELETE'), onSuccess: refresh, onError });
  const place = useMutation({
    mutationFn: ({ workId, tier, index }: { workId: string; tier: string | null; index?: number }) => api<TierListDetail>(`/api/tierlists/${id}/items/${workId}`, 'PUT', { tier, index }),
    onMutate: ({ workId, tier }) => {
      // déplacement immédiat à l'écran, le serveur confirme ensuite
      const cur = qc.getQueryData<TierListDetail>(['tierlist', id]);
      if (cur) qc.setQueryData(['tierlist', id], { ...cur, items: cur.items.map((i) => (i.work.id === workId ? { ...i, tier, position: 9999 } : i)) });
    },
    onSuccess: setList, onError,
  });
  const duel = useMutation({ mutationFn: (b: { winner: string; loser: string }) => api<{ pair: DuelPair | null }>(`/api/tierlists/${id}/duel`, 'POST', b), onSuccess: setDuel, onError });
  const undo = useMutation({ mutationFn: () => api<{ pair: DuelPair | null }>(`/api/tierlists/${id}/duel/undo`, 'POST'), onSuccess: setDuel, onError });
  const reset = useMutation({ mutationFn: () => api<TierListDetail>(`/api/tierlists/${id}/duel/reset`, 'POST'), onSuccess: (d) => { setList(d); void qc.invalidateQueries({ queryKey: ['duel', id] }); }, onError });
  const apply = useMutation({ mutationFn: () => api<TierListDetail>(`/api/tierlists/${id}/apply`, 'POST'), onSuccess: setList, onError });
  return { create, patch, remove, place, duel, undo, reset, apply };
}
