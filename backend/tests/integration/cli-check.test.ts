import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { run, type Io } from '../../src/cli';
import { registerUser } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const fixtures = join(__dirname, '../fixtures/diff');
const app = createApp();

function io(env: Record<string, string>) {
  const out: string[] = [];
  const err: string[] = [];
  const value: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env };
  return { io: value, out: () => out.join(''), err: () => err.join('') };
}

describe('api-guardian check against a running server', () => {
  let server: Server;
  let env: Record<string, string>;

  beforeAll(async () => {
    await resetDb();
    const owner = await registerUser(app, 'owner@example.com', 'Owner');
    const auth = { Authorization: `Bearer ${owner.accessToken}` };
    const projectId = (await request(app).post('/api/projects').set(auth).send({ name: 'Orders' }))
      .body.project.id;
    const key = (
      await request(app).post(`/api/projects/${projectId}/api-keys`).set(auth).send({ name: 'CI' })
    ).body.key;
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    env = {
      API_GUARDIAN_SERVER: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      API_GUARDIAN_API_KEY: key,
    };
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));

  it('uploads a baseline, then fails a breaking change and passes a re-run of the same spec', async () => {
    const first = io(env);
    expect(
      await run(
        ['check', join(fixtures, 'orders-v1.yaml'), '--upload', '--ref', 'abc1234'],
        first.io,
      ),
    ).toBe(0);
    expect(first.out()).toContain('No earlier version of Orders');
    expect(first.out()).toMatch(/Uploaded as version 1\.0\.0: http/);

    const second = io(env);
    expect(await run(['check', join(fixtures, 'orders-v2.yaml'), '--upload'], second.io)).toBe(1);
    expect(second.out()).toContain('API Guardian: 1.0.0 → 2.0.0');
    expect(second.out()).toContain('Verdict: breaking · score 0/100');
    expect(second.out()).toMatch(/Uploaded as version 2\.0\.0: http.+\/compare\?base=/);
    expect(await prisma.apiVersion.count({ where: { source: 'CI' } })).toBe(2);

    const rerun = io(env);
    expect(
      await run(
        ['check', join(fixtures, 'orders-v2.yaml'), '--upload', '--format', 'json'],
        rerun.io,
      ),
    ).toBe(0);
    expect(JSON.parse(rerun.out())).toMatchObject({ verdict: 'COMPATIBLE', base: '2.0.0' });

    const vsFirst = io(env);
    expect(
      await run(
        ['check', join(fixtures, 'orders-v2.yaml'), '--base', '1.0.0', '--fail-on', 'none'],
        vsFirst.io,
      ),
    ).toBe(0);
  });

  it('explains server errors', async () => {
    const bad = io({ ...env, API_GUARDIAN_API_KEY: 'agk_nope' });
    expect(await run(['check', join(fixtures, 'orders-v2.yaml')], bad.io)).toBe(2);
    expect(bad.err()).toContain(
      'Server responded 401: This API key is invalid or has been revoked',
    );
  });
});
