// Export vers Letterboxd : ce qui partira, ce qui attend une note, le bouton qui génère le CSV (marqué exporté tout de
// suite) et l'historique pour retélécharger un ancien export si l'import Letterboxd a échoué.
import { Link } from 'react-router';
import { Download, ExternalLink, FileDown, History } from 'lucide-react';
import { toast } from 'sonner';
import { Empty, Notice, PageHeader, Panel, Stat } from 'vibe-design';
import { useCreateExport, useExport } from '@/lib/queries';
import { frDate } from '@/components/film';

const download = (id: string) => { window.location.href = `/api/export/${id}/csv`; };
const stars = (r: number) => `${r.toLocaleString('fr-FR')} ★`;

export function Export() {
  const { data } = useExport();
  const create = useCreateExport();
  if (!data) return <Empty>Chargement…</Empty>;
  const films = new Set(data.rows.map((r) => r.workId)).size;
  const revoir = data.waiting.filter((w) => w.state === 'a_revoir');
  const noter = data.waiting.filter((w) => w.state === 'a_noter');
  return (
    <div className="flex flex-col gap-5">
      <PageHeader kicker="Réglages" title="Export Letterboxd" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="À envoyer" value={data.rows.length} color="var(--hud)" />
        <Stat label="Films" value={films} />
        <Stat label="À noter" value={noter.length} color="var(--warn)" />
        <Stat label="À revoir" value={revoir.length} />
      </div>

      <Panel>
        <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>Génère le CSV : ces visionnages sont aussitôt marqués « exportés » et ne repartiront plus.</li>
          <li>Sur Letterboxd, ouvre <a className="text-hud underline" href="https://letterboxd.com/import/" target="_blank" rel="noreferrer">letterboxd.com/import <ExternalLink size={11} className="inline" /></a> et dépose le fichier.</li>
          <li>Si l’import échoue, retélécharge le même fichier dans l’historique ci-dessous.</li>
        </ol>
        <button type="button" className="btn btn-primary" disabled={!data.rows.length || create.isPending}
          onClick={() => create.mutate(undefined, { onSuccess: (e) => { download(e.id); toast.success(`${e.rows} visionnage${e.rows > 1 ? 's' : ''} exporté${e.rows > 1 ? 's' : ''}`); } })}>
          <FileDown size={14} /> {data.rows.length ? `Générer le CSV (${data.rows.length})` : 'Rien de nouveau à exporter'}
        </button>
      </Panel>

      {!!data.rows.length && (
        <Panel title="Ce qui partira">
          <ul className="flex flex-col divide-y divide-line-soft text-sm">
            {data.rows.map((r) => (
              <li key={r.viewingId} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5">
                <Link to={`/film/${r.workId}`} className="min-w-0 flex-1 truncate hover:underline">{r.title} <span className="text-muted">({r.year ?? '?'})</span></Link>
                <span className="text-muted">{r.date ? frDate(r.date) : 'sans date'}{r.rewatch ? ' · revu' : ''}{r.review ? ' · critique' : ''}</span>
                <span className="num w-14 text-right text-hud">{stars(r.rating)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {!!data.waiting.length && (
        <Panel title="Ne partent pas encore">
          <p className="mb-2 text-sm text-muted">Un film part une fois noté. Les films « à revoir » restent ici tant qu’ils ne sont pas revus et notés.</p>
          <div className="flex flex-wrap gap-2">
            {[...noter, ...revoir].map((w) => (
              <Link key={w.workId} to={`/film/${w.workId}`} className="chip">{w.title} · {w.state === 'a_revoir' ? 'à revoir' : 'à noter'}</Link>
            ))}
          </div>
        </Panel>
      )}

      <Panel title={<span className="inline-flex items-center gap-1.5"><History size={13} /> Historique</span>}>
        {!data.history.length ? <Notice>Aucun export pour l’instant. Ton historique Letterboxd importé est déjà marqué comme présent là-bas.</Notice> : (
          <ul className="flex flex-col divide-y divide-line-soft text-sm">
            {data.history.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-1.5">
                <span className="flex-1">{new Date(e.createdAt).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' })}</span>
                <span className="text-muted">{e.rows} visionnage{e.rows > 1 ? 's' : ''}</span>
                <button type="button" className="btn" onClick={() => download(e.id)}><Download size={13} /> CSV</button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
