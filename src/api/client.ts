import { parseApiError } from './apiError';

// Empty = same origin (the Vite dev proxy, locally). Deployed builds set https://api.<domain>.
const BASE_URL = import.meta.env.VITE_API_URL ?? '';

const TOKEN_STORAGE_KEY = 'jira_auth_token';

// A firewall (AWS WAF) block also lands here: its 403 has no CORS headers, so the browser hides it
// and fetch() fails the same way as when the server is down.
const CONNECT_ERROR_MESSAGE =
  'Cannot reach the server, or a firewall blocked the request. If everything fails, check that the ' +
  'backend is running; if only this request fails, try changing what you sent.';

/**
 * fetch() rejects with an opaque TypeError ("Failed to fetch") when the server is
 * unreachable (dev server or a service down/restarting) — surface something actionable instead.
 */
async function fetchOrConnectError(input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new Error(CONNECT_ERROR_MESSAGE);
  }
}

let inMemoryToken: string | null = localStorage.getItem(TOKEN_STORAGE_KEY);

export function setAuthToken(token: string) {
  inMemoryToken = token;
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
}

export function clearAuthToken() {
  inMemoryToken = null;
  localStorage.removeItem(TOKEN_STORAGE_KEY);
}

export function getStoredAuthToken(): string | null {
  return inMemoryToken ?? localStorage.getItem(TOKEN_STORAGE_KEY);
}

/**
 * Paths that must not send a Bearer token: services validate the JWT on every request that includes one.
 * A stale token would break login (401) even though /api/auth is public.
 */
function shouldSendBearer(path: string): boolean {
  return !path.startsWith('/api/auth');
}

/**
 * A 401 on a request we authenticated means the stored JWT expired/was revoked.
 * Without this the failure is swallowed by callers' `.catch` and the UI hangs on
 * "Loading…" forever. Clear the session and let UserContext bounce to /login.
 */
function handleUnauthorized(bearerSent: boolean) {
  if (!bearerSent) return;
  clearAuthToken();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('auth:session-expired'));
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const token = getStoredAuthToken();
  const mergedHeaders: HeadersInit = {
    ...(options?.headers ?? {}),
  };
  const isFormData = typeof FormData !== 'undefined' && options?.body instanceof FormData;
  if (!isFormData && !(mergedHeaders as Record<string, string>)['Content-Type']) {
    (mergedHeaders as Record<string, string>)['Content-Type'] = 'application/json';
  }
  if (
    token &&
    shouldSendBearer(path) &&
    !(mergedHeaders as Record<string, string>).Authorization
  ) {
    (mergedHeaders as Record<string, string>).Authorization = `Bearer ${token}`;
  }

  const bearerSent = Boolean((mergedHeaders as Record<string, string>).Authorization);
  const res = await fetchOrConnectError(`${BASE_URL}${path}`, {
    ...options,
    headers: mergedHeaders,
  });
  if (!res.ok) {
    if (res.status === 401) handleUnauthorized(bearerSent);
    const text = await res.text().catch(() => '');
    throw parseApiError(res.status, text);
  }
  if (res.status === 204) return undefined as T;

  // Some endpoints return 200 with an empty body.
  // Avoid JSON.parse errors for those responses.
  const contentLength = res.headers.get('content-length');
  const contentType = res.headers.get('content-type') ?? '';
  if (contentLength === '0') return undefined as T;
  if (!contentType.includes('application/json')) {
    const text = await res.text();
    if (!text.trim()) return undefined as T;
    return text as T;
  }

  const text = await res.text();
  if (!text.trim()) return undefined as T;
  return JSON.parse(text) as T;
}

async function raw(path: string, options?: RequestInit): Promise<Response> {
  const token = getStoredAuthToken();
  const mergedHeaders: HeadersInit = {
    ...(options?.headers ?? {}),
  };
  if (
    token &&
    shouldSendBearer(path) &&
    !(mergedHeaders as Record<string, string>).Authorization
  ) {
    (mergedHeaders as Record<string, string>).Authorization = `Bearer ${token}`;
  }
  const bearerSent = Boolean((mergedHeaders as Record<string, string>).Authorization);
  const res = await fetchOrConnectError(`${BASE_URL}${path}`, {
    ...options,
    headers: mergedHeaders,
  });
  if (!res.ok) {
    if (res.status === 401) handleUnauthorized(bearerSent);
    const text = await res.text().catch(() => '');
    throw parseApiError(res.status, text);
  }
  return res;
}

/** POST a form with upload progress. fetch() can't report upload progress, so this uses XHR. */
function postFormWithProgress<T>(
  path: string, formData: FormData, onProgress: (loaded: number, total: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${BASE_URL}${path}`);
    const token = getStoredAuthToken();
    const bearerSent = Boolean(token && shouldSendBearer(path));
    if (bearerSent) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onerror = () => reject(new Error(CONNECT_ERROR_MESSAGE));
    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        if (xhr.status === 401) handleUnauthorized(bearerSent);
        reject(parseApiError(xhr.status, xhr.responseText));
        return;
      }
      const text = xhr.responseText;
      resolve((text.trim() ? JSON.parse(text) : undefined) as T);
    };
    xhr.send(formData);
  });
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown, headers?: HeadersInit) =>
    request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined, headers }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  postForm: <T>(path: string, formData: FormData) =>
    request<T>(path, { method: 'POST', body: formData, headers: {} }),
  postFormWithProgress,
  getBlob: async (path: string) => {
    const res = await raw(path);
    return res.blob();
  },
  /** Auth'd POST returning the raw `Response`, body untouched — for `text/event-stream` endpoints
   *  where the caller needs `res.body`'s `ReadableStream` instead of a parsed JSON result (see
   *  aiApi.askStream). Everything else (base URL, Bearer token, 401 handling) matches `api.post`. */
  postStream: (path: string, body?: unknown, headers?: HeadersInit) =>
    raw(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }),
};
