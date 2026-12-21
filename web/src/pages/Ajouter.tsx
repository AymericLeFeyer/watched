// Ajouter un film par recherche TMDb (ex. en sortant du cinéma) : vu à une date (avec la note tout de suite si on veut),
// déjà vu mais oublié (→ à revoir), ou pas vu. Un film déjà dans Watched reçoit un visionnage de plus.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Search, X } from 'lucide-react';
import { Empty, Notice, PageHeader, Panel, Segmented, cx } from 'vibe-design';
import type { TmdbResult } from '@shared/types';
import { useHealth, useSearch, useWorkActions } from '@/lib/queries';
import { Poster, RatingPicker, todayIso } from '@/components/film';

export function Ajouter() {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [pick, setPick] = useState<TmdbResult | null>(null);
  const { data: health } = useHealth();
  const search = useSearch(debounced);
  useEffect(() => { const t = window.setTimeout(() => setDebounced(query), 300); return () => window.clearTimeout(t); }, [query]);
  const onType = setQuery;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker="Watched" title="Ajouter un film" />
      {health && !health.tmdb && <Notice tone="warn">TMDb n’est pas relié : la variable <code>TMDB_TOKEN</code> manque sur la stack.</Notice>}
      <Panel>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input type="search" autoFocus value={query} onChange={(e) => onType(e.target.value)} placeholder="Titre du film…"
            aria-label="Chercher un film sur TMDb" className="h-11 w-full pr-9 pl-9" />
          {query && <button type="button" onClick={() => onType('')} aria-label="Effacer" className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted hover:text-text"><X size={14} /></button>}
        </div>
      </Panel>

      {pick && <AddForm film={pick} onClose={() => setPick(null)} />}

      {debounced.trim().length > 1 && (
        search.isLoading ? <Empty>Recherche…</Empty>
          : search.error ? <Notice tone="warn">{search.error.message}</Notice>
            : !search.data?.length ? <Empty>Aucun film trouvé pour « {debounced.trim()} ».</Empty>
              : (
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-7">
                  {search.data.map((r) => (
                    <button key={r.tmdbId} type="button" onClick={() => setPick(r)} className={cx('min-w-0 text-left transition-opacity hover:opacity-85', pick?.tmdbId === r.tmdbId && 'opacity-60')}>
                      <Poster path={r.posterPath} title={r.title} size="w185" />
                      <div className="mt-1.5 truncate text-sm" title={r.title}>{r.title}</div>
                      <div className="text-xs text-muted">{r.year ?? '—'}{r.workId && <span className="ml-1.5 text-hud">· déjà dans Watched</span>}</div>
                    </button>
                  ))}
                </div>
              )
      )}
    </div>
  );
}

type Seen = 'date' | 'forgot' | 'no';

function AddForm({ film, onClose }: { film: TmdbResult; onClose: () => void }) {
  const [seen, setSeen] = useState<Seen>('date');
  const [date, setDate] = useState(todayIso());
  const [rating, setRating] = useState<number | null>(null);
  const { add } = useWorkActions();
  const nav = useNavigate();
  const submit = () => add.mutate(
    { tmdbId: film.tmdbId, seen, date: seen === 'date' ? date : null, rating: seen === 'date' ? rating : null },
    { onSuccess: (w) => nav(`/film/${w.id}`) },
  );
  return (
    <Panel title={<>{film.title} <span className="text-muted">({film.year ?? '?'})</span></>} right={<button type="button" className="btn" onClick={onClose}><X size={14} /></button>}>
      <div className="flex gap-4">
        <Poster path={film.posterPath} title={film.title} size="w185" className="hidden w-28 shrink-0 sm:block" />
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {film.workId && <Notice>Ce film est déjà dans Watched : un visionnage s’ajoute à sa fiche.</Notice>}
          <Segmented<Seen> label="Vu ?" size="md" value={seen} onChange={setSeen} options={[
            { value: 'date', label: 'Vu' }, { value: 'forgot', label: 'Vu, mais oublié' }, { value: 'no', label: 'Pas vu' },
          ]} />
          {seen === 'date' && (
            <>
              <label className="flex flex-col gap-1.5"><span className="label">Date</span>
                <input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} className="h-10 w-48 px-3" />
              </label>
              <div className="flex flex-col gap-1.5"><span className="label">Note (facultative, sinon il sera « à noter »)</span>
                <RatingPicker value={rating} onChange={(n) => setRating(rating === n ? null : n)} />
              </div>
            </>
          )}
          {seen === 'forgot' && <p className="text-sm text-muted">Il entre « à revoir » : l’appli te conseillera de le revoir avant de le noter.</p>}
          {seen === 'no' && <p className="text-sm text-muted">Il entre « pas vu », par exemple pour compléter une saga.</p>}
          <div><button type="button" className="btn btn-primary" disabled={add.isPending || (seen === 'date' && !date)} onClick={submit}>Ajouter</button></div>
        </div>
      </div>
    </Panel>
  );
}
