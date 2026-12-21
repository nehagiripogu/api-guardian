import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { processDueDeliveries, sign, webhookSettings } from '../../src/modules/webhooks/service';
import { isPrivateAddress } from '../../src/modules/webhooks/safety';
import { registerUser, type Session } from '../helpers/auth';
import { prisma, resetDb } from '../helpers/db';

const app = createApp();
const as = (s: Session) => ({ Authorization: `Bearer ${s.accessToken}` });
const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/diff', name), 'utf8');

interface Received {
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

describe('outgoing webhooks', () => {
  let receiver: Server;
  let receiverUrl: string;
  let received: Received[];
  let respondWith: number;
  let owner: Session;
  let viewer: Session;
  let projectId: string;
  const base = () => `/api/projects/${projectId}/webhooks`;

  beforeAll(async () => {
    receiver = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(respondWith, { 'Content-Type': 'text/plain' }).end(`status ${respondWith}`);
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  });
  afterAll(() => new Promise<void>((resolve) => receiver.close(() => resolve())));

  beforeEach(async () => {
    await resetDb();
    received = [];
    respondWith = 200;
    webhookSettings.allowPrivateUrls = true;
    owner = await registerUser(app, 'owner@example.com', 'Owner');
    viewer = await registerUser(app, 'viewer@example.com', 'Viewer');
    projectId = (await request(app).post('/api/projects').set(as(owner)).send({ name: 'Orders' }))
      .body.project.id;
    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set(as(owner))
      .send({ email: viewer.user.email, role: 'VIEWER' })
      .expect(201);
  });

  const upload = (file: string) =>
    request(app)
      .post(`/api/projects/${projectId}/versions`)
      .set(as(owner))
      .send({ content: fixture(file) })
      .expect(201);

  it('signs and delivers version.created and comparison.breaking events', async () => {
    const created = await request(app)
      .post(base())
      .set(as(owner))
      .send({
        url: receiverUrl,
        description: 'CI bot',
        events: ['version.created', 'comparison.breaking'],
      })
      .expect(201);
    const secret: string = created.body.secret;
    expect(secret).toMatch(/^whsec_/);
    expect(created.body.webhook).toMatchObject({
      url: receiverUrl,
      isActive: true,
      lastDelivery: null,
    });
    // The secret is never returned again, and is stored encrypted.
    const list = await request(app).get(base()).set(as(owner)).expect(200);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    expect((await prisma.webhook.findFirstOrThrow()).secret).not.toContain(secret);

    await upload('orders-v1.yaml');
    await upload('orders-v2.yaml');
    expect(await processDueDeliveries()).toBe(3);

    expect(received.map((r) => r.headers['x-apiguardian-event'])).toEqual([
      'version.created',
      'version.created',
      'comparison.breaking',
    ]);
    for (const r of received) {
      const ts = r.headers['x-apiguardian-timestamp'] as string;
      expect(r.headers['x-apiguardian-signature']).toBe(sign(secret, ts, r.body));
    }
    const first = JSON.parse(received[0]!.body);
    expect(first).toMatchObject({
      event: 'version.created',
      project: { name: 'Orders' },
      data: { version: { label: '1.0.0', source: 'UPLOAD' }, comparison: null },
    });
    const breaking = JSON.parse(received[2]!.body);
    expect(breaking.data.comparison).toMatchObject({
      base: { label: '1.0.0' },
      target: { label: '2.0.0' },
      score: 0,
      verdict: 'BREAKING',
      breaking: 8,
    });
    expect(breaking.data.comparison.url).toMatch(/\/projects\/.+\/compare\?base=.+&target=.+/);
    expect(breaking.data.breakingChanges).toHaveLength(8);
    expect(breaking.id).toBe(received[2]!.headers['x-apiguardian-delivery']);

    const deliveries = await request(app)
      .get(`${base()}/${created.body.webhook.id}/deliveries`)
      .set(as(owner))
      .expect(200);
    expect(
      deliveries.body.data.map(
        (d: { status: string; attempts: number; responseStatus: number }) => [
          d.status,
          d.attempts,
          d.responseStatus,
        ],
      ),
    ).toEqual([
      ['SUCCESS', 1, 200],
      ['SUCCESS', 1, 200],
      ['SUCCESS', 1, 200],
    ]);
    // Only subscribed events are sent.
    await request(app)
      .patch(`${base()}/${created.body.webhook.id}`)
      .set(as(owner))
      .send({ events: ['comparison.breaking'] })
      .expect(200);
    await request(app)
      .post(`/api/projects/${projectId}/versions`)
      .set(as(owner))
      .send({ content: fixture('orders-v2.yaml').replace('version: 2.0.0', 'version: 2.1.0') })
      .expect(201);
    expect(await processDueDeliveries()).toBe(0);
  });

  it('retries failed deliveries with backoff, then gives up; redeliver starts over', async () => {
    const { body } = await request(app)
      .post(base())
      .set(as(owner))
      .send({ url: receiverUrl, events: ['version.created'] })
      .expect(201);
    respondWith = 500;
    await upload('orders-v1.yaml');
    await processDueDeliveries();
    let d = await prisma.webhookDelivery.findFirstOrThrow();
    expect(d).toMatchObject({
      status: 'PENDING',
      attempts: 1,
      responseStatus: 500,
      error: 'Receiver responded with 500',
    });
    expect(d.nextAttemptAt!.getTime() - Date.now()).toBeGreaterThan(50_000);
    expect(await processDueDeliveries()).toBe(0); // not due yet

    for (let i = 2; i <= 5; i++) {
      await prisma.webhookDelivery.update({
        where: { id: d.id },
        data: { nextAttemptAt: new Date() },
      });
      await processDueDeliveries();
    }
    d = await prisma.webhookDelivery.findFirstOrThrow();
    expect(d).toMatchObject({ status: 'FAILED', attempts: 5, nextAttemptAt: null });
    expect(received).toHaveLength(5);

    respondWith = 204;
    const again = await request(app)
      .post(`${base()}/deliveries/${d.id}/redeliver`)
      .set(as(owner))
      .expect(200);
    expect(again.body.delivery).toMatchObject({
      status: 'SUCCESS',
      attempts: 1,
      responseStatus: 204,
    });

    const test = await request(app)
      .post(`${base()}/${body.webhook.id}/test`)
      .set(as(owner))
      .expect(200);
    expect(test.body.delivery).toMatchObject({ event: 'ping', status: 'SUCCESS' });
    expect(received.at(-1)!.headers['x-apiguardian-event']).toBe('ping');
  });

  it('refuses private addresses when they are not allowed, without retrying', async () => {
    webhookSettings.allowPrivateUrls = false;
    const { body } = await request(app)
      .post(base())
      .set(as(owner))
      .send({ url: receiverUrl, events: ['version.created'] })
      .expect(201);
    const test = await request(app)
      .post(`${base()}/${body.webhook.id}/test`)
      .set(as(owner))
      .expect(200);
    expect(test.body.delivery).toMatchObject({ status: 'FAILED', attempts: 1 });
    expect(test.body.delivery.error).toMatch(/^Refused: 127\.0\.0\.1 resolves to a private/);
    expect(received).toHaveLength(0);

    expect(
      [
        '127.0.0.1',
        '10.1.2.3',
        '172.20.0.1',
        '192.168.1.1',
        '169.254.169.254',
        '100.64.0.1',
        '::1',
        'fd00::1',
        'fe80::1',
        '::ffff:10.0.0.1',
      ].filter((a) => !isPrivateAddress(a)),
    ).toEqual([]);
    expect(
      ['8.8.8.8', '140.82.112.3', '2606:4700::1111', '172.32.0.1'].filter(isPrivateAddress),
    ).toEqual([]);
  });

  it('validates input, rotates secrets, and is limited to maintainers', async () => {
    const bad = await request(app)
      .post(base())
      .set(as(owner))
      .send({ url: 'ftp://x.example', events: [] })
      .expect(400);
    expect(Object.keys(bad.body.error.details.fieldErrors).sort()).toEqual(['events', 'url']);
    await request(app)
      .post(base())
      .set(as(owner))
      .send({ url: 'https://u:p@x.example', events: ['version.created'] })
      .expect(400);
    await request(app)
      .post(base())
      .set(as(owner))
      .send({ url: 'https://x.example', events: ['nope'] })
      .expect(400);

    const { body } = await request(app)
      .post(base())
      .set(as(owner))
      .send({ url: 'https://x.example/h', events: ['version.created'] })
      .expect(201);
    const rotated = await request(app)
      .post(`${base()}/${body.webhook.id}/rotate-secret`)
      .set(as(owner))
      .expect(200);
    expect(rotated.body.secret).toMatch(/^whsec_/);
    expect(rotated.body.secret).not.toBe(body.secret);

    await request(app).get(base()).set(as(viewer)).expect(403);
    await request(app).delete(`${base()}/${body.webhook.id}`).set(as(owner)).expect(204);
    await request(app).delete(`${base()}/${body.webhook.id}`).set(as(owner)).expect(404);
    const actions = (
      await prisma.auditLog.findMany({
        where: { action: { startsWith: 'webhook.' } },
        orderBy: { createdAt: 'asc' },
      })
    ).map((a) => a.action);
    expect(actions).toEqual(['webhook.created', 'webhook.secret_rotated', 'webhook.deleted']);
  });
});
