// Mes films : recherche (titre, sans accents), filtre par état et tri (par note par défaut) gardés dans l'adresse, et sélection pour passer
// plusieurs films « à revoir » d'un coup (ex. toute une saga) ou les supprimer.
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router';
import { CheckSquare, EyeOff, History, Plus, Search, Square, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Empty, PageHeader, Panel, Segmented, cx } from 'vibe-design';
import type { State, WorkSummary } from '@shared/types';
import { STATES, STATE_LABEL } from '@shared/types';
import { useWorkActions, useWorks } from '@/lib/queries';
import { Poster, STATE_COLOR, Score, StateBadge, fold } from '@/components/film';

type Sort = 'recent' | 'note' | 'titre' | 'annee';
const SORTS: Record<Sort, (a: WorkSummary, b: WorkSummary) => number> = {
  recent: (a, b) => (b.lastViewed ?? '').localeCompare(a.lastViewed ?? '') || b.updatedAt.localeCompare(a.updatedAt),
  note: (a, b) => (b.rating ?? -1) - (a.rating ?? -1) || a.title.localeCompare(b.title),
  titre: (a, b) => a.title.localeCompare(b.title, 'fr'),
  annee: (a, b) => (b.year ?? 0) - (a.year ?? 0),
};

export function Films() {
  const { data: works } = useWorks();
  const [params, setParams] = useSearchParams();
  const { search, state: navState } = useLocation();
  const back = useNavigationType() === 'POP' || !!(navState as { back?: boolean } | null)?.back;
  // filtre, tri et recherche vivent dans l'adresse : revenir d'une fiche les retrouve
  const query = params.get('q') ?? '';
  const sort: Sort = (params.get('tri') as Sort | null) && (params.get('tri')! in SORTS) ? params.get('tri') as Sort : 'note';
  const setParam = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const setQuery = (v: string) => setParam('q', v || null);
  const setSort = (v: Sort) => setParam('tri', v === 'note' ? null : v);
  useEffect(() => { sessionStorage.setItem('films-url', `/${search}`); }, [search]);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const { rewatch, removeMany } = useWorkActions();
  const state = params.get('etat') as State | null;
  const counts = useMemo(() => Object.fromEntries(STATES.map((s) => [s, works?.filter((w) => w.state === s).length ?? 0])) as Record<State, number>, [works]);

  // retour d'une fiche : même endroit dans la liste
  useEffect(() => {
    if (!works) return;
    const y = Number(sessionStorage.getItem('films-scroll') || 0);
    if (y && back) requestAnimationFrame(() => window.scrollTo(0, y));
    return () => { sessionStorage.setItem('films-scroll', String(window.scrollY)); };
  }, [!works]);

  if (!works) return <Empty>Chargement…</Empty>;
  const q = fold(query.trim());
  const shown = works
    .filter((w) => (!state || w.state === state) && (!q || fold(`${w.title} ${w.originalTitle ?? ''} ${w.collectionName ?? ''}`).includes(q)))
    .sort(SORTS[sort]);
  const setState = (s: State | null) => { sessionStorage.removeItem('films-scroll'); setParam('etat', s); };
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker="Watched" title="Mes films" right={
        <div className="flex gap-2">
          <button type="button" className={cx('btn', selected && 'btn-primary')} onClick={() => setSelected(selected ? null : new Set())}>
            <CheckSquare size={14} /> {selected ? 'Fin de la sélection' : 'Sélectionner'}
          </button>
          <Link to="/ajouter" className="btn btn-primary"><Plus size={14} /> Ajouter</Link>
        </div>
      } />

      <Panel>
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher dans mes films (titre, saga)…"
            aria-label="Chercher dans mes films" className="h-10 w-full pr-9 pl-9 text-sm" onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }} />
          {query && <button type="button" onClick={() => setQuery('')} aria-label="Effacer" className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted hover:text-text"><X size={14} /></button>}
        </div>
      </Panel>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={cx('btn', !state && 'btn-primary')} onClick={() => setState(null)}>Tous <span className="num text-muted">{works.length}</span></button>
        {STATES.map((s) => (
          <button key={s} type="button" className={cx('btn', state === s && 'btn-primary')} onClick={() => setState(state === s ? null : s)}>
            <span className="h-2 w-2 rounded-full" style={{ background: STATE_COLOR[s] }} />{STATE_LABEL[s]} <span className="num text-muted">{counts[s]}</span>
          </button>
        ))}
        <div className="ml-auto">
          <Segmented label="Trier" value={sort} onChange={setSort} options={[
            { value: 'note', label: 'Note' }, { value: 'recent', label: 'Récents' }, { value: 'titre', label: 'Titre' }, { value: 'annee', label: 'Année' },
          ]} />
        </div>
      </div>

      {selected && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-warn/40 bg-panel px-3 py-2 text-sm shadow-lg">
          <span className="num">{selected.size}</span> sélectionné{selected.size > 1 ? 's' : ''}
          <button type="button" className="btn" onClick={() => setSelected(new Set(shown.map((w) => w.id)))}>Tout ce qui est affiché ({shown.length})</button>
          <button type="button" className="btn ml-auto text-bad" disabled={!selected.size || removeMany.isPending} onClick={() => {
            const ids = [...selected];
            const onLb = (works ?? []).filter((w) => selected.has(w.id) && w.exported > 0).length;
            const n = ids.length;
            if (!confirm(`Supprimer définitivement ${n} film${n > 1 ? 's' : ''} de Watched, avec note${n > 1 ? 's' : ''}, critique${n > 1 ? 's' : ''} et visionnages ?`
              + (onLb ? `\n\n${onLb} ${onLb > 1 ? 'sont' : 'est'} déjà sur Letterboxd : ${onLb > 1 ? 'ils y resteront' : 'il y restera'}, à retirer à la main là-bas.` : ''))) return;
            removeMany.mutate(ids, { onSuccess: (r) => { setSelected(null); toast.success(`${r.deleted} film${r.deleted > 1 ? 's' : ''} supprimé${r.deleted > 1 ? 's' : ''}`); } });
          }}><Trash2 size={14} /> Supprimer</button>
          <button type="button" className="btn btn-primary" disabled={!selected.size || rewatch.isPending}
            onClick={() => rewatch.mutate({ ids: [...selected], on: true }, { onSuccess: () => setSelected(null) })}>
            <History size={14} /> Passer en « À revoir »
          </button>
        </div>
      )}

      {!works.length ? (
        <Empty>Aucun film pour l’instant. <Link to="/ajouter" className="ml-1 text-hud underline">Ajoute le dernier vu</Link> ou <Link to="/reglages/import" className="ml-1 text-hud underline">importe Letterboxd</Link>.</Empty>
      ) : !shown.length ? (
        <Empty>Aucun film{state ? ` « ${STATE_LABEL[state]} »` : ''}{q ? ` qui correspond à « ${query.trim()} »` : ''}.</Empty>
      ) : (
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-7">
          {shown.map((w) => <FilmCard key={w.id} w={w} selecting={!!selected} on={selected?.has(w.id) ?? false} onToggle={() => toggle(w.id)} />)}
        </div>
      )}
      {/* demandé par les conditions de l'API TMDb */}
      <p className="mt-4 text-center text-xs text-faint">
        Données et affiches : <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" className="font-semibold hover:text-muted">TMDB</a>.
        Ce produit utilise l’API TMDB mais n’est ni approuvé ni certifié par TMDB.
      </p>
    </div>
  );
}

