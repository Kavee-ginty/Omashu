import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { DemandEventInput } from '../api/inventory';
import { loadHolidayCalendar, type DemandHoliday } from '../modules/storage';
import type { HolidayEvent } from '../types';

const tags = {
  festive: 'Festive', year_end: 'Year end', school_term: 'School term', monsoon: 'Monsoon', general: 'General',
  christmas: 'Christmas', new_year: 'New Year', holidays: 'Holidays', eleven_eleven: '11.11 sale',
  black_friday: 'Black Friday', vesak: 'Vesak', eid: 'Eid', diwali: 'Diwali', easter: 'Easter',
  valentines: "Valentine's Day",
};
const field = 'w-full rounded-xl border border-[#dcdcd3] px-3 py-2';

export function InventoryDemand({ load, add, onChange }: {
  load: () => Promise<HolidayEvent[]>;
  add: (event: DemandEventInput) => Promise<HolidayEvent>;
  onChange: () => void;
}) {
  const [events, setEvents] = useState<DemandHoliday[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [calendarReady, setCalendarReady] = useState(false);
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Colombo' }).format(new Date());
  const end = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);

  useEffect(() => {
    let active = true;
    const years = new Set([Number(today.slice(0, 4)), Number(end.slice(0, 4))]);
    void Promise.allSettled([Promise.all([...years].map((year) => loadHolidayCalendar(year))), load()])
      .then(([calendar, manual]) => {
        if (!active) return;
        if (calendar.status === 'fulfilled') {
          setCalendarReady(calendar.value.every((result) => result.source !== 'unavailable'));
          setEvents((current) => [...current.filter((event) => event.source === 'manual'),
            ...calendar.value.flatMap((result) => result.events)]);
        }
        if (manual.status === 'fulfilled') {
          setEvents((current) => [...current, ...manual.value.filter((event) => !current.some((row) => row.id === event.id))]);
        } else {
          setError('Saved demand events could not be loaded.');
        }
      });
    return () => { active = false; };
  }, [today, end, load]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    setError('');
    setPending(true);
    try {
      const saved = await add({
        name: String(data.get('name')).trim(),
        date: String(data.get('date')),
        seasonTag: String(data.get('seasonTag')),
        multiplier: Number(data.get('multiplier')),
      });
      setEvents((current) => [...current, saved]);
      setExpanded(false);
      setSaved(true);
      onChange();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demand event could not be saved.');
    } finally {
      setPending(false);
    }
  }

  const upcoming = events.filter((event) => event.date >= today && event.date <= end && event.multiplier > 1)
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <section className="ops-demand-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-semibold">Upcoming demand · Next 30 days</h2>
        <button type="button" className="ops-secondary ops-subtle" onClick={() => {setExpanded(!expanded);setSaved(false);}} aria-expanded={expanded}>
          Add high-demand event
        </button>
      </div>
      {saved && <span className="ops-confirmation" role="status"><Check size={14}/>Event saved</span>}
      {upcoming.length ? (
        <ul className="mt-2 space-y-1 text-sm">
          {upcoming.map((event) => (
            <li key={event.id}>{event.date} · {event.name} · {tags[event.seasonTag as keyof typeof tags] ?? event.seasonTag} · ×{event.multiplier}</li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm">{calendarReady ? 'No demand uplifts in the next 30 days.' : 'No demand uplifts loaded. The holiday calendar may be unavailable.'}</p>}
      {error && <p role="alert" className="mt-2 text-sm">{error}</p>}
      {expanded && (
        <form onSubmit={(event) => void submit(event)} className="mt-4">
          <fieldset disabled={pending} className="grid gap-3 sm:grid-cols-4">
            <label>Name<input name="name" maxLength={150} required className={field} /></label>
            <label>Date<input type="date" name="date" min={today} required className={field} /></label>
            <label>Season<select name="seasonTag" className={field}>
              {Object.entries(tags).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select></label>
            <label>Multiplier<input type="number" name="multiplier" min={1} max={5} step={0.01} defaultValue={1.3} required className={field} /></label>
            <button type="submit" className="ops-primary">{pending ? 'Saving…' : 'Save event'}</button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
