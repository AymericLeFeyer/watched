// Le cadre de Vibe Design et les pages.
import { useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { Clapperboard, FileArchive, History, Plus } from 'lucide-react';
import { AppShell, SidebarSection, StatusRow, type NavItem } from 'vibe-design';
import { useHealth, useWorks } from '@/lib/queries';
import { Films } from '@/pages/Films';
import { Film } from '@/pages/Film';
import { Ajouter } from '@/pages/Ajouter';
import { ARevoir } from '@/pages/ARevoir';
import { Import } from '@/pages/Import';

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
    { to: '/import', label: 'Import Letterboxd', short: 'Import', icon: FileArchive, mobile: 'more', bottom: true },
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
        <Route path="/import" element={<Import />} />
        <Route path="*" element={<Films />} />
      </Routes>
    </AppShell>
  );
}
