// Bilan de l'année, façon Wrapped : films vus, heures, genres, mois le plus chargé, top 10 sur la note.
// Année civile ; les revisionnages comptent ; un visionnage sans date n'entre dans aucune année.
import { Link, useNavigate, useParams } from 'react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Empty, Notice, PageHeader, Panel, Stat, cx } from 'vibe-design';
import { useBilan } from '@/lib/queries';
import { Poster, Score } from '@/components/film';

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const plural = (n: number, word: string) => `${n.toLocaleString('fr-FR')} ${word}${n > 1 ? 's' : ''}`;

export function Bilan() {
  const params = useParams();
  const navigate = useNavigate();
  const current = new Date().getFullYear();
  const year = Number(params.year) || current;
  const { data, error } = useBilan(year);
  const years = data?.years ?? [current];
  const older = years.filter((y) => y < year)[0];
  const newer = years.filter((y) => y > year).at(-1);
  const go = (y: number | undefined) => { if (y) void navigate(y === current ? '/bilan' : `/bilan/${y}`); };

  const picker = (
    <div className="inline-flex items-center gap-1">
      <button type="button" className="btn" aria-label="Année précédente" disabled={!older} onClick={() => go(older)}><ChevronLeft size={14} /></button>
      <span className="num min-w-14 text-center text-lg font-semibold text-hud">{year}</span>
      <button type="button" className="btn" aria-label="Année suivante" disabled={!newer} onClick={() => go(newer)}><ChevronRight size={14} /></button>
    </div>
  );
  const header = <PageHeader kicker="Bilan de l’année" title={`Mon année ${year} en films`} right={picker} />;
  if (error) return <div className="flex flex-col gap-5">{header}<Notice tone="warn">{error.message}</Notice></div>;
  if (!data) return <div className="flex flex-col gap-5">{header}<Empty>Chargement…</Empty></div>;
  if (!data.viewings) {
    return (
      <div className="flex flex-col gap-5">
        {header}
        <Empty>Aucun film daté en {year}. Les visionnages sans date (« vu un jour ») n’entrent dans aucune année.</Empty>
      </div>
    );
  }

  const hours = Math.floor(data.minutes / 60);
  const maxMonth = Math.max(...data.months, 1);
  const maxGenre = data.genres[0]?.viewings ?? 1;
  return (
    <div className="flex flex-col gap-5">
      {header}
      {!!data.completing && <Notice>TMDb complète encore {plural(data.completing, 'fiche')} (genres, durées) : le bilan se met à jour tout seul.</Notice>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Films vus" value={data.films} color="var(--hud)" sub={data.rewatches ? `${plural(data.viewings, 'visionnage')} dont ${plural(data.rewatches, 'revisionnage')}` : plural(data.viewings, 'visionnage')} />
        <Stat label="Heures d’écran" value={hours} unit="h" sub={`${data.minutes % 60} min de plus${data.noRuntime ? ` · ${plural(data.noRuntime, 'visionnage')} sans durée` : ''}`} />
        <Stat label="Mois record" value={data.busiestMonth ? MONTHS_LONG[data.busiestMonth - 1] : '—'}
          sub={data.busiestMonth ? plural(data.months[data.busiestMonth - 1]!, 'visionnage') : undefined} />
        <Stat label="Note moyenne" value={data.average === null ? '—' : data.average.toLocaleString('fr-FR')} unit={data.average === null ? undefined : '/10'} />
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Mois par mois">
          <div className="flex h-40 items-end gap-1.5" role="img" aria-label={`Visionnages par mois en ${year}`}>
            {data.months.map((n, i) => (
              <div key={i} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={`${MONTHS_LONG[i]} : ${plural(n, 'visionnage')}`}>
                <span className="num text-[11px] text-muted">{n || ''}</span>
                <div className={cx('w-full rounded-t', i + 1 === data.busiestMonth ? 'bg-hud' : 'bg-hud/35')} style={{ height: `calc((100% - 2.75rem) * ${n / maxMonth})`, minHeight: n ? 3 : 0 }} />
                <span className="text-[10px] text-muted">{MONTHS[i]}</span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Genres les plus vus">
          {!data.genres.length ? <Empty>Pas encore de genres pour ces films.</Empty> : (
            <ul className="flex flex-col gap-2 text-sm">
              {data.genres.map((g) => (
                <li key={g.name} className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-2">
                  <span className="truncate">{g.name}</span>
                  <span className="h-2 rounded-full bg-line-soft"><span className="block h-2 rounded-full bg-hud" style={{ width: `${(g.viewings / maxGenre) * 100}%` }} /></span>
                  <span className="num text-right text-muted">{g.viewings}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title={`Top ${Math.min(10, data.top.length) || 10} de l’année`}>
        {!data.top.length ? <Empty>Aucun film vu cette année n’est encore noté.</Empty> : (
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
            {data.top.map((f, i) => (
              <li key={f.workId}>
                <Link to={`/film/${f.workId}`} className="group flex flex-col gap-1.5">
                  <div className="relative">
                    <Poster path={f.posterPath} title={f.title} size="w185" className="transition group-hover:border-hud/60" />
                    <span className="num absolute top-1.5 left-1.5 rounded bg-black/70 px-1.5 py-0.5 text-xs font-semibold text-white">#{i + 1}</span>
                  </div>
                  <span className="truncate text-sm group-hover:underline">{f.title} <span className="text-muted">({f.year ?? '?'})</span></span>
                  <span className="flex items-center justify-between text-xs text-muted">
                    <Score rating={f.rating} />
                    {f.viewings > 1 && <span>vu {f.viewings} fois</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    </div>
  );
}
