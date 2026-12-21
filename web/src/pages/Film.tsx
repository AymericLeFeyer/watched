// La fiche d'un film : état, note sur 10, critique, visionnages (chacun avec sa date), « à revoir ».
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, CalendarPlus, ExternalLink, History, Repeat, Trash2 } from 'lucide-react';
import { Empty, Notice, PageHeader, Panel, cx } from 'vibe-design';
import type { Viewing, WorkDetail } from '@shared/types';
import { useWork, useWorkActions } from '@/lib/queries';
import { Poster, RatingPicker, StateBadge, frDate, todayIso } from '@/components/film';

const SOURCE: Record<Viewing['source'], string> = { manuel: 'à la main', plex: 'Plex', letterboxd: 'Letterboxd' };

export function Film() {
  const { id = '' } = useParams();
  const { data: w, error } = useWork(id);
  if (error) return <Empty>{error.message}</Empty>;
  if (!w) return <Empty>Chargement…</Empty>;
  return <FilmPage w={w} />;
}

function FilmPage({ w }: { w: WorkDetail }) {
  const { update, remove, rewatch } = useWorkActions();
  const nav = useNavigate();
  const meta = [w.year, w.runtime ? `${Math.floor(w.runtime / 60)} h ${String(w.runtime % 60).padStart(2, '0')}` : null].filter(Boolean).join(' · ');
  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker={<Link to="/" className="inline-flex items-center gap-1 hover:underline"><ArrowLeft size={12} /> Mes films</Link>}
        title={w.title} right={<StateBadge state={w.state} />} />

      <div className="grid gap-5 md:grid-cols-[220px_1fr]">
        <div className="flex flex-col gap-3">
          <Poster path={w.posterPath} title={w.title} size="w500" className="mx-auto w-40 md:w-full" />
          <div className="text-sm text-muted">
            {meta}
            {w.originalTitle && w.originalTitle !== w.title && <div className="italic">{w.originalTitle}</div>}
            {w.collectionName && <div className="mt-1 text-text/80">Saga TMDb : {w.collectionName}</div>}
          </div>
          <div className="flex flex-wrap gap-2">
            {w.tmdbId && <a className="btn" href={`https://www.themoviedb.org/movie/${w.tmdbId}`} target="_blank" rel="noreferrer"><ExternalLink size={13} /> TMDb</a>}
            {w.letterboxdUri && <a className="btn" href={w.letterboxdUri} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Letterboxd</a>}
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {w.state === 'a_revoir' && (
            <Notice tone="warn" action={<button type="button" className="btn" onClick={() => rewatch.mutate({ ids: [w.id], on: false })}>Je m’en souviens</button>}>
              Tu l’as trop oublié pour le noter honnêtement : revois-le avant. Tu peux quand même le noter.
            </Notice>
          )}
          <Panel title="Ma note" right={w.rating !== null && <span className="num text-lg text-hud">{w.rating}<span className="text-muted">/10</span></span>}>
            <RatingPicker value={w.rating} onChange={(n) => update.mutate({ id: w.id, rating: n })} disabled={update.isPending} />
            {w.state === 'a_noter' && w.rating !== null && (
              <div className="mt-3 flex items-center gap-2 text-sm text-muted">
                Revu : ta note tient toujours ?
                <button type="button" className="btn btn-primary" onClick={() => update.mutate({ id: w.id, rating: w.rating })}>Garder {w.rating}/10</button>
              </div>
            )}
          </Panel>
          <Review w={w} />
          <Viewings w={w} />
          <div className="flex flex-wrap gap-2">
            {w.state !== 'a_revoir' && w.state !== 'pas_vu' && (
              <button type="button" className="btn" onClick={() => rewatch.mutate({ ids: [w.id], on: true })}><History size={14} /> Passer en « À revoir »</button>
            )}
            <button type="button" className="btn ml-auto text-bad" onClick={() => {
              if (confirm(`Supprimer « ${w.title} » de Watched, avec sa note, sa critique et ses visionnages ?`)) remove.mutate(w.id, { onSuccess: () => nav('/') });
            }}><Trash2 size={14} /> Supprimer le film</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Review({ w }: { w: WorkDetail }) {
  const [text, setText] = useState(w.review);
  useEffect(() => setText(w.review), [w.review]);
  const { update } = useWorkActions();
  const dirty = text !== w.review;
  return (
    <Panel title="Ma critique" right={dirty && <button type="button" className="btn btn-primary" disabled={update.isPending} onClick={() => update.mutate({ id: w.id, review: text })}>Enregistrer</button>}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder="Ce que j’en ai pensé…"
        onBlur={() => { if (dirty) update.mutate({ id: w.id, review: text }); }} className="w-full resize-y p-3 text-sm" />
    </Panel>
  );
}

function Viewings({ w }: { w: WorkDetail }) {
  const { addViewing, updateViewing, removeViewing } = useWorkActions();
  const [date, setDate] = useState(todayIso());
  return (
    <Panel title={`Visionnages (${w.viewingList.length})`}>
      {!w.viewingList.length ? <p className="text-sm text-muted">Pas encore vu.</p> : (
        <ul className="flex flex-col divide-y divide-line-soft">
          {w.viewingList.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <input type="date" value={v.date ?? ''} max={todayIso()} aria-label="Date du visionnage" className="h-8 px-2"
                onChange={(e) => updateViewing.mutate({ id: v.id, date: e.target.value || null })} />
              {!v.date && <span className="text-muted">date oubliée</span>}
              <button type="button" title="Déjà vu avant (revisionnage)" onClick={() => updateViewing.mutate({ id: v.id, rewatch: !v.rewatch })}
                className={cx('btn !px-2 !py-1 text-xs', v.rewatch && 'btn-primary')}><Repeat size={12} /> Revu</button>
              <span className="text-xs text-muted">{SOURCE[v.source]}{v.exportedAt ? ' · sur Letterboxd' : ''}</span>
              <button type="button" className="ml-auto rounded p-1 text-muted hover:text-bad" aria-label={`Supprimer le visionnage du ${frDate(v.date)}`}
                onClick={() => { if (confirm(`Supprimer le visionnage du ${frDate(v.date)} ?`)) removeViewing.mutate(v.id); }}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-soft pt-3">
        <input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} aria-label="Date du nouveau visionnage" className="h-9 px-2" />
        <button type="button" className="btn btn-primary" disabled={addViewing.isPending} onClick={() => addViewing.mutate({ id: w.id, date: date || null })}>
          <CalendarPlus size={14} /> Ajouter un visionnage
        </button>
      </div>
    </Panel>
  );
}
