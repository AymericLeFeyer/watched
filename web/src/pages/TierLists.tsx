// Toutes les tier lists, à un clic de la barre latérale ; une saga sans tier list (au moins deux films vus) se lance d'ici.
import { Link, useNavigate } from 'react-router';
import { ListOrdered, Plus } from 'lucide-react';
import { Empty, PageHeader } from 'vibe-design';
import type { SagaSummary } from '@shared/types';
import { useSagas, useTierActions, useTierLists } from '@/lib/queries';
import { poster } from '@/components/film';

export function TierLists() {
  const { data: lists } = useTierLists();
  const { data: sagas } = useSagas();
  const { create } = useTierActions('');
  const nav = useNavigate();
  if (!lists || !sagas) return <Empty>Chargement…</Empty>;
  const sagaOf = new Map(sagas.map((s) => [s.id, s]));
  const without = sagas.filter((s) => s.seen >= 2 && !lists.some((t) => t.sagaId === s.id));
  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker="Watched" title="Tier lists" />
      {!lists.length && !without.length ? (
        <Empty>Aucune tier list. Elles se font sur une saga : <Link to="/sagas" className="ml-1 text-hud underline">crée une saga</Link>.</Empty>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {lists.map((t) => {
            const s = sagaOf.get(t.sagaId);
            return (
              <Link key={t.id} to={`/tierlists/${t.id}`} className="panel flex gap-3 p-3 transition-colors hover:border-hud/50">
                <Mosaic s={s} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex items-center gap-1.5 truncate font-semibold"><ListOrdered size={14} className="shrink-0 text-hud" /> {t.name}</div>
                  {t.name !== t.sagaName && <div className="truncate text-xs text-muted">{t.sagaName}</div>}
                  {s && <div className="text-xs text-muted">{s.seen} films vus{s.rewatch ? ` · ${s.rewatch} à revoir` : ''}</div>}
                </div>
              </Link>
            );
          })}
          {without.map((s) => (
            <button key={s.id} type="button" disabled={create.isPending}
              onClick={() => create.mutate({ sagaId: s.id }, { onSuccess: (t) => nav(`/tierlists/${t.id}`) })}
              className="panel flex gap-3 border-dashed p-3 text-left opacity-80 transition-colors hover:border-hud/50 hover:opacity-100">
              <Mosaic s={s} />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center gap-1.5 truncate font-semibold"><Plus size={14} className="shrink-0" /> {s.name}</div>
                <div className="text-xs text-muted">Pas encore de tier list · {s.seen} films vus</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Mosaic({ s }: { s: SagaSummary | undefined }) {
  return (
    <div className="grid w-20 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded">
      {Array.from({ length: 4 }, (_, i) => s?.posters[i]
        ? <img key={i} src={poster(s.posters[i]!, 'w185')!} alt="" className="aspect-[2/3] w-full object-cover" loading="lazy" />
        : <div key={i} className="aspect-[2/3] bg-line-soft" />)}
    </div>
  );
}
