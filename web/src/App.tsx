// Le cadre de Vibe Design et les pages.
import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { CalendarHeart, Clapperboard, History, Layers, Plus, Settings } from 'lucide-react';
import { AppShell, SidebarSection, StatusRow, type NavItem } from 'vibe-design';
import { useHealth, useWorks } from '@/lib/queries';
import { Films } from '@/pages/Films';
import { Film } from '@/pages/Film';
import { Ajouter } from '@/pages/Ajouter';
import { Bilan } from '@/pages/Bilan';
import { ARevoir } from '@/pages/ARevoir';
import { Reglages } from '@/pages/Reglages';
import { Sagas } from '@/pages/Sagas';
import { Saga } from '@/pages/Saga';
import { TierList } from '@/pages/TierList';

export function App() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  const { data: works } = useWorks();
  const { data: health } = useHealth();
  const count = (s: string) => (works ? String(works.filter((w) => w.state === s).length) : '…');
  const nav: NavItem[] = [
    { to: '/', label: 'Mes films', short: 'Films', icon: Clapperboard, end: true },
    { to: '/ajouter', label: 'Ajouter', icon: Plus },
    { to: '/a-revoir', label: 'À revoir', icon: History },
    { to: '/sagas', label: 'Sagas et tier lists', short: 'Sagas', icon: Layers },
    { to: '/bilan', label: 'Bilan', icon: CalendarHeart, mobile: 'more' },
    { to: '/reglages', label: 'Réglages', icon: Settings, mobile: 'more', bottom: true },
  ];
  const status = (
    <SidebarSection title="État">
      <StatusRow label="Films" value={works ? String(works.length) : '…'} tone="info" />
      <StatusRow label="À noter" value={count('a_noter')} tone={count('a_noter') === '0' ? 'good' : 'warn'} />
      <StatusRow label="À revoir" value={count('a_revoir')} tone="info" />
      <StatusRow label="TMDb" value={!health ? '…' : health.tmdb ? 'relié' : 'sans jeton'} tone={!health ? 'off' : health.tmdb ? 'good' : 'warn'} />
    </SidebarSection>
  );
  return (
    <AppShell brand={{ name: 'Watched', tagline: 'mon journal de films', icon: '/icon.svg' }} nav={nav} sidebar={status}>
      <Routes>
        <Route path="/" element={<Films />} />
        <Route path="/film/:id" element={<Film />} />
        <Route path="/ajouter" element={<Ajouter />} />
        <Route path="/a-revoir" element={<ARevoir />} />
        <Route path="/reglages/:tab?" element={<Reglages />} />
        <Route path="/import" element={<Navigate to="/reglages/import" replace />} />
        <Route path="/export" element={<Navigate to="/reglages/export" replace />} />
        <Route path="/bilan/:year?" element={<Bilan />} />
        <Route path="/sagas" element={<Sagas />} />
        <Route path="/sagas/:id" element={<Saga />} />
        <Route path="/tierlists/:id" element={<TierList />} />
        <Route path="*" element={<Films />} />
      </Routes>
    </AppShell>
  );
}
