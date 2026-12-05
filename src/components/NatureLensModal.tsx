import { useState } from 'react';
import { ChevronDown, ChevronUp, ShieldCheck, X } from 'lucide-react';
import { HighlightWord } from './ui/Primitives';

export interface NatureLensModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function NatureLensModal({ isOpen, onClose }: NatureLensModalProps) {
  const [expanded, setExpanded] = useState(false);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0d0e10]/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="nature-lens-title"
    >
      <div className="max-h-[90vh] w-full max-w-[1040px] overflow-y-auto rounded-t-[24px] border border-[#dcdcd3] bg-white p-6 shadow-2xl sm:rounded-[24px] sm:p-8">
        <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-[#dcdcd3] sm:hidden" />

        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[13px] font-medium uppercase tracking-wider text-[#4b4c49]">
              Nature lens · Design metaphors, not claims about biology
            </p>
            <h2
              id="nature-lens-title"
              className="mt-2 font-display text-[32px] font-semibold leading-tight tracking-[-0.03em] text-[#0d0e10] sm:text-[40px]"
            >
              Inspired by <HighlightWord>living</HighlightWord> <HighlightWord>networks</HighlightWord>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[#dcdcd3] bg-[#eeeee8] text-[#0d0e10] transition hover:border-[#0d0e10]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-6 grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-4 rounded-[20px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-5">
            <div className="h-40 overflow-hidden rounded-2xl bg-white">
              <img
                src="/assets/nature-mycelium.png"
                alt="Mycelium network"
                className="h-full w-full object-cover"
              />
            </div>
            <div>
              <span className="font-mono text-[12px] font-medium uppercase tracking-wider text-[#1e6a49]">
                Storage adapter · Phanerochaete velutina
              </span>
              <h3 className="mt-1 font-display text-[22px] font-semibold text-[#0d0e10]">
                Mycelium reinforcement &amp; decay
              </h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#0d0e10]/80">
                Productive, low-cost SKU-zone paths strengthen after each confirmed wave, while unused or congested links gradually fade.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-4 rounded-[20px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-5">
            <div className="h-40 overflow-hidden rounded-2xl bg-white">
              <img
                src="/assets/nature-fish.png"
                alt="Fish schooling separation"
                className="h-full w-full object-cover"
              />
            </div>
            <div>
              <span className="font-mono text-[12px] font-medium uppercase tracking-wider text-[#7c3aed]">
                Retrieval coordinator · Schooling separation
              </span>
              <h3 className="mt-1 font-display text-[22px] font-semibold text-[#0d0e10]">
                Local yielding at shared crossings
              </h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#0d0e10]/80">
                At segment and crossing entries, the coordinator checks reservations and machine clearance windows, recommending a short wait or alternate aisle.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-5 rounded-[16px] border border-[#dcdcd3] bg-[#eeeee8]/40 p-4">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex w-full items-center justify-between text-left text-[15px] font-semibold text-[#0d0e10]"
          >
            <span>Where the analogy breaks down &amp; update equation</span>
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {expanded && (
            <div className="mt-3 space-y-3 border-t border-[#dcdcd3] pt-3 text-[14px] leading-relaxed text-[#0d0e10]/80">
              <div className="rounded-xl bg-white p-3 font-mono text-[13px] text-[#0d0e10]">
                w_next = clip((1 - lambda) * w + eta * U / (1 + C), 0, 1) &nbsp;|&nbsp; epsilon = 0.05
              </div>
              <p>
                <strong>Mycelium limits:</strong> Fungal cords grow and retract without wages; warehouse stock moves cost real labour and only happen on supervisor approval.
              </p>
              <p>
                <strong>Schooling limits:</strong> Local yielding guides task instructions, not physical steering. Workers can deviate, and fixed machine tracks require site safety controls.
              </p>
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[#dcdcd3] pt-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1e6a49] px-3 py-1 text-[13px] font-medium text-white">
              <ShieldCheck className="h-3.5 w-3.5" />
              No individual worker ranking
            </span>
            <span className="rounded-full bg-[#eeeee8] px-3 py-1 text-[13px] font-medium text-[#0d0e10]">
              Pseudonymous task IDs
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-full bg-[#d4ff3a] px-6 py-3 text-[15px] font-semibold text-[#0d0e10] transition hover:brightness-95 sm:w-auto"
          >
            I understand
          </button>
        </div>
      </div>
    </div>
  );
}
