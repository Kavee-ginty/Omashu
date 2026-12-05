import { useMemo, useState } from 'react';
import {
  createDefaultLayout,
  createInitialStock,
  createInitialWeights,
  createSyntheticSKUs,
} from './data/defaultWarehouse';
import { applyStockDelta } from './modules/inventory';
import { toggleAisleStatus } from './modules/layout';
import type { AttentionItem, RoleId, WarehouseLayout } from './types';
import { AppHeader } from './components/ui/Primitives';
import { RolePicker } from './components/RolePicker';
import { FloorWorkerView, type WorkerFeedTask } from './components/FloorWorkerView';
import { MapView } from './components/MapView';
import { InventoryView } from './components/InventoryView';
import { EvaluatorSimView } from './components/EvaluatorSimView';
import { BenchmarkView } from './components/BenchmarkView';
import { NatureLensModal } from './components/NatureLensModal';

const INITIAL_WORKER_TASKS: WorkerFeedTask[] = [
  {
    id: 'TSK-1042',
    kind: 'Pick',
    skuName: 'Fabric Roll',
    quantityLabel: '4 Rolls',
    zoneLabel: 'Zone B',
    aisleLabel: 'Aisle 3',
    binId: 'A3-B02',
    routeSummary: 'Receiving -> Cross-aisle 1 -> Aisle 3 -> Bin A3-B02',
    distanceMeters: 28,
    etaSeconds: 36,
    step: 'Assigned',
  },
  {
    id: 'TSK-1043',
    kind: 'Putaway',
    skuName: 'Cotton Yarn Carton',
    quantityLabel: '12 Cartons',
    zoneLabel: 'Zone A',
    aisleLabel: 'Aisle 1',
    binId: 'A1-B01',
    routeSummary: 'Receiving -> Cross-aisle 1 -> Aisle 1 -> Bin A1-B01',
    distanceMeters: 16,
    etaSeconds: 22,
    step: 'Assigned',
  },
  {
    id: 'TSK-1044',
    kind: 'Pick',
    skuName: 'Elastic Trim Lot',
    quantityLabel: '6 Boxes',
    zoneLabel: 'Zone C',
    aisleLabel: 'Aisle 5',
    binId: 'A5-B03',
    routeSummary: 'Aisle 3 -> Top cross-aisle -> Aisle 5 -> Bin A5-B03',
    distanceMeters: 34,
    etaSeconds: 44,
    step: 'Assigned',
  },
];

const INITIAL_ATTENTION: AttentionItem[] = [
  {
    id: 'ATT-1',
    kind: 'exception',
    title: 'Reroute TSK-1042 via Aisle 4',
    why: 'Aisle 3 is blocked by a pallet staging; Aisle 4 adds 6m and avoids machine M1.',
    taskId: 'TSK-1042',
    status: 'PENDING',
  },
  {
    id: 'ATT-2',
    kind: 'suggested_move',
    title: 'Move SKU-004 from A6-B03 to A2-B01',
    why: 'High demand wave increased travel cost in Z3; Z1 reduces return distance by 38%.',
    skuId: 'SKU-004',
    fromBinId: 'A6-B03',
    toBinId: 'A2-B01',
    status: 'PENDING',
  },
];

export default function App() {
  const [role, setRole] = useState<RoleId | 'picker'>('picker');
  const [previousRole, setPreviousRole] = useState<RoleId>('supervisor');
  const [supervisorTab, setSupervisorTab] = useState<'map' | 'inventory'>('map');
  const [evaluatorTab, setEvaluatorTab] = useState<'simulation' | 'benchmarks'>('simulation');
  const [natureLensOpen, setNatureLensOpen] = useState(false);

  const [layout, setLayout] = useState<WarehouseLayout>(() => createDefaultLayout());
  const skus = useMemo(() => createSyntheticSKUs(60, 42), []);
  const [stock, setStock] = useState(() => createInitialStock(skus, layout, 42));
  const weights = useMemo(() => createInitialWeights(skus), [skus]);
  const [workerTasks, setWorkerTasks] = useState<WorkerFeedTask[]>(INITIAL_WORKER_TASKS);
  const [attentionItems, setAttentionItems] = useState<AttentionItem[]>(INITIAL_ATTENTION);

  const handleSelectRole = (nextRole: RoleId) => {
    if (nextRole !== 'evaluator') setPreviousRole(nextRole);
    setRole(nextRole);
  };

  const handleToggleEvaluatorLab = () => {
    if (role === 'evaluator') {
      setRole(previousRole);
    } else {
      setPreviousRole(role === 'picker' ? 'supervisor' : role);
      setRole('evaluator');
    }
  };

  const handleAdvanceWorkerStep = (taskId: string) => {
    setWorkerTasks((prev) =>
      prev.map((t) => {
        if (t.id !== taskId) return t;
        const nextStep =
          t.step === 'Assigned'
            ? 'Started'
            : t.step === 'Started'
              ? 'Arrived'
              : t.step === 'Arrived'
                ? 'Picked'
                : t.step;
        return { ...t, step: nextStep };
      }),
    );
  };

  const handleReportBlocked = (taskId: string) => {
    setWorkerTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, step: 'Blocked' } : t)),
    );
  };

  const handleConfirmPutaway = (skuId: string, binId: string, quantity: number) => {
    setStock((prev) => applyStockDelta(prev, skuId, binId, quantity));
  };

  return (
    <div className="min-h-screen bg-[#eeeee8] text-[#0d0e10]">
      <AppHeader
        role={role}
        supervisorTab={supervisorTab}
        evaluatorTab={evaluatorTab}
        onSwitchRole={() => setRole('picker')}
        onToggleEvaluatorLab={handleToggleEvaluatorLab}
        onOpenNatureLens={() => setNatureLensOpen(true)}
        onSelectSupervisorTab={setSupervisorTab}
        onSelectEvaluatorTab={setEvaluatorTab}
      />

      <main>
        {role === 'picker' && <RolePicker onSelectRole={handleSelectRole} />}

        {role === 'worker' && (
          <FloorWorkerView
            tasks={workerTasks}
            onAdvanceStep={handleAdvanceWorkerStep}
            onReportBlocked={handleReportBlocked}
          />
        )}

        {role === 'supervisor' && supervisorTab === 'map' && (
          <MapView
            layout={layout}
            attentionItems={attentionItems}
            onToggleAisle={(aisleId) => setLayout((prev) => toggleAisleStatus(prev, aisleId))}
            onApproveAttention={(id) =>
              setAttentionItems((prev) =>
                prev.map((i) => (i.id === id ? { ...i, status: 'APPROVED' } : i)),
              )
            }
            onDismissAttention={(id) =>
              setAttentionItems((prev) =>
                prev.map((i) => (i.id === id ? { ...i, status: 'DISMISSED' } : i)),
              )
            }
            onSaveLayout={(nextLayout) => setLayout(nextLayout)}
          />
        )}

        {role === 'supervisor' && supervisorTab === 'inventory' && (
          <InventoryView
            skus={skus}
            bins={layout.bins}
            stock={stock}
            weights={weights}
            onConfirmPutaway={handleConfirmPutaway}
          />
        )}

        {role === 'evaluator' && evaluatorTab === 'simulation' && (
          <EvaluatorSimView
            layout={layout}
            onToggleAisle={(aisleId) => setLayout((prev) => toggleAisleStatus(prev, aisleId))}
          />
        )}

        {role === 'evaluator' && evaluatorTab === 'benchmarks' && <BenchmarkView />}
      </main>

      <NatureLensModal isOpen={natureLensOpen} onClose={() => setNatureLensOpen(false)} />
    </div>
  );
}
