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

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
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
    const error = isErrorBody(body) ? body.error : undefined;
    throw new ApiError(response.status, error?.code ?? 'REQUEST_FAILED', error?.message ?? 'The warehouse request failed.');
  }
  return body as T;
}

function isErrorBody(body: unknown): body is { error?: { code?: string; message?: string } } {
  return body !== null && typeof body === 'object' && 'error' in body;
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
