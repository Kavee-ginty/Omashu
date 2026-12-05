import { useMemo, useState } from 'react';
import {
  createDefaultLayout,
  createInitialStock,
  createInitialWeights,
  createSyntheticSKUs,
} from './data/defaultWarehouse';
import { toggleAisleStatus } from './modules/layout';
import { MapView } from './components/MapView';
import { StorageView } from './components/StorageView';
import { InventoryView } from './components/InventoryView';
import { BenchmarkView } from './components/BenchmarkView';

type TabId = 'map' | 'storage' | 'inventory' | 'benchmarks';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('map');
  const [layout, setLayout] = useState(() => createDefaultLayout());
  const skus = useMemo(() => createSyntheticSKUs(60, 42), []);
  const stock = useMemo(() => createInitialStock(skus, layout, 42), [skus, layout]);
  const weights = useMemo(() => createInitialWeights(skus), [skus]);

  const handleToggleAisle = (aisleId: string) => {
    setLayout((prev) => toggleAisleStatus(prev, aisleId));
  };

  const tabs: { id: TabId; label: string }[] = [
    { id: 'map', label: 'Map & Retrieval Control' },
    { id: 'storage', label: 'Storage Adapter' },
    { id: 'inventory', label: 'Inventory & Audit' },
    { id: 'benchmarks', label: 'Benchmarks' },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <img
              src="/logos/omashu-symbol-transparent.png"
              alt="Omashu"
              className="h-8 w-8 object-contain"
            />
            <div>
              <h1 className="text-base font-bold text-omashu-green">Omashu</h1>
              <p className="text-xs text-slate-500">Adaptive Storage & Intelligent Retrieval</p>
            </div>
          </div>
          <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 border border-amber-200">
            Simulated Data · Synthetic Warehouse Profile
          </span>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 px-4">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition ${
                activeTab === tab.id
                  ? 'border-omashu-green text-omashu-green'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl p-4">
        {activeTab === 'map' && <MapView layout={layout} onToggleAisle={handleToggleAisle} />}
        {activeTab === 'storage' && <StorageView skus={skus} bins={layout.bins} weights={weights} />}
        {activeTab === 'inventory' && <InventoryView skus={skus} stock={stock} />}
        {activeTab === 'benchmarks' && <BenchmarkView />}
      </main>
    </div>
  );
}
