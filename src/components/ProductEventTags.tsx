import { useEffect, useRef, useState } from 'react';
import type { ProductEventTags as TagResult } from '../api/inventory';

const labels: Record<string, string> = {
  christmas: 'Christmas', new_year: 'New Year', holidays: 'Holidays',
  eleven_eleven: '11.11 sale', black_friday: 'Black Friday', vesak: 'Vesak',
  eid: 'Eid', diwali: 'Diwali', easter: 'Easter', valentines: "Valentine's Day",
  school_term: 'School term', monsoon: 'Monsoon',
};

interface Props {
  name: string;
  suggest: (name: string, signal?: AbortSignal) => Promise<TagResult>;
}

type State = { name: string } & (
  { status: 'loading' } | { status: 'ready'; tags: string[] } | { status: 'error' }
);

export function ProductEventTags({ name, suggest }: Props) {
  const cache = useRef(new Map<string, string[]>());
  const [state, setState] = useState<State>({ name, status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!name) return;
    const controller = new AbortController();
    const cacheKey = name.trim().toLocaleLowerCase();
    const cached = cache.current.get(cacheKey);
    if (cached) {
      setState({ name, status: 'ready', tags: cached });
      return;
    }
    setState({ name, status: 'loading' });
    void suggest(name, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (cache.current.size >= 200) cache.current.clear();
      cache.current.set(cacheKey, result.tags);
      setState({ name, status: 'ready', tags: result.tags });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ name, status: 'error' });
    });
    return () => controller.abort();
  }, [name, suggest, attempt]);

  if (!name) return null;
  const current = state.name === name ? state : { status: 'loading' as const };

  return (
    <div className="mt-3 text-sm text-[#4b4c49]" role="status" aria-live="polite">
      {current.status === 'loading' && <p>Finding product event tags...</p>}
      {current.status === 'error' && (
        <p>
          Event tags unavailable. Scanning can continue.{' '}
          <button type="button" onClick={() => setAttempt((value) => value + 1)} className="font-semibold text-[#0d0e10] underline">
            Retry tags
          </button>
        </p>
      )}
      {current.status === 'ready' && (
        <>
          <p className="text-xs font-medium">Suggested event tags · AI</p>
          {current.tags.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {current.tags.map((tag) => (
                <span key={tag} className="rounded-full border border-[#dcdcd3] bg-white px-3 py-1 text-xs font-semibold text-[#0d0e10]">
                  {labels[tag] ?? tag}
                </span>
              ))}
            </div>
          ) : <p className="mt-1">No clear seasonal or sale event association.</p>}
        </>
      )}
    </div>
  );
}
