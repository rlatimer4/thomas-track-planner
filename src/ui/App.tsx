import { Gallery } from './Gallery';
import { BuildAlong } from './BuildAlong';
import { lazy, Suspense, useState } from 'react';
import { Builder } from './Builder';
import { InventoryView } from './InventoryView';
import { CatalogView } from './CatalogView';
import { AutoView } from './AutoView';
import { SettingsView } from './SettingsView';
import { useStore } from './store';
import { Icon, Logo, type IconName } from './icons';

const Preview = lazy(() => import('./Preview'));
type Tab = 'gallery' | 'preview' | 'guide' | 'build' | 'auto' | 'inventory' | 'catalog' | 'settings';
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'build', label: 'Build', icon: 'build' },
  { id: 'guide', label: 'Build Along', icon: 'guide' },
  { id: 'preview', label: '3D', icon: 'cube' },
  { id: 'auto', label: 'Auto design', icon: 'wand' },
  { id: 'inventory', label: 'My track', icon: 'box' },
  { id: 'catalog', label: 'Catalog', icon: 'catalog' },
  { id: 'gallery', label: 'Gallery', icon: 'gallery' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

export function App() {
  const [tab, setTab] = useState<Tab>('build');
  const { currentLayout, units, space } = useStore();
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo />
          <span>Track Planner</span>
        </div>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              className={tab === t.id ? 'active' : ''}
              onClick={(e) => {
                setTab(t.id);
                // on a phone the tabs scroll sideways; bring the chosen one fully into view
                e.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' });
              }}
              aria-current={tab === t.id}
            >
              <Icon name={t.icon} />
              <span className="tab-label">{t.label}</span>
            </button>
          ))}
        </nav>
      </header>
      <main className="main">
        {tab === 'build' && <Builder key={currentLayout.id} onAutoDesign={() => setTab('auto')} />}
        {tab === 'guide' && <BuildAlong />}
        {tab === 'preview' && (
          <Suspense fallback={<p className="page">Loading preview…</p>}>
            <Preview />
          </Suspense>
        )}
        {/* kept mounted so a running design and its results survive switching tabs */}
        <div hidden={tab !== 'auto'}>
          <AutoView key={JSON.stringify([units, space])} onOpen={() => setTab('build')} />
        </div>
        {tab === 'inventory' && <InventoryView />}
        {tab === 'catalog' && <CatalogView />}
        {tab === 'gallery' && <Gallery onOpen={() => setTab('build')} />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}