function FilmCard({ w, selecting, on, onToggle }: { w: WorkSummary; selecting: boolean; on: boolean; onToggle: () => void }) {
  const body = (
    <>
      <div className="relative">
        <Poster path={w.posterPath} title={w.title} className={cx(on && 'ring-2 ring-warn')} />
        {w.rating !== null && <span className="absolute top-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-xs"><Score rating={w.rating} /></span>}
        {selecting && <span className="absolute top-1.5 left-1.5 rounded bg-black/75 p-0.5 text-warn">{on ? <CheckSquare size={16} /> : <Square size={16} />}</span>}
      </div>
      <div className="mt-1.5 min-w-0">
        <div className="truncate text-sm text-text" title={w.title}>{w.title}</div>
        <div className="flex items-center gap-1.5 text-xs text-muted">{w.year ?? '—'}{w.state !== 'note' && <StateBadge state={w.state} className="!px-1.5 !py-0 !text-[10px]" />}</div>
      </div>
    </>
  );
  if (selecting) return <button type="button" onClick={onToggle} className="min-w-0 text-left">{body}</button>;
  return (
    <div className="group relative min-w-0">
      <Link to={`/film/${w.id}`} className="block transition-opacity hover:opacity-85">{body}</Link>
      {w.state === 'a_noter' && <QuickRate w={w} />}
    </div>
  );
}

