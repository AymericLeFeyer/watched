// Une saga : ses films par année (vus, à revoir, pas vus), ses tier lists, et l'édition libre (ajouter, retirer, renommer).
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, ListOrdered, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Empty, PageHeader, Panel, cx } from 'vibe-design';
import type { SagaDetail, WorkSummary } from '@shared/types';
import { useSaga, useSagaActions, useSearch, useTierActions, useTierLists } from '@/lib/queries';
import { Poster, Score, StateBadge } from '@/components/film';

const SOURCE = { tmdb_collection: 'collection TMDb', tmdb_keyword: 'mot-clé TMDb', letterboxd: 'liste Letterboxd', perso: 'faite à la main' };

export function Saga() {
  const { id = '' } = useParams();
  const { data: s, error } = useSaga(id);
  if (error) return <Empty>{error.message}</Empty>;
  if (!s) return <Empty>Chargement…</Empty>;
  return <SagaPage s={s} />;
}

function SagaPage({ s }: { s: SagaDetail }) {
  const [editing, setEditing] = useState(false);
  const { rename, remove, update, removeWork } = useSagaActions();
  const nav = useNavigate();
  const seen = s.works.filter((w) => w.state !== 'pas_vu');
  const unseen = s.works.filter((w) => w.state === 'pas_vu');
  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker={<Link to="/sagas" className="inline-flex items-center gap-1 hover:underline"><ArrowLeft size={12} /> Sagas</Link>} title={s.name} right={
        <div className="flex flex-wrap gap-2">
          {s.source !== 'perso' && (
            <button type="button" className="btn" disabled={update.isPending} title="Ajouter les films apparus depuis dans la source (ceux retirés à la main ne reviennent pas)"
              onClick={() => update.mutate(s.id, { onSuccess: (r) => toast.success(r.added ? `${r.added} film${r.added > 1 ? 's' : ''} ajouté${r.added > 1 ? 's' : ''}` : 'Rien de nouveau') })}>
              <RefreshCw size={14} /> Mettre à jour
            </button>
          )}
          <button type="button" className={cx('btn', editing && 'btn-primary')} onClick={() => setEditing(!editing)}><Pencil size={14} /> {editing ? 'Terminé' : 'Modifier'}</button>
        </div>
      } />
      <p className="-mt-3 text-sm text-muted">{SOURCE[s.source]} · {s.works.length} films · {seen.length} vus · {unseen.length} pas vus</p>

      {editing && (
        <Panel title="Modifier la saga">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1.5"><span className="label">Nom</span>
              <input defaultValue={s.name} className="h-9 w-64 px-3 text-sm" onBlur={(e) => { if (e.target.value.trim() && e.target.value !== s.name) rename.mutate({ id: s.id, name: e.target.value }); }} />
            </label>
            <button type="button" className="btn ml-auto text-bad" onClick={() => {
              if (confirm(`Supprimer la saga « ${s.name} » et ses tier lists ? Les films vus restent dans Watched ; ceux « pas vus » qui ne sont dans aucune autre saga disparaissent.`)) remove.mutate(s.id, { onSuccess: () => nav('/sagas') });
            }}><Trash2 size={14} /> Supprimer la saga</button>
          </div>
          <AddFilm sagaId={s.id} />
        </Panel>
      )}

      <TierLists s={s} />

      <Panel title={`Vus (${seen.length})`}>
        {!seen.length ? <p className="text-sm text-muted">Aucun film vu dans cette saga.</p> : <Grid works={seen} editing={editing} onRemove={(w) => removeWork.mutate({ id: s.id, workId: w.id })} />}
      </Panel>
      {!!unseen.length && (
        <Panel title={`Pas encore vus (${unseen.length})`}>
          <Grid works={unseen} editing={editing} onRemove={(w) => removeWork.mutate({ id: s.id, workId: w.id })} dim />
        </Panel>
      )}
    </div>
  );
}

function Grid({ works, editing, onRemove, dim }: { works: WorkSummary[]; editing: boolean; onRemove: (w: WorkSummary) => void; dim?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8">
      {works.map((w) => (
        <div key={w.id} className={cx('relative min-w-0', dim && 'opacity-60 hover:opacity-100')}>
          <Link to={`/film/${w.id}`}>
            <Poster path={w.posterPath} title={w.title} size="w185" />
            <div className="mt-1 truncate text-xs" title={w.title}>{w.title}</div>
          </Link>
          <div className="flex items-center gap-1 text-[11px] text-muted">{w.year ?? '—'} {w.rating !== null ? <Score rating={w.rating} /> : w.state !== 'pas_vu' && <StateBadge state={w.state} className="!px-1.5 !py-0 !text-[10px]" />}</div>
          {editing && (
            <button type="button" onClick={() => onRemove(w)} title="Retirer de la saga" aria-label={`Retirer ${w.title} de la saga`}
              className="absolute top-1 right-1 rounded-full bg-black/80 p-1 text-bad hover:bg-black"><X size={14} /></button>
          )}
        </div>
      ))}
    </div>
  );
}

function AddFilm({ sagaId }: { sagaId: string }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const search = useSearch(query);
  const { addWork } = useSagaActions();
  return (
    <div className="mt-4 border-t border-line-soft pt-4">
      <span className="label">Ajouter un film</span>
      <form className="mt-1.5 flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Titre…" className="h-9 min-w-0 flex-1 px-3 text-sm" />
        <button type="submit" className="btn"><Search size={14} /></button>
      </form>
      <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
        {search.data?.map((r) => (
          <button key={r.tmdbId} type="button" className="w-20 shrink-0 text-left" disabled={addWork.isPending}
            onClick={() => addWork.mutate({ id: sagaId, tmdbId: r.tmdbId }, { onSuccess: () => toast.success(`${r.title} ajouté`) })}>
            <Poster path={r.posterPath} title={r.title} size="w185" />
            <div className="mt-1 truncate text-[11px]">{r.title}</div>
            <div className="text-[11px] text-muted">{r.year ?? '—'}{r.workId ? ' · dans Watched' : ''}</div>
          </button>
        ))}
      </div>
    </div>
  );
}

function TierLists({ s }: { s: SagaDetail }) {
  const { data: lists } = useTierLists(s.id);
  const { create } = useTierActions('');
  const nav = useNavigate();
  const seen = s.works.filter((w) => w.state !== 'pas_vu').length;
  return (
    <Panel title="Tier lists" right={
      <button type="button" className="btn btn-primary" disabled={create.isPending || seen < 2}
        onClick={() => create.mutate({ sagaId: s.id }, { onSuccess: (t) => nav(`/tierlists/${t.id}`) })}><Plus size={14} /> Nouvelle tier list</button>
    }>
      {!lists?.length ? <p className="text-sm text-muted">{seen < 2 ? 'Il faut au moins deux films vus.' : 'Classe les films vus de la saga, à la main ou par duels.'}</p> : (
        <div className="flex flex-wrap gap-2">
          {lists.map((t) => <Link key={t.id} to={`/tierlists/${t.id}`} className="btn"><ListOrdered size={14} /> {t.name}</Link>)}
        </div>
      )}
    </Panel>
  );
}
