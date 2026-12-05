import { ArrowRight, EyeOff, Hash } from 'lucide-react';
import type { RoleId } from '../types';
import { HighlightWord, SimChip } from './ui/Primitives';

export interface RolePickerProps {
  onSelectRole: (role: RoleId) => void;
}

const ROLE_CARDS: {
  id: RoleId;
  title: string;
  body: string;
  image: string;
}[] = [
  {
    id: 'worker',
    title: 'Floor Worker',
    body: 'Check your next pick or putaway, follow the route, and mark it done.',
    image: '/assets/role-worker.png',
  },
  {
    id: 'supervisor',
    title: 'Supervisor',
    body: 'Monitor the floor, handle blocked aisles, and approve stock moves.',
    image: '/assets/role-supervisor.png',
  },
  {
    id: 'evaluator',
    title: 'Evaluator Lab · NEXUS Demo',
    body: 'Run live simulations, test stress scenarios, and compare against baseline.',
    image: '/assets/role-evaluator.png',
  },
];

export function RolePicker({ onSelectRole }: RolePickerProps) {
  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-10 px-4 pb-16 pt-8 sm:px-8 lg:gap-12 lg:px-20 lg:pb-24 lg:pt-12">
      <div className="flex flex-col items-center gap-5 text-center">
        <p className="font-mono text-[14px] font-medium uppercase tracking-[0.56px] text-[#4b4c49]">
          Omashu · Warehouse co-pilot
        </p>
        <h1 className="font-display text-[40px] font-semibold leading-[1.02] tracking-[-0.04em] text-[#0d0e10] sm:text-[56px] lg:text-[66px]">
          Who&apos;s <HighlightWord>working</HighlightWord> <HighlightWord>today?</HighlightWord>
        </h1>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {ROLE_CARDS.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => onSelectRole(card.id)}
            className="group flex flex-col justify-between gap-6 rounded-[24px] border border-[#dcdcd3] bg-white p-6 text-left transition hover:-translate-y-0.5 hover:border-[#0d0e10] hover:shadow-md"
          >
            <div className="flex flex-col gap-6">
              <div className="h-[180px] w-full overflow-hidden rounded-[20px] bg-[#eeeee8] sm:h-[200px]">
                <img
                  src={card.image}
                  alt={card.title}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
                />
              </div>
              <div className="flex flex-col gap-2 px-2">
                <h2 className="font-display text-[24px] font-semibold leading-[28px] tracking-[-0.84px] text-[#0d0e10]">
                  {card.title}
                </h2>
                <p className="text-[16px] leading-[25px] text-[#0d0e10]/78 sm:text-[17px]">
                  {card.body}
                </p>
              </div>
            </div>

            <div className="flex w-full justify-end px-2">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#d4ff3a] text-[#0d0e10] transition group-hover:translate-x-0.5">
                <ArrowRight className="h-5 w-5" />
              </span>
            </div>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
        <SimChip />
        <div className="inline-flex items-center gap-2 rounded-full bg-[#dcdcd3]/70 px-4 py-2 text-[14px] font-medium text-[#0d0e10]">
          <EyeOff className="h-4 w-4 text-[#4b4c49]" />
          <span>No worker tracking or ranking</span>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full bg-[#dcdcd3]/70 px-4 py-2 text-[14px] font-medium text-[#0d0e10]">
          <Hash className="h-4 w-4 text-[#4b4c49]" />
          <span>Pseudonymous task IDs</span>
        </div>
      </div>
    </div>
  );
}
