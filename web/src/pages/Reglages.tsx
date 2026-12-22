// Réglages : ce qui sert rarement, l'import et l'export Letterboxd, dans un seul menu.
import { NavLink, Navigate, useParams } from 'react-router';
import { FileArchive, FileDown } from 'lucide-react';
import { cx } from 'vibe-design';
import { Export } from '@/pages/Export';
import { Import } from '@/pages/Import';

const TABS = [
  { id: 'export', label: 'Export Letterboxd', icon: FileDown, page: Export },
  { id: 'import', label: 'Import Letterboxd', icon: FileArchive, page: Import },
];

export function Reglages() {
  const { tab } = useParams();
  const current = TABS.find((t) => t.id === tab);
  if (!current) return <Navigate to="/reglages/export" replace />;
  const Page = current.page;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-1 border-b border-line">
        {TABS.map((t) => (
          <NavLink key={t.id} to={`/reglages/${t.id}`} className={({ isActive }) => cx('-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm',
            isActive ? 'border-hud text-hud' : 'border-transparent text-muted hover:text-text')}>
            <t.icon size={14} /> {t.label}
          </NavLink>
        ))}
      </div>
      <Page />
    </div>
  );
}