/**
 * Noter sans ouvrir la fiche (films « à noter ») : au survol de l'affiche (toujours visible sur téléphone),
 * 1 à 10, « à revoir » ou « pas vu » (retire les visionnages), avec « Annuler » dans le message.
 */
function QuickRate({ w }: { w: WorkSummary }) {
  const { update, unseen, restore } = useWorkActions();
  // tous ses visionnages déjà sur Letterboxd : une note changée ne partira pas toute seule
  const onLb = w.exported > 0 && w.exported === w.viewings;
  const undo = () => update.mutate({ id: w.id, rating: w.rating, pending: w.pending });
  const rate = (n: number) => {
    if (n !== w.rating && w.rating !== null && onLb
      && !confirm(`Ta note de « ${w.title} » est déjà sur Letterboxd. Il faudra la changer aussi à la main là-bas.\n\nContinuer ?`)) return;
    update.mutate({ id: w.id, rating: n }, { onSuccess: () => toast.success(`${w.title} : ${n}/10`, { action: { label: 'Annuler', onClick: undo } }) });
  };
  const notSeen = () => {
    if (w.exported > 0 && !confirm(`« ${w.title} » a ${w.exported > 1 ? 'des visionnages' : 'un visionnage'} déjà sur Letterboxd : ${w.exported > 1 ? 'ils y resteront' : 'il y restera'}, à retirer à la main là-bas.\n\nPasser en « Pas vu » ?`)) return;
    unseen.mutate(w.id, { onSuccess: (b) => toast(`${w.title} : pas vu`, { action: { label: 'Annuler', onClick: () => restore.mutate({ id: w.id, ...b }) } }) });
  };
  const busy = update.isPending || unseen.isPending;
  const later = () => update.mutate({ id: w.id, pending: 'a_revoir' }, { onSuccess: () => toast(`${w.title} : à revoir`, { action: { label: 'Annuler', onClick: undo } }) });
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 flex aspect-[2/3] items-end p-1">
      <div className={cx('pointer-events-auto w-full rounded-md bg-black/85 p-1 backdrop-blur-sm transition-opacity',
        'opacity-0 focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100', busy && 'opacity-60')}>
        <div className="grid grid-cols-5 gap-0.5">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <button key={n} type="button" disabled={busy} onClick={() => rate(n)} title={`${n}/10`}
              className={cx('num rounded py-1 text-xs font-semibold text-white hover:bg-hud hover:text-black', w.rating === n && 'ring-1 ring-hud')}>{n}</button>
          ))}
        </div>
        <div className="mt-0.5 grid grid-cols-2 gap-0.5">
          <button type="button" disabled={busy} onClick={later} title="Vu il y a trop longtemps pour le noter"
            className="flex items-center justify-center gap-1 rounded py-1 text-[11px] text-warn hover:bg-warn hover:text-black">
            <History size={11} /> À revoir
          </button>
          <button type="button" disabled={busy} onClick={notSeen} title="Pas vu : retire la date de visionnage"
            className="flex items-center justify-center gap-1 rounded py-1 text-[11px] text-muted hover:bg-white hover:text-black">
            <EyeOff size={11} /> Pas vu
          </button>
        </div>
      </div>
    </div>
  );
}
