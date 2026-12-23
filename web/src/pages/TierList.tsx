// Une tier list : à la main (glisser-déposer, ou toucher un film puis un rang sur téléphone) ou par duels (deux films,
// je choisis mon préféré ; le classement se construit, puis « Répartir dans les rangs »). Les films « à revoir » sont
// signalés et exclus des duels par défaut. Le classement ne touche pas aux notes.
import { useEffect, useState, type DragEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, History, LayoutList, RotateCcw, Shuffle, Swords, Trash2, Undo2, Wand2 } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Empty, Notice, PageHeader, Panel, Segmented, cx } from 'vibe-design';
import type { TierItem, TierListDetail, WorkSummary } from '@shared/types';
import { useDuel, useTierActions, useTierList } from '@/lib/queries';
import { Poster, Score } from '@/components/film';

type Mode = 'rangs' | 'duels';

export function TierList() {
  const { id = '' } = useParams();
  const { data: t, error } = useTierList(id);
  const [mode, setMode] = useState<Mode>(() => (sessionStorage.getItem(`tl-mode-${id}`) as Mode) || 'rangs');
  useEffect(() => { sessionStorage.setItem(`tl-mode-${id}`, mode); }, [id, mode]);
  const { remove } = useTierActions(id);
  const nav = useNavigate();
  if (error) return <Empty>{error.message}</Empty>;
  if (!t) return <Empty>Chargement…</Empty>;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker={<span className="inline-flex items-center gap-1"><Link to="/tierlists" className="inline-flex items-center gap-1 hover:underline"><ArrowLeft size={12} /> Tier lists</Link> · <Link to={`/sagas/${t.sagaId}`} className="hover:underline">saga {t.sagaName}</Link></span>} title={t.name} right={
        <div className="flex gap-2">
          <Segmented<Mode> label="Mode" size="md" value={mode} onChange={setMode} options={[
            { value: 'rangs', label: 'Rangs' }, { value: 'duels', label: 'Duels' },
          ]} />
          <button type="button" className="btn" title="Supprimer la tier list" aria-label="Supprimer la tier list"
            onClick={() => { if (confirm(`Supprimer la tier list « ${t.name} » (rangs et duels) ? Les notes ne bougent pas.`)) remove.mutate(undefined, { onSuccess: () => nav('/tierlists') }); }}>
            <Trash2 size={14} />
          </button>
        </div>
      } />
      {mode === 'rangs' ? <Rangs t={t} /> : <Duels t={t} onDone={() => setMode('rangs')} />}
    </div>
  );
}

/** Date de sortie (sinon l'année) pour ranger la réserve ; inconnue = à la fin. */
const released = (i: TierItem): string => i.work.releaseDate ?? (i.work.year ? `${i.work.year}-99` : '9999');

