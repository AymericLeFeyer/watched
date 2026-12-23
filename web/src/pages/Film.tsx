// La fiche d'un film : état, note sur 10, critique, visionnages (chacun avec sa date), « à revoir ».
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArrowLeft, CalendarPlus, ExternalLink, History, Layers, Repeat, Replace, Search, Trash2, X } from 'lucide-react';
import { Empty, Notice, PageHeader, Panel, cx } from 'vibe-design';
import type { Viewing, WorkDetail } from '@shared/types';
import { useRelink, useSearch, useWork, useWorkActions } from '@/lib/queries';
import { Poster, RatingPicker, StateBadge, frDate, todayIso } from '@/components/film';

const SOURCE: Record<Viewing['source'], string> = { manuel: 'à la main', plex: 'Plex', letterboxd: 'Letterboxd' };

/**
 * Letterboxd n'est qu'une copie : une correction déjà partie n'y repart pas toute seule. La note et la critique ne
 * suivent que s'il reste un visionnage pas encore exporté (elles partiront avec lui) ; sinon, on prévient.
 */
const alreadyOnLetterboxd = (w: WorkDetail) => w.viewingList.some((v) => v.exportedAt) && !w.viewingList.some((v) => !v.exportedAt);
const warnLetterboxd = (what: string) =>
  confirm(`${what} est déjà sur Letterboxd. Cette correction ne partira pas toute seule : il faudra la faire aussi à la main sur Letterboxd.\n\nContinuer ?`);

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
      <PageHeader kicker={<Link to={sessionStorage.getItem('films-url') || '/'} state={{ back: true }} className="inline-flex items-center gap-1 hover:underline"><ArrowLeft size={12} /> Mes films</Link>}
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
            <RatingPicker value={w.rating} disabled={update.isPending} onChange={(n) => {
              if (n !== w.rating && w.rating !== null && alreadyOnLetterboxd(w) && !warnLetterboxd('Ta note')) return;
              update.mutate({ id: w.id, rating: n });
            }} />
            {w.state === 'a_noter' && w.rating !== null && (
              <div className="mt-3 flex items-center gap-2 text-sm text-muted">
                Revu : ta note tient toujours ?
                <button type="button" className="btn btn-primary" onClick={() => update.mutate({ id: w.id, rating: w.rating })}>Garder {w.rating}/10</button>
              </div>
            )}
          </Panel>
          <Review w={w} />
          <Viewings w={w} />
          {(!!w.sagas?.length || !!w.tiers?.length) && (
            <Panel title="Sagas et tier lists">
              <div className="flex flex-wrap gap-2">
                {w.sagas?.map((s) => <Link key={s.id} to={`/sagas/${s.id}`} className="btn"><Layers size={13} /> {s.name}</Link>)}
                {w.tiers?.map((t) => (
                  <Link key={t.listId} to={`/tierlists/${t.listId}`} className="btn">
                    {t.tier ? <span className="rounded px-1.5 text-xs font-bold text-black" style={{ background: t.tier.color }}>{t.tier.label}</span> : <span className="text-xs text-muted">sans rang</span>} {t.name}
                  </Link>
                ))}
              </div>
            </Panel>
          )}
          <Relink w={w} />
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
  const save = () => {
    if (!dirty) return;
    if (w.review && alreadyOnLetterboxd(w) && !warnLetterboxd('Ta critique')) return setText(w.review);
    update.mutate({ id: w.id, review: text });
  };
  return (
    <Panel title="Ma critique" right={dirty && <button type="button" className="btn btn-primary" disabled={update.isPending} onClick={save}>Enregistrer</button>}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder="Ce que j’en ai pensé…"
        onBlur={save} className="w-full resize-y p-3 text-sm" />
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
                onChange={(e) => { if (!v.exportedAt || warnLetterboxd('Ce visionnage')) updateViewing.mutate({ id: v.id, date: e.target.value || null }); }} />
              {!v.date && <span className="text-muted">date oubliée</span>}
              <button type="button" title="Déjà vu avant (revisionnage)" onClick={() => { if (!v.exportedAt || warnLetterboxd('Ce visionnage')) updateViewing.mutate({ id: v.id, rewatch: !v.rewatch }); }}
                className={cx('btn !px-2 !py-1 text-xs', v.rewatch && 'btn-primary')}><Repeat size={12} /> Revu</button>
              <span className="text-xs text-muted">{SOURCE[v.source]}{v.exportedAt ? ' · sur Letterboxd' : ''}</span>
              <button type="button" className="ml-auto rounded p-1 text-muted hover:text-bad" aria-label={`Supprimer le visionnage du ${frDate(v.date)}`}
                onClick={() => {
                  if (v.exportedAt ? warnLetterboxd(`Le visionnage du ${frDate(v.date)}`) : confirm(`Supprimer le visionnage du ${frDate(v.date)} ?`)) removeViewing.mutate(v.id);
                }}><Trash2 size={14} /></button>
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

/** « Ce n'est pas le bon film » : chercher le bon sur TMDb ; note, critique et visionnages sont gardés. */
function Relink({ w }: { w: WorkDetail }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const search = useSearch(query);
  const relink = useRelink();
  const nav = useNavigate();
  if (!open) return <div><button type="button" className="btn" onClick={() => { setOpen(true); setQ(w.originalTitle || w.title); setQuery(w.originalTitle || w.title); }}><Replace size={14} /> Ce n’est pas le bon film</button></div>;
  return (
    <Panel title="Choisir le bon film" right={<button type="button" className="btn" onClick={() => setOpen(false)} aria-label="Fermer"><X size={14} /></button>}>
      <p className="mb-3 text-sm text-muted">Ta note, ta critique et tes visionnages restent sur la fiche. Si le bon film est déjà dans Watched, les deux fiches fusionnent.</p>
      <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Titre, en français ou en VO…" className="h-9 min-w-0 flex-1 px-3 text-sm" />
        <button type="submit" className="btn"><Search size={14} /></button>
      </form>
      {search.isLoading ? <p className="text-sm text-muted">Recherche…</p> : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {(search.data ?? []).filter((r) => r.tmdbId !== w.tmdbId).map((r) => (
            <button key={r.tmdbId} type="button" disabled={relink.isPending} title={r.overview}
              onClick={() => relink.mutate({ id: w.id, tmdbId: r.tmdbId }, { onSuccess: (d) => { setOpen(false); if (d.id !== w.id) nav(`/film/${d.id}`, { replace: true }); } })}
              className="w-24 shrink-0 text-left opacity-85 hover:opacity-100">
              <Poster path={r.posterPath} title={r.title} size="w185" />
              <div className="mt-1 truncate text-xs" title={r.title}>{r.title}</div>
              <div className="text-xs text-muted">{r.year ?? '—'}{r.workId ? ' · déjà là' : ''}</div>
            </button>
          ))}
          {!search.data?.length && query && <p className="text-sm text-muted">Aucun film trouvé.</p>}
        </div>
      )}
    </Panel>
  );
}
