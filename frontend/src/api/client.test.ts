import { apiFetch, onSessionExpired, refreshSession, setAccessToken } from './client';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('apiFetch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
  });

  it('refreshes an expired access token once and retries the request', async () => {
    setAccessToken('expired');
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        const auth = (init.headers as Record<string, string> | undefined)?.Authorization ?? '';
        seen.push(`${url} ${auth}`);
        if (url === '/api/auth/refresh') return json({ user: {}, accessToken: 'fresh' });
        return auth === 'Bearer fresh' ? json({ ok: true }) : json({ error: { code: 'UNAUTHORIZED', message: 'expired' } }, 401);
      }),
    );

    await expect(apiFetch('/projects')).resolves.toEqual({ ok: true });
    expect(seen).toEqual(['/api/projects Bearer expired', '/api/auth/refresh ', '/api/projects Bearer fresh']);
  });

  it('notifies listeners when the session cannot be refreshed', async () => {
    setAccessToken('expired');
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'UNAUTHORIZED', message: 'nope' } }, 401)));
    const listener = vi.fn();
    const off = onSessionExpired(listener);
    await expect(apiFetch('/projects')).rejects.toMatchObject({ status: 401 });
    expect(listener).toHaveBeenCalledOnce();
    off();
  });

  it('shares a single refresh request between concurrent callers', async () => {
    const fetchMock = vi.fn(async () => json({ user: {}, accessToken: 'fresh' }));
    vi.stubGlobal('fetch', fetchMock);
    const [a, b] = await Promise.all([refreshSession(), refreshSession()]);
    expect(a?.accessToken).toBe('fresh');
    expect(b?.accessToken).toBe('fresh');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('exposes validation field errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details: { fieldErrors: { email: ['bad'] } } } }, 400)),
    );
    await expect(apiFetch('/auth/register', { method: 'POST', body: {} })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      fieldErrors: { email: ['bad'] },
    });
  });
});
