// Import initial de Letterboxd : déposer le ZIP d'export, attendre la recherche TMDb, corriger les films ambigus ou
// non reconnus, puis valider. Les visionnages importés sont marqués « déjà sur Letterboxd ».
import { useRef, useState } from 'react';
import { Check, FileArchive, Search, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { Empty, Notice, PageHeader, Panel, Segmented, Stat } from 'vibe-design';
import type { ImportRow, ImportState, TmdbResult } from '@shared/types';
import { useHealth, useImportActions, useImportRows, useImportState, useSearch } from '@/lib/queries';
import { Poster } from '@/components/film';

export function Import() {
  const { data } = useImportState();
  const { data: health } = useHealth();
  const cur = data?.current;
  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker="Réglages" title="Import Letterboxd" />
      {health && !health.tmdb && <Notice tone="warn">TMDb n’est pas relié (variable <code>TMDB_TOKEN</code>) : impossible de retrouver les films.</Notice>}
      {!cur ? <Upload_ /> : <Review imp={cur} />}
      {!!data?.lists.length && (
        <Panel title="Listes Letterboxd importées">
          <p className="mb-2 text-sm text-muted">Elles pourront devenir des sagas.</p>
          <ul className="flex flex-wrap gap-2">{data.lists.map((l) => <li key={l.name} className="chip">{l.name} · {l.films}</li>)}</ul>
        </Panel>
      )}
    </div>
  );
}

function Upload_() {
  const input = useRef<HTMLInputElement>(null);
  const { upload } = useImportActions();
  const send = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 10e6) return void toast.error('Fichier trop gros (10 Mo au plus)');
    const reader = new FileReader();
    reader.onload = () => upload.mutate(String(reader.result));
    reader.readAsDataURL(f);
  };
  return (
    <Panel>
      <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-line p-8 text-center"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); send(e.dataTransfer.files[0]); }}>
        <FileArchive size={28} className="text-hud" />
        <p className="text-sm">Dépose le ZIP d’export Letterboxd (Settings → Data → Export your data).</p>
        <p className="text-xs text-muted">Journal, notes (converties sur 10), critiques et listes. Rien n’est enregistré avant ta validation.</p>
        <input ref={input} type="file" accept=".zip,application/zip" hidden onChange={(e) => send(e.target.files?.[0])} />
        <button type="button" className="btn btn-primary" disabled={upload.isPending} onClick={() => input.current?.click()}>
          <Upload size={14} /> {upload.isPending ? 'Envoi…' : 'Choisir le fichier'}
        </button>
      </div>
    </Panel>
  );
}

type Tab = 'ambiguous' | 'unmatched' | 'matched' | 'ignored';

function Review({ imp }: { imp: ImportState }) {
  const { apply, cancel } = useImportActions();
  const [tab, setTab] = useState<Tab>(imp.counts.ambiguous ? 'ambiguous' : imp.counts.unmatched ? 'unmatched' : 'matched');
  const done = imp.total - imp.counts.pending;
  const todo = imp.counts.ambiguous + imp.counts.unmatched;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Films" value={imp.total} />
        <Stat label="Reconnus" value={imp.counts.matched} color="var(--good)" />
        <Stat label="À corriger" value={todo} color="var(--warn)" />
        <Stat label="Ignorés" value={imp.counts.ignored} />
      </div>
      {imp.phase === 'matching' && <Notice>Recherche sur TMDb… {done} / {imp.total}</Notice>}
      {imp.error && <Notice tone="warn">{imp.error}</Notice>}
      {imp.phase === 'ready' && (
        <Panel>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted">
              {todo ? (todo > 1 ? `${todo} films à corriger : ils seront laissés de côté si tu valides maintenant.` : '1 film à corriger : il sera laissé de côté si tu valides maintenant.') : 'Tout est reconnu.'}
            </span>
            <button type="button" className="btn ml-auto" onClick={() => { if (confirm('Abandonner cet import ?')) cancel.mutate(imp.id); }}><X size={14} /> Abandonner</button>
            <button type="button" className="btn btn-primary" disabled={apply.isPending}
              onClick={() => apply.mutate(imp.id, { onSuccess: (r) => toast.success(`${r.films} films et ${r.viewings} visionnages importés`) })}>
              <Check size={14} /> Valider l’import ({imp.counts.matched} films)
            </button>
          </div>
        </Panel>
      )}
      <Segmented<Tab> label="Lignes" value={tab} onChange={setTab} options={[
        { value: 'ambiguous', label: `Ambigus (${imp.counts.ambiguous})` }, { value: 'unmatched', label: `Non reconnus (${imp.counts.unmatched})` },
        { value: 'matched', label: `Reconnus (${imp.counts.matched})` }, { value: 'ignored', label: `Ignorés (${imp.counts.ignored})` },
      ]} />
      <Rows importId={imp.id} status={tab} />
    </>
  );
}

function Rows({ importId, status }: { importId: string; status: Tab }) {
  const { data } = useImportRows(importId, status);
  if (!data) return <Empty>Chargement…</Empty>;
  if (!data.rows.length) return <Empty>Aucun film ici.</Empty>;
  return <div className="flex flex-col gap-3">{data.rows.slice(0, 300).map((r) => <RowCard key={r.id} r={r} />)}</div>;
}

function RowCard({ r }: { r: ImportRow }) {
  const { resolve } = useImportActions();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const search = useSearch(query);
  const chosen = r.candidates.find((c) => c.tmdbId === r.tmdbId);
  const options: TmdbResult[] = query ? search.data ?? [] : r.candidates;
  const pick = (tmdbId: number | null) => resolve.mutate({ id: r.id, tmdbId });
  return (
    <Panel title={<>{r.name} <span className="text-muted">({r.year ?? '?'})</span></>} right={
      <span className="text-xs text-muted">{r.viewings.length ? `vu ${r.viewings.length} fois` : 'pas vu'}{r.rating !== null ? ` · ${r.rating}/10` : ''}</span>
    }>
      {r.status === 'matched' && chosen ? <p className="mb-2 text-sm">→ {chosen.title} ({chosen.year ?? '?'})</p> : null}
      {r.status !== 'ignored' && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {options.map((c) => (
            <button key={c.tmdbId} type="button" onClick={() => pick(c.tmdbId)} disabled={resolve.isPending}
              className={`w-24 shrink-0 text-left ${c.tmdbId === r.tmdbId ? 'opacity-100' : 'opacity-75 hover:opacity-100'}`}>
              <Poster path={c.posterPath} title={c.title} size="w185" className={c.tmdbId === r.tmdbId ? 'ring-2 ring-good' : ''} />
              <div className="mt-1 truncate text-xs" title={c.title}>{c.title}</div>
              <div className="text-xs text-muted">{c.year ?? '—'}</div>
            </button>
          ))}
          {!options.length && <p className="text-sm text-muted">Aucun candidat : cherche-le à la main.</p>}
        </div>
      )}
      <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q); }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un autre titre…" className="h-9 min-w-0 flex-1 px-3 text-sm" />
        <button type="submit" className="btn"><Search size={14} /></button>
        {r.status === 'ignored'
          ? <button type="button" className="btn" onClick={() => setQuery(r.name)}>Le reprendre</button>
          : <button type="button" className="btn" onClick={() => pick(null)}>Ignorer ce film</button>}
      </form>
    </Panel>
  );
}
