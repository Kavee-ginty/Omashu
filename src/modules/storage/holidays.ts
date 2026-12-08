import type { HolidayEvent, SKU } from '../../types';
import { unitInterval } from './learning';
import sriLanka2026 from './lk-public-holidays-2026.json';

const DAY_MS = 86_400_000;
const DEFAULT_LOOKAHEAD_DAYS = 30;

export type DemandHoliday = Omit<HolidayEvent, 'source'> & {
  source: HolidayEvent['source'] | 'bundled';
};

interface PublicHoliday {
  date: string;
  name: string;
  global?: boolean;
  types?: string[];
}

interface HolidayCalendar {
  source: 'calendar_api' | 'bundled' | 'unavailable';
  events: DemandHoliday[];
}

const DEMAND_RULES = [
  { name: /christmas|boxing day|new year'?s eve/i, seasonTag: 'year_end', multiplier: 1.3 },
  {
    name: /christmas|pongal|sinhala.*tamil.*new year|vesak|deepa?[vw]ali|di[wv]ali|eid|fitr|ramaz?an|ramadan|hadji|adha/i,
    seasonTag: 'festive',
    multiplier: 1.3,
  },
];

const DATE_MILLIS_CACHE = new Map<string, number>();

function dateToMillis(date: string): number {
  const cached = DATE_MILLIS_CACHE.get(date);
  if (cached !== undefined) return cached;
  let result = NaN;
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const time = Date.parse(date);
    if (Number.isFinite(time) && new Date(time).toISOString().startsWith(date)) {
      result = time;
    }
  }
  if (DATE_MILLIS_CACHE.size >= 1024) DATE_MILLIS_CACHE.clear();
  DATE_MILLIS_CACHE.set(date, result);
  return result;
}

function isPublicHoliday(row: unknown, year: number): row is PublicHoliday {
  if (row === null || typeof row !== 'object') return false;
  const { date, name, global, types } = row as Partial<PublicHoliday>;
  return typeof date === 'string' && date.startsWith(`${year}-`) &&
    Number.isFinite(dateToMillis(date)) && typeof name === 'string' && name.trim().length > 0 &&
    (global === undefined || typeof global === 'boolean') &&
    (types === undefined || (Array.isArray(types) && types.every((type) => typeof type === 'string')));
}

function mapHolidays(rows: readonly PublicHoliday[], source: 'calendar_api' | 'bundled'): DemandHoliday[] {
  const events = new Map<string, DemandHoliday>();
  for (const { name, date } of rows) {
    const rules = DEMAND_RULES.filter((rule) => rule.name.test(name));
    const matches = rules.length > 0 ? rules : [{ seasonTag: 'general', multiplier: 1 }];
    for (const { seasonTag, multiplier } of matches) {
      const id = `${date}:${name.trim().toLowerCase()}:${seasonTag}`;
      events.set(id, { id, name, date, seasonTag, multiplier, source });
    }
  }
  return [...events.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Load the public calendar in the browser. The bundled fallback covers Sri Lanka in 2026. */
export async function loadHolidayCalendar(
  year: number,
  options: { countryCode?: string; fetcher?: typeof fetch } = {},
): Promise<HolidayCalendar> {
  const country = (options.countryCode ?? 'LK').toUpperCase();
  if (!Number.isInteger(year) || year < 1000 || year > 9999 || !/^[A-Z]{2}$/.test(country)) {
    return { source: 'unavailable', events: [] };
  }

  const fetcher = options.fetcher ?? globalThis.fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetcher(`https://date.nager.at/api/v3/PublicHolidays/${year}/${country}`, {
      signal: controller.signal,
    });
    if (response.ok && response.status !== 204) {
      const rows: unknown = await response.json();
      // Regional holidays need a region selection before they can drive national demand.
      if (Array.isArray(rows) && rows.length > 0 && rows.every((row) => isPublicHoliday(row, year))) {
        const national = rows.filter((row) => row.global !== false &&
          (!row.types || row.types.includes('Public')));
        if (national.length > 0) {
          return { source: 'calendar_api', events: mapHolidays(national, 'calendar_api') };
        }
      }
    }
  } catch {
    // Network, timeout and malformed calendar responses use the same offline fallback.
  } finally {
    clearTimeout(timeout);
  }

  return country === 'LK' && year === 2026
    ? { source: 'bundled', events: mapHolidays(sriLanka2026, 'bundled') }
    : { source: 'unavailable', events: [] };
}

/** Apply the largest matching uplift in the inclusive planning window, without stacking events. */
export function getHolidayAdjustedDemand(
  sku: SKU,
  events: readonly DemandHoliday[],
  planningDate: string,
  lookaheadDays = DEFAULT_LOOKAHEAD_DAYS,
): number {
  const demand = unitInterval(sku.expectedDemand);
  if (events.length === 0) return demand;
  const start = dateToMillis(planningDate);
  if (!Number.isFinite(start) || !Number.isInteger(lookaheadDays) || lookaheadDays < 0) return demand;

  const end = start + lookaheadDays * DAY_MS;
  let multiplier = 1;
  for (const event of events) {
    const date = dateToMillis(event.date);
    if (date >= start && date <= end && sku.seasonTags?.includes(event.seasonTag) &&
        Number.isFinite(event.multiplier)) {
      multiplier = Math.max(multiplier, event.multiplier);
    }
  }
  return Math.min(1, demand * multiplier);
}
