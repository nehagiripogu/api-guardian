/** Error thrown for any non-2xx response; mirrors the backend's { error: { code, message, details } } shape. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** Zod field errors from a VALIDATION_ERROR response, if any. */
  get fieldErrors(): Record<string, string[]> {
    const d = this.details as { fieldErrors?: Record<string, string[]> } | undefined;
    return d?.fieldErrors ?? {};
  }
}

// ---- Session plumbing -------------------------------------------------------
// The access token lives only in memory; the refresh token is an httpOnly cookie
// scoped to /api/auth that JavaScript never sees.

export interface SessionPayload<U = unknown> {
  user: U;
  accessToken: string;
}

let accessToken: string | null = null;
let refreshInFlight: Promise<SessionPayload | null> | null = null;
const expiryListeners = new Set<() => void>();

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function onSessionExpired(listener: () => void) {
  expiryListeners.add(listener);
  return () => {
    expiryListeners.delete(listener);
  };
}

/**
 * Exchanges the refresh cookie for a new access token. Concurrent callers share one
 * request: refresh tokens rotate, so two parallel refreshes would look like token theft.
 */
export function refreshSession<U>(): Promise<SessionPayload<U> | null> {
  refreshInFlight ??= (async () => {
    try {
      const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const data = (await res.json()) as SessionPayload;
      setAccessToken(data.accessToken);
      return data;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight as Promise<SessionPayload<U> | null>;
}

// ---- Fetch wrapper ----------------------------------------------------------

type Json = Record<string, unknown> | unknown[];
export type ApiOptions = Omit<RequestInit, 'body'> & { body?: Json | FormData };

async function send(path: string, options: ApiOptions): Promise<Response> {
  const { body, headers, ...rest } = options;
  const isForm = body instanceof FormData;
  return fetch(`/api${path}`, {
    credentials: 'include',
    ...rest,
    headers: {
      Accept: 'application/json',
      ...(body && !isForm ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
}

export async function apiFetch<T>(path: string, options: ApiOptions = {}): Promise<T> {
  let res = await send(path, options);

  // Access token expired: refresh once and retry. Auth endpoints report their own 401s.
  if (res.status === 401 && !path.startsWith('/auth/') && accessToken !== null) {
    const session = await refreshSession();
    if (session) {
      res = await send(path, options);
    } else {
      expiryListeners.forEach((l) => l());
    }
  }

  const text = await res.text();
  const data: unknown = text ? safeJson(text) : null;

  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `Request failed with status ${res.status}`,
      err?.details,
      data,
    );
  }
  return data as T;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
