import { X } from 'lucide-react';
import { renderToString } from 'katex';
import 'katex/dist/katex.min.css';
import { HighlightWord } from './ui/Primitives';

// Fixed LaTeX source only, rendered with accessible MathML alongside the visual math.
const equations = {
  mycelium: renderToString(String.raw`w_{\mathrm{next}} = \operatorname{clip}\!\left((1-\lambda)w + \eta\frac{U}{1+C},\,0,\,1\right)`, { displayMode: true }),
  schooling: renderToString(String.raw`a^* = \underset{a\,\in\,\{\text{safe wait},\,\text{safe reroute}\}}{\arg\min} T(a)`, { displayMode: true }),
};

export interface NatureLensModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function NatureLensModal({ isOpen, onClose }: NatureLensModalProps) {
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
            <h2
              id="nature-lens-title"
              className="font-display text-[32px] font-semibold leading-tight tracking-[-0.03em] text-[#0d0e10] sm:text-[40px]"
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
          <div className="flex min-w-0 flex-col gap-4 rounded-[20px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-5">
            <div className="h-40 overflow-hidden rounded-2xl bg-white">
              <img
                src="/assets/nature-mycelium.png"
                alt="Mycelium network"
                className="h-full w-full object-cover"
              />
            </div>
            <div>
              <h3 className="font-display text-[22px] font-semibold text-[#0d0e10]">
                Mycelium
              </h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#0d0e10]/80">
                Like a fungal network, Omashu strengthens useful storage links and lets unused ones fade.
              </p>
            </div>
            <div
              className="mt-auto overflow-x-auto rounded-xl bg-white px-3 py-2 text-[14px] text-[#0d0e10] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d0e10]"
              tabIndex={0}
              role="region"
              aria-label="Mycelium learning equation"
              dangerouslySetInnerHTML={{ __html: equations.mycelium }}
            />
          </div>

          <div className="flex min-w-0 flex-col gap-4 rounded-[20px] border border-[#dcdcd3] bg-[#eeeee8]/45 p-5">
            <div className="h-40 overflow-hidden rounded-2xl bg-white">
              <img
                src="/assets/nature-fish.png"
                alt="Fish schooling separation"
                className="h-full w-full object-cover"
              />
            </div>
            <div>
              <h3 className="font-display text-[22px] font-semibold text-[#0d0e10]">
                Fish schooling
              </h3>
              <p className="mt-2 text-[15px] leading-relaxed text-[#0d0e10]/80">
                Like fish making room for each other, Omashu chooses the faster safe option: wait or take another route.
              </p>
            </div>
            <div
              className="mt-auto overflow-x-auto rounded-xl bg-white px-3 py-2 text-[14px] text-[#0d0e10] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0d0e10]"
              tabIndex={0}
              role="region"
              aria-label="Fish schooling decision equation"
              dangerouslySetInnerHTML={{ __html: equations.schooling }}
            />
          </div>
        </div>

        <div className="mt-6 flex justify-end border-t border-[#dcdcd3] pt-5">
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
