import type { ReactNode } from 'react';
import { Info, RotateCcw } from 'lucide-react';
import type { RoleId } from '../../types';

export function HighlightWord({ children }: { children: ReactNode }) {
  return (
    <span className="inline-block rounded-[0.16em] bg-[#d4ff3a] px-[0.18em] py-[0.02em] text-[#0d0e10]">
      {children}
    </span>
  );
}

export function SimChip({
  label = 'Simulated data · Synthetic warehouse profile',
  className = '',
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center gap-2 rounded-full border-[1.5px] border-[#ff3e88] bg-white px-4 py-1.5 text-[14px] font-medium text-[#0d0e10] ${className}`}
    >
      <span className="h-2 w-2 shrink-0 rounded-full bg-[#ff3e88]" />
      <span>{label}</span>
    </div>
  );
}

export interface AppHeaderProps {
  role: RoleId | 'picker';
  supervisorTab?: 'map' | 'inventory';
  evaluatorTab?: 'simulation' | 'benchmarks';
  onSwitchRole: () => void;
  onToggleEvaluatorLab: () => void;
  onOpenNatureLens: () => void;
  onSelectSupervisorTab?: (tab: 'map' | 'inventory') => void;
  onSelectEvaluatorTab?: (tab: 'simulation' | 'benchmarks') => void;
  live?: boolean;
}

const ROLE_LABELS: Record<RoleId, string> = {
  worker: 'Floor Worker',
  supervisor: 'Supervisor',
  evaluator: 'Evaluator Lab',
};

export function AppHeader({
  role,
  supervisorTab,
  evaluatorTab,
  onSwitchRole,
  onToggleEvaluatorLab,
  onOpenNatureLens,
  onSelectSupervisorTab,
  onSelectEvaluatorTab,
  live = false,
}: AppHeaderProps) {
  const isLab = role === 'evaluator';

  return (
    <header className="border-b border-[#dcdcd3] bg-[#eeeee8]">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8 lg:px-20 lg:py-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onSwitchRole}
            className="flex items-center gap-3 text-left transition hover:opacity-80"
          >
            <div className="flex h-9 w-10 items-center justify-center rounded-xl p-1">
              <img
                src="/logos/omashu-symbol-transparent.png"
                alt="Omashu"
                className="h-7 w-8 object-contain"
              />
            </div>
            <span className="font-display text-[22px] font-semibold tracking-[-0.66px] text-[#0d0e10]">
              Omashu
            </span>
          </button>

          {role !== 'picker' && (
            <span className="rounded-full border border-[#dcdcd3] bg-white px-3 py-1 font-mono text-[12px] font-medium uppercase tracking-wider text-[#4b4c49]">
              {ROLE_LABELS[role]}{live && role !== 'evaluator' ? ' · Live' : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {(role === 'supervisor' || role === 'evaluator') && (
            <button
              type="button"
              onClick={onToggleEvaluatorLab}
              aria-pressed={isLab}
              className={`inline-flex items-center gap-2.5 rounded-full border px-3.5 py-2 text-[14px] font-medium transition ${
                isLab
                  ? 'border-[#0d0e10] bg-[#0d0e10] text-white'
                  : 'border-[#dcdcd3] bg-white text-[#0d0e10] hover:border-[#0d0e10]'
              }`}
            >
              <span
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                  isLab ? 'bg-[#d4ff3a]' : 'bg-[#dcdcd3]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-[#0d0e10] transition-transform ${
                    isLab ? 'translate-x-4' : 'translate-x-1'
                  }`}
                />
              </span>
              <span className="hidden sm:inline">Evaluator Lab</span>
              <span className="sm:hidden">Lab</span>
            </button>
          )}

          {role !== 'picker' && (
            <button
              type="button"
              onClick={onSwitchRole}
              className="inline-flex items-center gap-2 rounded-full border border-[#dcdcd3] bg-white px-4 py-2 text-[14px] font-medium text-[#0d0e10] transition hover:border-[#0d0e10]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Switch role</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenNatureLens}
            aria-label="Open Nature Lens and Disclosures"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-[#dcdcd3] bg-white text-[#0d0e10] transition hover:border-[#0d0e10] sm:h-12 sm:w-12"
          >
            <Info className="h-4 w-4" />
          </button>
        </div>
      </div>

      {role === 'supervisor' && onSelectSupervisorTab && (
        <div className="mx-auto max-w-[1440px] px-4 pb-4 sm:px-8 lg:px-20">
          <div className="inline-flex rounded-full border border-[#dcdcd3] bg-white p-1">
            <button
              type="button"
              onClick={() => onSelectSupervisorTab('map')}
              className={`rounded-full px-4 py-2 text-[14px] font-medium transition ${
                supervisorTab === 'map'
                  ? 'bg-[#0d0e10] text-white'
                  : 'text-[#4b4c49] hover:text-[#0d0e10]'
              }`}
            >
              Floor map
            </button>
            <button
              type="button"
              onClick={() => onSelectSupervisorTab('inventory')}
              className={`rounded-full px-4 py-2 text-[14px] font-medium transition ${
                supervisorTab === 'inventory'
                  ? 'bg-[#0d0e10] text-white'
                  : 'text-[#4b4c49] hover:text-[#0d0e10]'
              }`}
            >
              Inventory &amp; receiving
            </button>
          </div>
        </div>
      )}

      {role === 'evaluator' && onSelectEvaluatorTab && (
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 pb-4 sm:px-8 lg:px-20">
          <div className="inline-flex rounded-full border border-[#dcdcd3] bg-white p-1">
            <button
              type="button"
              onClick={() => onSelectEvaluatorTab('simulation')}
              className={`rounded-full px-4 py-2 text-[14px] font-medium transition ${
                evaluatorTab === 'simulation'
                  ? 'bg-[#0d0e10] text-white'
                  : 'text-[#4b4c49] hover:text-[#0d0e10]'
              }`}
            >
              Simulation
            </button>
            <button
              type="button"
              onClick={() => onSelectEvaluatorTab('benchmarks')}
              className={`rounded-full px-4 py-2 text-[14px] font-medium transition ${
                evaluatorTab === 'benchmarks'
                  ? 'bg-[#0d0e10] text-white'
                  : 'text-[#4b4c49] hover:text-[#0d0e10]'
              }`}
            >
              Benchmarks
            </button>
          </div>
          <SimChip />
        </div>
      )}
    </header>
  );
}
