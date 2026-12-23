// Le cadre de Vibe Design et les pages.
import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { CalendarHeart, Clapperboard, Layers, ListOrdered, Settings } from 'lucide-react';
import { AppShell, SidebarSection, StatusRow, type NavItem } from 'vibe-design';
import { useExport, useHealth, useWorks } from '@/lib/queries';
import { Films } from '@/pages/Films';
import { Film } from '@/pages/Film';
import { Ajouter } from '@/pages/Ajouter';
import { Bilan } from '@/pages/Bilan';
import { Reglages } from '@/pages/Reglages';
import { Sagas } from '@/pages/Sagas';
import { Saga } from '@/pages/Saga';
import { TierList } from '@/pages/TierList';
import { TierLists } from '@/pages/TierLists';

export function App() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  const { data: works } = useWorks();
  const { data: health } = useHealth();
  // visionnages qui partiront au prochain export Letterboxd (films notés, ni « à noter » ni « à revoir »)
  const { data: exp } = useExport();
  const count = (s: string) => (works ? String(works.filter((w) => w.state === s).length) : '…');
  const nav: NavItem[] = [
    { to: '/', label: 'Mes films', short: 'Films', icon: Clapperboard, end: true },
    { to: '/tierlists', label: 'Tier lists', icon: ListOrdered },
    { to: '/sagas', label: 'Sagas', icon: Layers },
    { to: '/bilan', label: 'Bilan', icon: CalendarHeart, mobile: 'more' },
    { to: '/reglages', label: 'Réglages', icon: Settings, mobile: 'more', bottom: true },
  ];
  const status = (
    <SidebarSection title="État">
      <StatusRow label="Films" value={works ? String(works.length) : '…'} tone="info" />
      <StatusRow label="À noter" value={count('a_noter')} tone={count('a_noter') === '0' ? 'good' : 'warn'} />
      <StatusRow label="À revoir" value={count('a_revoir')} tone="info" />
      <StatusRow label="Export en attente" value={exp ? String(exp.rows.length) : '…'} tone={!exp ? 'off' : exp.rows.length ? 'warn' : 'good'} />
      <StatusRow label="TMDb" value={!health ? '…' : health.tmdb ? 'relié' : 'sans jeton'} tone={!health ? 'off' : health.tmdb ? 'good' : 'warn'} />
    </SidebarSection>
  );
  return (
    <AppShell brand={{ name: 'Watched', tagline: 'mon journal de films', icon: '/icon.svg' }} nav={nav} sidebar={status}>
      <Routes>
        <Route path="/" element={<Films />} />
        <Route path="/film/:id" element={<Film />} />
        <Route path="/ajouter" element={<Ajouter />} />
        {/* « À revoir » est un filtre de Mes films */}
        <Route path="/a-revoir" element={<Navigate to="/?etat=a_revoir" replace />} />
        <Route path="/reglages/:tab?" element={<Reglages />} />
        <Route path="/import" element={<Navigate to="/reglages/import" replace />} />
        <Route path="/export" element={<Navigate to="/reglages/export" replace />} />
        <Route path="/bilan/:year?" element={<Bilan />} />
        <Route path="/sagas" element={<Sagas />} />
        <Route path="/sagas/:id" element={<Saga />} />
        <Route path="/tierlists" element={<TierLists />} />
        <Route path="/tierlists/:id" element={<TierList />} />
        <Route path="*" element={<Films />} />
      </Routes>
    </AppShell>
  );
}
