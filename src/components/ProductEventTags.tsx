import type { ProductEventTags as TagResult } from '../api/inventory';

const labels: Record<string, string> = {
  christmas: 'Christmas', new_year: 'New Year', holidays: 'Holidays',
  eleven_eleven: '11.11 sale', black_friday: 'Black Friday', vesak: 'Vesak',
  eid: 'Eid', diwali: 'Diwali', easter: 'Easter', valentines: "Valentine's Day",
  school_term: 'School term', monsoon: 'Monsoon',
};

export function ProductEventTags({ result }: { result?: TagResult | null }) {
  // Show the exact tags used by the engine, without requesting another classification.
  if (result === undefined) return null;
  return (
    <div className="mt-3 text-sm text-[#4b4c49]" role="status" aria-live="polite">
      {result === null ? (
        <p>AI tags unavailable for this scan. Placement used saved product information.</p>
      ) : (
        <>
          <p className="text-xs font-medium">Used in placement · AI</p>
          {result.tags.length ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {result.tags.map((tag) => (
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
