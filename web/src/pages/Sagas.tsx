// Les sagas : leurs films vus, à revoir et manquants, et la création d'une saga (collection TMDb, mot-clé TMDb pour le
// MCU, liste Letterboxd, ou vide).
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Layers, Plus, Search, X } from 'lucide-react';
import { Empty, Notice, PageHeader, Panel, Segmented, cx } from 'vibe-design';
import type { Named, SagaSource, SagaSummary } from '@shared/types';
import { useImportState, useSagaActions, useSagas, useTmdbNamed } from '@/lib/queries';
import { poster } from '@/components/film';

export function Sagas() {
  const { data: sagas } = useSagas();
  const [creating, setCreating] = useState(false);
  if (!sagas) return <Empty>Chargement…</Empty>;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker="Watched" title="Sagas" right={!creating && <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={14} /> Nouvelle saga</button>} />
      {creating && <NewSaga onClose={() => setCreating(false)} />}
      {!sagas.length && !creating ? <Empty>Aucune saga. Crée-en une depuis une collection TMDb (Harry Potter) ou un mot-clé (le MCU).</Empty> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{sagas.map((s) => <SagaCard key={s.id} s={s} />)}</div>
      )}
    </div>
  );
}

function SagaCard({ s }: { s: SagaSummary }) {
  const pct = s.films ? Math.round((s.seen / s.films) * 100) : 0;
  return (
    <Link to={`/sagas/${s.id}`} className="panel flex gap-3 p-3 transition-colors hover:border-hud/50">
      <div className="grid w-20 shrink-0 grid-cols-2 gap-0.5 overflow-hidden rounded">
        {Array.from({ length: 4 }, (_, i) => s.posters[i]
          ? <img key={i} src={poster(s.posters[i]!, 'w185')!} alt="" className="aspect-[2/3] w-full object-cover" loading="lazy" />
          : <div key={i} className="aspect-[2/3] bg-line-soft" />)}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="truncate font-semibold">{s.name}</div>
        <div className="text-xs text-muted">{s.films} films · {s.seen} vus{s.rewatch ? ` · ${s.rewatch} à revoir` : ''}{s.unseen ? ` · ${s.unseen} pas vus` : ''}</div>
        <div className="mt-auto h-1.5 overflow-hidden rounded bg-line-soft"><div className="h-full bg-hud" style={{ width: `${pct}%` }} /></div>
      </div>
    </Link>
  );
}

type Kind = 'tmdb_collection' | 'tmdb_keyword' | 'letterboxd' | 'perso';

function NewSaga({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<Kind>('tmdb_collection');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [pick, setPick] = useState<Named | { id: string; name: string } | null>(null);
  const [name, setName] = useState('');
  const [missingAs, setMissingAs] = useState<'pas_vu' | 'a_revoir'>('pas_vu');
  const { data: imp } = useImportState();
  const lists = imp?.lists ?? [];
  const found = useTmdbNamed(kind === 'tmdb_keyword' ? 'keywords' : 'collections', kind === 'tmdb_collection' || kind === 'tmdb_keyword' ? query : '');
  const { create } = useSagaActions();
  const nav = useNavigate();
  useEffect(() => { const t = setTimeout(() => setQuery(q), 300); return () => clearTimeout(t); }, [q]);
  useEffect(() => { setPick(null); setQ(''); setQuery(''); }, [kind]);
  const choose = (p: Named | { id: string; name: string }) => { setPick(p); setName(/marvel cinematic universe/i.test(p.name) ? 'MCU' : p.name.replace(/ - Saga$/, '')); };
  const submit = () => create.mutate(
    { source: kind as SagaSource, sourceId: kind === 'perso' ? null : pick?.id ?? null, name: name.trim() || undefined, missingAs },
    { onSuccess: (s) => nav(`/sagas/${s.id}`) },
  );
  return (
    <Panel title="Nouvelle saga" right={<button type="button" className="btn" onClick={onClose} aria-label="Fermer"><X size={14} /></button>}>
      <div className="flex flex-col gap-4">
        <Segmented<Kind> label="Source" size="md" value={kind} onChange={setKind} options={[
          { value: 'tmdb_collection', label: 'Collection TMDb' }, { value: 'tmdb_keyword', label: 'Mot-clé TMDb' },
          ...(lists.length ? [{ value: 'letterboxd' as Kind, label: 'Liste Letterboxd' }] : []), { value: 'perso', label: 'Vide' },
        ]} />
        {kind === 'tmdb_keyword' && <Notice>Pour le MCU (pas de collection unique sur TMDb) : cherche « marvel cinematic universe ». Tu retireras ensuite ce qui ne va pas.</Notice>}
        {(kind === 'tmdb_collection' || kind === 'tmdb_keyword') && (
          <>
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} autoFocus placeholder={kind === 'tmdb_keyword' ? 'Mot-clé (en anglais)…' : 'Harry Potter, Le Seigneur des anneaux…'} className="h-10 w-full pl-9 text-sm" />
            </div>
            <div className="flex flex-wrap gap-2">
              {found.data?.map((c) => (
                <button key={c.id} type="button" onClick={() => choose(c)} className={cx('btn', pick?.id === c.id && 'btn-primary')}>{c.name}</button>
              ))}
              {query.length > 1 && found.data && !found.data.length && <span className="text-sm text-muted">Rien trouvé.</span>}
            </div>
          </>
        )}
        {kind === 'letterboxd' && (
          <div className="flex flex-wrap gap-2">
            {lists.map((l) => <button key={l.name} type="button" onClick={() => choose({ id: l.name, name: l.name })} className={cx('btn', pick?.id === l.name && 'btn-primary')}>{l.name} · {l.films}</button>)}
          </div>
        )}
        {(pick || kind === 'perso') && (
          <>
            <label className="flex flex-col gap-1.5"><span className="label">Nom de la saga</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'tmdb_keyword' ? 'MCU' : 'Nom'} className="h-10 px-3 text-sm" />
            </label>
            {kind !== 'perso' && kind !== 'letterboxd' && (
              <div className="flex flex-col gap-1.5">
                <span className="label">Les films qui ne sont pas encore dans Watched entrent…</span>
                <Segmented<'pas_vu' | 'a_revoir'> label="Films manquants" value={missingAs} onChange={setMissingAs} options={[
                  { value: 'pas_vu', label: 'Pas vus' }, { value: 'a_revoir', label: 'À revoir (vus il y a longtemps)' },
                ]} />
                {missingAs === 'a_revoir' && <span className="text-xs text-muted">Ils ne partent pas vers Letterboxd tant que tu ne les as pas revus et notés. Ceux déjà dans Watched gardent leur état.</span>}
              </div>
            )}
            <div><button type="button" className="btn btn-primary" disabled={create.isPending || !name.trim()} onClick={submit}>
              <Layers size={14} /> {create.isPending ? 'Création… (TMDb)' : 'Créer la saga'}
            </button></div>
          </>
        )}
      </div>
    </Panel>
  );
}
