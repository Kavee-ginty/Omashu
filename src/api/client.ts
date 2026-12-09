import type { WarehouseStreamEvent } from '../types';

const TOKEN_KEY = 'omashu.token';
const API_BASE_URL = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '') ?? '';

export interface SessionUser {
  id: string;
  username: string;
  role: 'supervisor' | 'worker';
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function authToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function storeAuthToken(token: string | null): void {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export function idempotencyKey(): string {
  return `web.${crypto.randomUUID()}`;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = authToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'NETWORK', 'The warehouse API is not reachable.');
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  const body: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throwApiError(response.status, body);
  }
  return body as T;
}

function isErrorBody(body: unknown): body is { error?: { code?: string; message?: string; details?: unknown } } {
  return body !== null && typeof body === 'object' && 'error' in body;
}

function throwApiError(status: number, body: unknown): never {
  const error = isErrorBody(body) ? body.error : undefined;
  throw new ApiError(
    status,
    error?.code ?? 'REQUEST_FAILED',
    error?.message ?? 'The warehouse request failed.',
    error?.details,
  );
}

/** Parse one chunk of an SSE stream, handling split multi-line frames, CRLF/LF boundaries, and keepalives. */
export function parseSseChunk(
  buffer: string,
  chunk: string,
): { events: WarehouseStreamEvent[]; rest: string } {
  const combined = buffer + chunk;
  const boundary = /\r?\n\r?\n/g;
  const events: WarehouseStreamEvent[] = [];
  let cursor = 0;

  for (let match = boundary.exec(combined); match !== null; match = boundary.exec(combined)) {
    const frame = combined.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    const dataLines: string[] = [];

    for (const line of frame.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        let value = line.slice(5);
        if (value.startsWith(' ')) value = value.slice(1);
        dataLines.push(value);
      }
    }

    if (dataLines.length === 0) continue;
    try {
      const parsed: unknown = JSON.parse(dataLines.join('\n'));
      if (parsed && typeof parsed === 'object' && 'type' in parsed && typeof (parsed as { type: unknown }).type === 'string') {
        const obj = parsed as Partial<WarehouseStreamEvent>;
        events.push({
          type: obj.type as string,
          payload: obj.payload ?? null,
          timestamp: typeof obj.timestamp === 'string' ? obj.timestamp : '',
        });
      }
    } catch {
      // Skip malformed event frames without terminating the SSE connection.
    }
  }

  return { events, rest: combined.slice(cursor) };
}

/** Stream authenticated Server-Sent Events via fetch() ReadableStream so Bearer tokens stay in headers. */
export async function streamEvents(
  path: string,
  onEvent: (ev: WarehouseStreamEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;

  const headers = new Headers({ Accept: 'text/event-stream' });
  const token = authToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'GET',
      headers,
      signal,
      cache: 'no-store',
    });
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
    throw new ApiError(0, 'NETWORK', 'The warehouse stream is not reachable.');
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let body: unknown = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    throwApiError(response.status, body);
  }

  const reader = response.body?.getReader();
  if (!reader) return;

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', onAbort, { once: true });

  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      const decoded = decoder.decode(value, { stream: true });
      const parsed = parseSseChunk(buffer, decoded);
      buffer = parsed.rest;
      for (const ev of parsed.events) {
        if (signal.aborted) break;
        onEvent(ev);
      }
    }
    const tail = decoder.decode();
    if (tail && !signal.aborted) {
      const flushed = parseSseChunk(buffer, tail);
      for (const ev of flushed.events) {
        if (signal.aborted) break;
        onEvent(ev);
      }
    }
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
    throw err;
  } finally {
    signal.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Reader already released.
    }
  }
}

export async function listAll<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await api<T[]>(`${path}${path.includes('?') ? '&' : '?'}limit=100&offset=${offset}`);
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

export async function checkHealth(): Promise<void> {
  const health = await api<{ ok: boolean }>('/health');
  if (!health.ok) throw new ApiError(503, 'UNAVAILABLE', 'The warehouse database is not ready.');
}

export async function login(username: string, password: string): Promise<SessionUser> {
  const result = await api<{ token: string; user: SessionUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  storeAuthToken(result.token);
  return result.user;
}

export async function logout(): Promise<void> {
  try {
    if (authToken()) await api<void>('/api/auth/logout', { method: 'POST' });
  } finally {
    storeAuthToken(null);
  }
}
