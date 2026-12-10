import { useEffect, useRef, useState } from 'react';
import { ArrowRight, EyeOff, Hash, X } from 'lucide-react';
import type { RoleId } from '../types';
import { HighlightWord, SimChip } from './ui/Primitives';

export interface RolePickerProps {
  onSelectRole: (role: RoleId) => void;
  onSignIn: (role: 'worker' | 'supervisor', username: string, password: string) => Promise<void>;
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

const DEMO_ACCOUNTS = {
  worker: { username: 'demo-worker', password: 'OmashuDemoWorker2026!' },
  supervisor: { username: 'demo-supervisor', password: 'OmashuDemoSupervisor2026!' },
} as const;

export function RolePicker({ onSelectRole, onSignIn }: RolePickerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [accountRole, setAccountRole] = useState<'worker' | 'supervisor' | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (accountRole && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [accountRole]);

  const chooseRole = (role: RoleId) => {
    if (role === 'evaluator') {
      onSelectRole(role);
      return;
    }
    setAccountRole(role);
    setUsername(DEMO_ACCOUNTS[role].username);
    setPassword(DEMO_ACCOUNTS[role].password);
    setError(null);
  };

  const submit = async () => {
    if (!accountRole || pending) return;
    setPending(true);
    setError(null);
    try {
      await onSignIn(accountRole, username, password);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Sign-in failed.');
    } finally {
      setPending(false);
    }
  };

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
            onClick={() => chooseRole(card.id)}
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

      <dialog
        ref={dialogRef}
        onClose={() => setAccountRole(null)}
        aria-labelledby="sign-in-title"
        className="fixed inset-0 m-auto max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-[480px] overflow-y-auto rounded-[24px] border border-[#dcdcd3] bg-white p-6 text-[#0d0e10] shadow-2xl backdrop:bg-[#0d0e10]/50"
      >
        {accountRole && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <h2 id="sign-in-title" className="font-display text-[24px] font-semibold tracking-[-0.03em] text-[#0d0e10]">
              Sign in as {accountRole === 'worker' ? 'floor worker' : 'supervisor'}
            </h2>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close sign in"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#dcdcd3] text-[#0d0e10]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <label className="flex flex-col gap-1.5 text-[14px] font-medium text-[#4b4c49]">
            Username
            <input
              value={username}
              autoFocus
              autoComplete="username"
              onChange={(event) => setUsername(event.target.value)}
              className="rounded-full border border-[#dcdcd3] px-4 py-2.5 text-[16px] text-[#0d0e10] outline-none focus:border-[#0d0e10]"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[14px] font-medium text-[#4b4c49]">
            Password
            <input
              type="password"
              value={password}
              autoComplete="current-password"
              onChange={(event) => setPassword(event.target.value)}
              className="rounded-full border border-[#dcdcd3] px-4 py-2.5 text-[16px] text-[#0d0e10] outline-none focus:border-[#0d0e10]"
            />
          </label>
          {error && <p className="text-[14px] text-[#b91c1c]">{error}</p>}
          <button
            type="submit"
            disabled={pending || username.trim().length === 0 || password.length === 0}
            className="rounded-full bg-[#0d0e10] px-5 py-3 text-[15px] font-semibold text-white disabled:opacity-40"
          >
            {pending ? 'Signing in' : 'Sign in'}
          </button>
        </form>
        )}
      </dialog>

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
