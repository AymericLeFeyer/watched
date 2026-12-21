// Briques communes : affiche, état, note sur 10, dates.
import { Clapperboard } from 'lucide-react';
import { cx } from 'vibe-design';
import type { State } from '@shared/types';
import { STATE_LABEL } from '@shared/types';

export const poster = (path: string | null, size: 'w185' | 'w342' | 'w500' = 'w342') => (path ? `https://image.tmdb.org/t/p/${size}${path}` : null);

/** `bare` : sans le titre dans la case vide (petites vignettes). */
export function Poster({ path, title, size, className, bare }: { path: string | null; title: string; size?: 'w185' | 'w342' | 'w500'; className?: string; bare?: boolean }) {
  const src = poster(path, size);
  return (
    <div className={cx('relative aspect-[2/3] overflow-hidden rounded-md border border-line bg-panel', className)}>
      {src ? <img src={src} alt={title} loading="lazy" className="h-full w-full object-cover" />
        : <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-2 text-center text-xs text-muted"><Clapperboard size={bare ? 16 : 22} />{!bare && <span className="line-clamp-3">{title}</span>}</div>}
    </div>
  );
}

export const STATE_COLOR: Record<State, string> = { a_noter: 'var(--hud)', a_revoir: 'var(--warn)', note: 'var(--good)', pas_vu: 'var(--faint)' };

export function StateBadge({ state, className }: { state: State; className?: string }) {
  const c = STATE_COLOR[state];
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap', className)}
      style={{ color: c, borderColor: `color-mix(in srgb, ${c} 45%, transparent)`, background: `color-mix(in srgb, ${c} 10%, var(--panel))` }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: c }} />{STATE_LABEL[state]}
    </span>
  );
}

/** Note sur 10 : dix cases ; recliquer la note en place la confirme (lève « à noter »). */
export function RatingPicker({ value, onChange, disabled }: { value: number | null; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div className="grid grid-cols-10 gap-1" role="radiogroup" aria-label="Note sur 10">
      {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
        const on = value !== null && n <= value;
        return (
          <button key={n} type="button" role="radio" aria-checked={value === n} disabled={disabled} onClick={() => onChange(n)}
            className={cx('num h-10 rounded-md border text-sm transition-colors',
              on ? 'border-hud/60 bg-hud/15 text-hud' : 'border-line bg-panel text-muted hover:border-hud/40 hover:text-text',
              value === n && 'ring-1 ring-hud')}>
            {n}
          </button>
        );
      })}
    </div>
  );
}

export const Score = ({ rating, className }: { rating: number | null; className?: string }) =>
  rating === null ? null : <span className={cx('num font-semibold text-hud', className)}>{rating}<span className="text-muted">/10</span></span>;

export const todayIso = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const frDate = (iso: string | null): string =>
  iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'date oubliée';

/** Pour chercher sans accents ni casse. */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
