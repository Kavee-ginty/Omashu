import { useEffect, useState } from 'react';
import { createDefaultLayout } from './data/defaultWarehouse';
import { toggleAisleStatus } from './modules/layout';
import type { RoleId, WarehouseLayout } from './types';
import { useLiveWarehouse } from './api/liveWarehouse';
import { inventoryApi } from './api/inventory';
import { AppHeader } from './components/ui/Primitives';
import { RolePicker } from './components/RolePicker';
import { FloorWorkerView } from './components/FloorWorkerView';
import { MapView } from './components/MapView';
import { InventoryView } from './components/InventoryView';
import { EvaluatorSimView } from './components/EvaluatorSimView';
import { BenchmarkView } from './components/BenchmarkView';
import { NatureLensModal } from './components/NatureLensModal';

export default function App() {
  const warehouse = useLiveWarehouse();
  const [role, setRole] = useState<RoleId | 'picker'>('picker');
  const [previousRole, setPreviousRole] = useState<RoleId>('supervisor');
  const [supervisorTab, setSupervisorTab] = useState<'map' | 'inventory'>('map');
  const [evaluatorTab, setEvaluatorTab] = useState<'simulation' | 'benchmarks'>('simulation');
  const [natureLensOpen, setNatureLensOpen] = useState(false);
  const [labLayout, setLabLayout] = useState<WarehouseLayout>(() => createDefaultLayout());

  useEffect(() => {
    if (warehouse.session && role === 'picker') setRole(warehouse.session.role);
  }, [role, warehouse.session]);

  const handleSelectRole = (nextRole: RoleId) => {
    if (nextRole !== 'evaluator') setPreviousRole(nextRole);
    setRole(nextRole);
  };

  const handleToggleEvaluatorLab = () => {
    if (role === 'evaluator') {
      setRole(warehouse.session?.role ?? previousRole);
    } else {
      setLabLayout(warehouse.layout);
      setPreviousRole(role === 'picker' ? 'supervisor' : role);
      setRole('evaluator');
    }
  };

  const handleSwitchRole = () => {
    void warehouse.signOut();
    setRole('picker');
  };

  return (
    <div className="min-h-screen bg-[#eeeee8] text-[#0d0e10]">
      <AppHeader
        role={role}
        supervisorTab={supervisorTab}
        evaluatorTab={evaluatorTab}
        onSwitchRole={handleSwitchRole}
        onToggleEvaluatorLab={handleToggleEvaluatorLab}
        live={Boolean(warehouse.session)}
        onOpenNatureLens={() => setNatureLensOpen(true)}
        onSelectSupervisorTab={setSupervisorTab}
        onSelectEvaluatorTab={setEvaluatorTab}
      />

      <main>
        {warehouse.notice && (
          <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-8 lg:px-20">
            <p role="alert" className="rounded-2xl border border-[#ff3e88] bg-white px-4 py-3 text-[14px] text-[#0d0e10]">
              {warehouse.notice}
            </p>
          </div>
        )}

        {role === 'picker' && (
          <RolePicker onSelectRole={handleSelectRole} onSignIn={warehouse.signIn} />
        )}

        {role === 'worker' && warehouse.ready && (
          <FloorWorkerView
            tasks={warehouse.tasks}
            liveAlerts={warehouse.liveAlerts}
            onAdvanceStep={warehouse.advanceTask}
            onConfirmStop={warehouse.confirmTaskStop}
            onWait={warehouse.waitTask}
            onReportBlocked={warehouse.reportBlocked}
            onDismissAlert={warehouse.dismissAlert}
          />
        )}

        {role === 'worker' && warehouse.session && !warehouse.ready && (
          <p className="mx-auto max-w-[1440px] px-4 py-10 text-[16px] text-[#4b4c49] sm:px-8 lg:px-20">
            Loading the warehouse.
          </p>
        )}

        {role === 'supervisor' && warehouse.ready && supervisorTab === 'map' && (
          <MapView
            layout={warehouse.layout}
            attentionItems={warehouse.attention}
            onToggleAisle={warehouse.toggleAisle}
            onApproveAttention={(id) => warehouse.reviewAttention(id, 'approve')}
            onDismissAttention={(id) => warehouse.reviewAttention(id, 'dismiss')}
            onSaveLayout={warehouse.saveLayout}
            skus={warehouse.skus}
            stock={warehouse.stock}
            workers={warehouse.workers}
            unavailableWorkerIds={warehouse.unavailableWorkerIds}
            activeTasks={warehouse.supervisorTasks}
            tasks={warehouse.tasks}
            sortCarts={warehouse.sortCarts}
            activeManifest={warehouse.activeManifest}
            orders={warehouse.orders}
            onToggleWorkerAvailability={warehouse.toggleWorkerAvailability}
            onReleasePickOrder={warehouse.releasePickOrder}
            onReleaseCustomerOrder={warehouse.releaseCustomerOrder}
            onApplyDaraz500Preset={warehouse.applyDaraz500Preset}
          />
        )}

        {role === 'supervisor' && warehouse.ready && supervisorTab === 'inventory' && (
          <InventoryView
            skus={warehouse.skus}
            stock={warehouse.stock}
            actions={inventoryApi}
            activeManifest={warehouse.activeManifest}
            sortCarts={warehouse.sortCarts}
            onSkuCreated={warehouse.addCatalogSku}
            onStockSaved={warehouse.updateStock}
            onStartManifest={warehouse.startManifest}
            onScanPackage={warehouse.scanConveyorPackage}
            onDispatchCart={warehouse.dispatchCart}
            onCloseManifest={warehouse.closeManifest}
          />
        )}

        {role === 'supervisor' && warehouse.session && !warehouse.ready && (
          <p className="mx-auto max-w-[1440px] px-4 py-10 text-[16px] text-[#4b4c49] sm:px-8 lg:px-20">
            Loading the warehouse.
          </p>
        )}

        {role === 'evaluator' && evaluatorTab === 'simulation' && (
          <EvaluatorSimView
            layout={labLayout}
            onToggleAisle={(aisleId) => setLabLayout((prev) => toggleAisleStatus(prev, aisleId))}
          />
        )}

        {role === 'evaluator' && evaluatorTab === 'benchmarks' && <BenchmarkView />}
      </main>

      <NatureLensModal isOpen={natureLensOpen} onClose={() => setNatureLensOpen(false)} />
    </div>
  );
}