// ── à la main ──
function Rangs({ t }: { t: TierListDetail }) {
  const { place } = useTierActions(t.id);
  const [picked, setPicked] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const rows = [...t.tiers.map((x) => ({ key: x.id, tier: x.id as string | null, label: x.label, color: x.color })), { key: '__reserve', tier: null, label: '', color: '' }];
  // la réserve suit l'ordre des sorties (plus simple pour revoir les films dans l'ordre), les rangs gardent leur ordre
  const itemsOf = (tier: string | null) => t.items.filter((i) => i.tier === tier)
    .sort(tier === null ? (a, b) => released(a).localeCompare(released(b)) || a.work.title.localeCompare(b.work.title, 'fr') : (a, b) => a.position - b.position);
  const move = (workId: string, tier: string | null, index?: number) => { place.mutate({ workId, tier, index }); setPicked(null); };
  const drop = (e: DragEvent, tier: string | null, index?: number) => {
    e.preventDefault(); e.stopPropagation();
    const w = e.dataTransfer.getData('text/plain') || dragging;
    setOver(null); setDragging(null);
    if (w) move(w, tier, index);
  };
  const rewatch = t.items.filter((i) => i.work.state === 'a_revoir').length;
  return (
    <>
      <p className="-mt-2 text-sm text-muted">
        Glisse les films dans les rangs. Sur téléphone : touche un film, puis le rang.
        {rewatch > 0 && <> Les films marqués <History size={12} className="inline text-warn" /> sont « à revoir » : ton souvenir est flou.</>}
      </p>
      <div className="flex flex-col gap-1.5">
        {rows.map((r) => {
          const items = itemsOf(r.tier);
          const reserve = r.tier === null;
          return (
            <div key={r.key}
              onDragOver={(e) => { e.preventDefault(); setOver(r.key); }} onDragLeave={() => setOver((o) => (o === r.key ? null : o))} onDrop={(e) => drop(e, r.tier)}
              onClick={() => { if (picked) move(picked, r.tier); }}
              className={cx('flex min-h-[92px] overflow-hidden rounded-lg border bg-panel', over === r.key ? 'border-hud' : 'border-line', picked && 'cursor-pointer hover:border-hud/60', reserve && 'mt-3 border-dashed')}>
              {reserve
                ? <div className="label flex w-16 shrink-0 flex-col items-center justify-center text-center !text-[10px] sm:w-20" title="Dans l'ordre des sorties">À ranger<br />({items.length})<span className="mt-1 normal-case opacity-70">par sortie</span></div>
                : <div className="flex w-16 shrink-0 items-center justify-center text-2xl font-bold text-black sm:w-20" style={{ background: r.color }}>{r.label}</div>}
              <div className="flex flex-1 flex-wrap content-start gap-1.5 p-1.5">
                {items.map((i, idx) => (
                  <TierFilm key={i.work.id} i={i} picked={picked === i.work.id}
                    onPick={(e) => { e.stopPropagation(); setPicked(picked === i.work.id ? null : i.work.id); }}
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', i.work.id); setDragging(i.work.id); }}
                    onDrop={(e) => drop(e, r.tier, idx)} />
                ))}
                {reserve && !items.length && <span className="self-center px-2 text-sm text-muted">Tout est rangé.</span>}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function TierFilm({ i, picked, onPick, onDragStart, onDrop }: {
  i: TierItem; picked: boolean; onPick: (e: React.MouseEvent) => void; onDragStart: (e: DragEvent) => void; onDrop: (e: DragEvent) => void;
}) {
  const w = i.work;
  return (
    <button type="button" draggable onDragStart={onDragStart} onDragOver={(e) => e.preventDefault()} onDrop={onDrop} onClick={onPick}
      title={`${w.title} (${w.year ?? '?'})${w.rating !== null ? ` · ${w.rating}/10` : ''}${w.state === 'a_revoir' ? ' · à revoir' : ''}`}
      className={cx('relative w-[52px] shrink-0 cursor-grab rounded-md sm:w-[58px]', picked && 'ring-2 ring-hud ring-offset-1 ring-offset-bg')}>
      <Poster path={w.posterPath} title={w.title} size="w185" bare />
      {w.state === 'a_revoir' && <span className="absolute top-0.5 right-0.5 rounded-full bg-black/80 p-0.5 text-warn"><History size={11} /></span>}
    </button>
  );
}

// ── duels ──
function Duels({ t, onDone }: { t: TierListDetail; onDone: () => void }) {
  const { data, isFetching } = useDuel(t.id, true);
  const { duel, undo, patch, reset, apply } = useTierActions(t.id);
  const qc = useQueryClient();
  const pair = data?.pair ?? null;
  const pick = (winner: WorkSummary, loser: WorkSummary) => { if (!duel.isPending) duel.mutate({ winner: winner.id, loser: loser.id }); };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pair || (e.target as HTMLElement).tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') pick(pair.a, pair.b);
      if (e.key === 'ArrowRight') pick(pair.b, pair.a);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const rewatch = t.items.filter((i) => i.work.state === 'a_revoir').length;
  const pool = t.items.filter((i) => t.includeRewatch || i.work.state !== 'a_revoir');
  // ordre de grandeur pour un classement fiable : chaque film affronté ~ log2(n) + 2 fois
  const target = Math.ceil((pool.length * (Math.log2(Math.max(2, pool.length)) + 2)) / 2);
  const ranked = [...pool].filter((i) => i.duels > 0).sort((a, b) => b.score - a.score);

  return (
    <>
      {rewatch > 0 && (
        <Notice tone={t.includeRewatch ? 'warn' : 'info'} action={
          <button type="button" className="btn" disabled={patch.isPending} onClick={() => patch.mutate({ includeRewatch: !t.includeRewatch })}>
            {t.includeRewatch ? 'Les exclure' : `Les inclure (${rewatch})`}
          </button>
        }>
          {t.includeRewatch
            ? <>Les {rewatch} films « à revoir » sont dans les duels : tu les compares sur un souvenir flou.</>
            : <>{rewatch} film{rewatch > 1 ? 's' : ''} « à revoir » {rewatch > 1 ? 'sont exclus' : 'est exclu'} des duels : {rewatch > 1 ? 'ils y entreront' : 'il y entrera'} une fois revu{rewatch > 1 ? 's' : ''} et noté{rewatch > 1 ? 's' : ''}.</>}
        </Notice>
      )}

      {!pair ? (
        <Empty>{pool.length < 2 ? 'Il faut au moins deux films pour un duel.' : 'Chargement…'}</Empty>
      ) : (
        <Panel>
          <div className="mb-3 text-center text-sm text-muted">Lequel tu préfères ? <span className="hidden sm:inline">(← ou →)</span></div>
          <div className={cx('mx-auto grid max-w-xl grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6', (duel.isPending || isFetching) && 'pointer-events-none opacity-60')}>
            <DuelSide w={pair.a} onPick={() => pick(pair.a, pair.b)} />
            <Swords size={22} className="text-muted" />
            <DuelSide w={pair.b} onPick={() => pick(pair.b, pair.a)} />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-sm">
            <span className="text-muted">{t.duelsDone} duel{t.duelsDone > 1 ? 's' : ''}{t.duelsDone < target ? ` · ~${target} pour un classement fiable` : ' · classement fiable'}</span>
            <button type="button" className="btn" disabled={!t.duelsDone || undo.isPending} onClick={() => undo.mutate()}><Undo2 size={14} /> Annuler le dernier</button>
            <button type="button" className="btn" onClick={() => void qc.invalidateQueries({ queryKey: ['duel', t.id] })}><Shuffle size={14} /> Autre duel</button>
          </div>
        </Panel>
      )}

      <Panel title="Classement des duels" right={
        <div className="flex gap-2">
          <button type="button" className="btn" disabled={!t.duelsDone || reset.isPending} title="Effacer tous les duels"
            onClick={() => { if (confirm('Effacer tous les duels et repartir de zéro ? Les rangs déjà placés ne bougent pas.')) reset.mutate(); }}><RotateCcw size={14} /></button>
          <button type="button" className="btn btn-primary" disabled={!ranked.length || apply.isPending}
            onClick={() => { if (confirm(`Répartir les ${ranked.length} films classés dans les rangs, du meilleur au moins bon ? Tu pourras ajuster à la main.`)) apply.mutate(undefined, { onSuccess: onDone }); }}>
            <Wand2 size={14} /> Répartir dans les rangs
          </button>
        </div>
      }>
        {!ranked.length ? <p className="text-sm text-muted">Le classement apparaît au fil des duels.</p> : (
          <ol className="flex flex-col divide-y divide-line-soft text-sm">
            {ranked.map((i, n) => (
              <li key={i.work.id} className="flex items-center gap-3 py-1.5">
                <span className="num w-6 text-right text-muted">{n + 1}</span>
                <div className="w-8 shrink-0"><Poster path={i.work.posterPath} title={i.work.title} size="w185" bare /></div>
                <Link to={`/film/${i.work.id}`} className="min-w-0 flex-1 truncate hover:underline">{i.work.title} <span className="text-muted">({i.work.year ?? '?'})</span></Link>
                {i.work.state === 'a_revoir' && <History size={13} className="text-warn" />}
                <Score rating={i.work.rating} className="text-xs" />
                <span className="w-16 text-right text-xs text-muted">{i.duels} duel{i.duels > 1 ? 's' : ''}</span>
              </li>
            ))}
          </ol>
        )}
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted"><LayoutList size={12} /> Le classement ne change jamais tes notes.</p>
      </Panel>
    </>
  );
}

function DuelSide({ w, onPick }: { w: WorkSummary; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} className="group flex min-w-0 flex-col items-center gap-2 text-center">
      <Poster path={w.posterPath} title={w.title} size="w342" className="w-full max-w-[200px] transition-transform group-hover:scale-[1.03] group-hover:border-hud" />
      <div className="w-full truncate text-sm font-medium" title={w.title}>{w.title}</div>
      <div className="flex items-center gap-1.5 text-xs text-muted">{w.year ?? '—'}{w.state === 'a_revoir' && <span className="text-warn">· à revoir</span>}</div>
    </button>
  );
}
