// Données de l'appli : lectures et écritures (react-query).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Health, ImportRow, ImportState, MatchStatus, TmdbResult, WorkDetail, WorkSummary } from '@shared/types';
import { api } from './api';

export const useHealth = () => useQuery({ queryKey: ['health'], queryFn: () => api<Health>('/api/health'), refetchInterval: 60_000 });
export const useWorks = () => useQuery({ queryKey: ['works'], queryFn: () => api<WorkSummary[]>('/api/works') });
export const useWork = (id: string) => useQuery({ queryKey: ['work', id], queryFn: () => api<WorkDetail>(`/api/works/${encodeURIComponent(id)}`) });
export const useSearch = (q: string) => useQuery({
  queryKey: ['tmdb', q], enabled: q.trim().length > 1, staleTime: 5 * 60_000,
  queryFn: () => api<TmdbResult[]>(`/api/tmdb/search?q=${encodeURIComponent(q.trim())}`),
});

export function useRefresh() {
  const qc = useQueryClient();
  return () => { for (const key of ['works', 'work', 'health', 'tmdb', 'import']) void qc.invalidateQueries({ queryKey: [key] }); };
}
const onError = (e: Error) => toast.error(e.message);

export interface AddFilm { tmdbId: number; seen: 'date' | 'forgot' | 'no'; date?: string | null; rating?: number | null; review?: string }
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
  return { add, update, remove, rewatch, addViewing, updateViewing, removeViewing };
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
