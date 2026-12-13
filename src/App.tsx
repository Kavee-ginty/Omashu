import { readableText } from './components/displayText';
import { useEffect, useState } from 'react';
import type { RoleId } from './types';
import { useLiveWarehouse } from './api/liveWarehouse';
import { inventoryApi } from './api/inventory';
import { AppHeader } from './components/ui/Primitives';
import { RolePicker } from './components/RolePicker';
import { FloorWorkerView } from './components/FloorWorkerView';
import { MapView } from './components/MapView';
import { InventoryView } from './components/InventoryView';
import { EvaluatorLab } from './components/evaluator/EvaluatorLab';
import { NatureLensModal } from './components/NatureLensModal';

import { DailyNavigation, type WorkerPage, type SupervisorPage } from './components/DailyNavigation';

export default function App() {
  const warehouse = useLiveWarehouse();
  const [role, setRole] = useState<RoleId | 'picker'>('picker');
  const [previousRole, setPreviousRole] = useState<RoleId>('supervisor');
  const [supervisorTab, setSupervisorTab] = useState<SupervisorPage>('receiving');
  const [workerPage,setWorkerPage] = useState<WorkerPage>('job');
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [evaluatorTab, setEvaluatorTab] = useState<'simulation' | 'benchmarks'>('simulation');
  const [labSettingsOpen, setLabSettingsOpen] = useState(true);
  const [natureLensOpen, setNatureLensOpen] = useState(false);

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
      setPreviousRole(role === 'picker' ? 'supervisor' : role);
      setRole('evaluator');
    }
  };

  const handleSwitchRole = async () => {
    await warehouse.signOut();
    setSupervisorTab('receiving'); setWorkerPage('job');
    setSelectedTaskId(null);
    setRole('picker');
  };

  const daily = role === 'worker' || role === 'supervisor';
  return (
    <div className={daily ? (role === 'supervisor' ? 'ops-shell ops-supervisor' : 'ops-shell') : role === 'picker' ? 'landing-shell' : 'min-h-screen bg-[#eeeee8] text-[#0d0e10]'}>
      {daily ? <DailyNavigation role={role} page={role === 'worker' ? workerPage : supervisorTab} attentionCount={warehouse.attention.filter(i=>i.status === 'PENDING').length} onSelect={next => role === 'worker' ? setWorkerPage(next as WorkerPage) : setSupervisorTab(next as SupervisorPage)} onSignOut={handleSwitchRole}/> : <AppHeader
        role={role}
        evaluatorTab={evaluatorTab}
        labSettingsOpen={labSettingsOpen}
        onToggleLabSettings={() => setLabSettingsOpen(open => !open)}
        onSwitchRole={handleSwitchRole}
        onToggleEvaluatorLab={handleToggleEvaluatorLab}
        live={Boolean(warehouse.session)}
        onOpenNatureLens={() => setNatureLensOpen(true)}
        onSelectEvaluatorTab={setEvaluatorTab}
      />}

      <main>
        {warehouse.notice && role !== 'evaluator' && (
          <div className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-8 lg:px-20">
            <p role="alert" className="rounded-2xl border border-[#ff3e88] bg-white px-4 py-3 text-[14px] text-[#0d0e10]">
              {readableText(warehouse.notice)}
            </p>
          </div>
        )}

        {role === 'picker' && (
          <RolePicker onSelectRole={handleSelectRole} onSignIn={warehouse.signIn} />
        )}

        {role === 'worker' && warehouse.ready && (
          <FloorWorkerView
            layout={warehouse.layout}
            stock={warehouse.stock}
            page={workerPage}
            queuedWork={warehouse.queuedWork}
            selectedTaskId={selectedTaskId}
            onOpenTask={(id) => { setSelectedTaskId(id); setWorkerPage('job'); window.scrollTo(0, 0); }}
            onRefresh={warehouse.refreshTasks}
            tasks={warehouse.tasks}
            available={!warehouse.unavailableWorkerIds.includes(warehouse.session?.id ?? '')}
            onReadyForTasks={() => warehouse.toggleWorkerAvailability(warehouse.session!.id)}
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

        {role === 'supervisor' && warehouse.ready && supervisorTab !== 'receiving' && supervisorTab !== 'stock' && (
          <MapView
            key={supervisorTab}
            page={supervisorTab} onNavigate={setSupervisorTab}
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
              onRegisterWorker={warehouse.registerWorker}
            onReleaseCustomerOrder={warehouse.releaseCustomerOrder}
            onApplyDaraz500Preset={warehouse.applyDaraz500Preset}
          />
        )}

        {role === 'supervisor' && warehouse.ready && (supervisorTab === 'receiving' || supervisorTab === 'stock') && (
          <InventoryView
            layout={warehouse.layout}
            page={supervisorTab}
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
            availableWorkers={warehouse.workers.filter(worker => !warehouse.unavailableWorkerIds.includes(worker.id)).length}
          />
        )}

        {role === 'supervisor' && warehouse.session && !warehouse.ready && (
          <p className="mx-auto max-w-[1440px] px-4 py-10 text-[16px] text-[#4b4c49] sm:px-8 lg:px-20">
            Loading the warehouse.
          </p>
        )}

        {role === 'evaluator' && <EvaluatorLab tab={evaluatorTab} onSelectTab={setEvaluatorTab} settingsOpen={labSettingsOpen} />}
      </main>

      <NatureLensModal isOpen={natureLensOpen} onClose={() => setNatureLensOpen(false)} />
    </div>
  );
}
