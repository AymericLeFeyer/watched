// Les films « à revoir », filtrables par saga (les sagas de Watched, sinon la collection TMDb du film).
import { useState } from 'react';
import { Link } from 'react-router';
import { Eye, History, Undo2 } from 'lucide-react';
import { Empty, PageHeader, Panel, cx } from 'vibe-design';
import { useSagas, useWorkActions, useWorks } from '@/lib/queries';
import { Poster, Score, todayIso } from '@/components/film';

const SANS = '— sans saga —';

export function ARevoir() {
  const { data: works } = useWorks();
  const [saga, setSaga] = useState<string | null>(null);
  const { data: sagaList } = useSagas();
  const { addViewing, rewatch } = useWorkActions();
  if (!works) return <Empty>Chargement…</Empty>;
  const list = works.filter((w) => w.state === 'a_revoir');
  // les sagas d'un film : celles de Watched, sinon sa collection TMDb
  const sagasOf = (id: string, coll: string | null): string[] => {
    const own = (sagaList ?? []).filter((s) => s.workIds.includes(id)).map((s) => s.name);
    return own.length ? own : [coll ?? SANS];
  };
  const counts = new Map<string, number>();
  for (const w of list) for (const s of sagasOf(w.id, w.collectionName)) counts.set(s, (counts.get(s) ?? 0) + 1);
  const sagas = [...counts.keys()].sort((a, b) => (a === SANS ? 1 : b === SANS ? -1 : a.localeCompare(b, 'fr')));
  const shown = list.filter((w) => !saga || sagasOf(w.id, w.collectionName).includes(saga)).sort((a, b) => (a.year ?? 0) - (b.year ?? 0));

  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker="Watched" title="À revoir" />
      <p className="text-sm text-muted">Des films vus mais trop oubliés pour être notés honnêtement. Revu (sur Plex ou ajouté ici), un film passe « à noter ».
        Pour en ajouter plusieurs d’un coup : <Link to="/" className="text-hud underline">Mes films</Link> → Sélectionner.</p>
      {sagas.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={cx('btn', !saga && 'btn-primary')} onClick={() => setSaga(null)}>Toutes <span className="num text-muted">{list.length}</span></button>
          {sagas.map((s) => (
            <button key={s} type="button" className={cx('btn', saga === s && 'btn-primary')} onClick={() => setSaga(saga === s ? null : s)}>
              {s} <span className="num text-muted">{counts.get(s)}</span>
            </button>
          ))}
        </div>
      )}
      {!shown.length ? <Empty><History size={16} className="mr-2" /> Rien à revoir.</Empty> : (
        <Panel>
          <ul className="flex flex-col divide-y divide-line-soft">
            {shown.map((w) => (
              <li key={w.id} className="flex items-center gap-3 py-2.5">
                <Link to={`/film/${w.id}`} className="w-12 shrink-0"><Poster path={w.posterPath} title={w.title} size="w185" bare /></Link>
                <div className="min-w-0 flex-1">
                  <Link to={`/film/${w.id}`} className="block truncate hover:underline">{w.title}</Link>
                  <div className="text-xs text-muted">{w.year ?? '—'}{w.collectionName ? ` · ${w.collectionName}` : ''}{w.rating !== null && <> · ancienne note <Score rating={w.rating} /></>}</div>
                </div>
                <button type="button" className="btn btn-primary" title="Revu aujourd’hui : il passe « à noter »" onClick={() => addViewing.mutate({ id: w.id, date: todayIso() })}>
                  <Eye size={14} /> <span className="hidden sm:inline">Revu aujourd’hui</span>
                </button>
                <button type="button" className="btn" title="Je m’en souviens assez : il sort de la liste" onClick={() => rewatch.mutate({ ids: [w.id], on: false })}>
                  <Undo2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
