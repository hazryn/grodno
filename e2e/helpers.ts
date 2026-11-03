import { createHmac } from 'node:crypto';

export const API = process.env.E2E_API_URL ?? 'http://localhost:5201/api';
export const TREE = process.env.E2E_TREE_NAME ?? 'szejna';

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** Token dostępu: logowanie kontem testowym albo (lokalnie) token podpisany sekretem JWT dla istniejącego użytkownika. */
export async function accessToken(): Promise<string> {
  const { E2E_EMAIL, E2E_PASSWORD, JWT_SECRET, E2E_USER_ID } = process.env;
  if (E2E_EMAIL && E2E_PASSWORD) {
    const res = await fetch(`${API}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: E2E_EMAIL, password: E2E_PASSWORD }),
    });
    if (!res.ok) throw new Error(`Logowanie nieudane: ${res.status}`);
    return ((await res.json()) as { accessToken: string }).accessToken;
  }
  if (JWT_SECRET && E2E_USER_ID) {
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64url(JSON.stringify({ sub: E2E_USER_ID, role: 'admin', iat: now, exp: now + 3600 }));
    const sig = createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest('base64url');
    return `${head}.${body}.${sig}`;
  }
  throw new Error('Brak danych logowania: ustaw E2E_EMAIL i E2E_PASSWORD albo JWT_SECRET i E2E_USER_ID');
}

/** Wywołanie API z tokenem; rzuca przy błędzie HTTP. */
export async function api<T>(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${await res.text()}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
