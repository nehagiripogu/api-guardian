import request from 'supertest';
import type { Express } from 'express';

export const PASSWORD = 'Sup3rSecret!';

export interface Session {
  accessToken: string;
  refreshCookie: string;
  user: { id: string; email: string; name: string; role: 'ADMIN' | 'USER' };
}

export function extractRefreshCookie(res: request.Response): string {
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const cookie = cookies.find((c) => c.startsWith('ag_refresh='));
  if (!cookie) throw new Error('No refresh cookie in response');
  return cookie.split(';')[0]!;
}

export async function registerUser(app: Express, email: string, name = 'Test User'): Promise<Session> {
  const res = await request(app).post('/api/auth/register').send({ name, email, password: PASSWORD });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { accessToken: res.body.accessToken, refreshCookie: extractRefreshCookie(res), user: res.body.user };
}
