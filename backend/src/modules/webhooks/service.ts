import { createHmac } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { config } from '../../lib/config';
import { decrypt, encrypt, randomToken } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { logger } from '../../lib/logger';
import { prisma } from '../../lib/prisma';
import { assertPublicHost } from './safety';

/** Events a webhook can subscribe to. `ping` is only sent by "Send test". */
export const WEBHOOK_EVENTS = ['version.created', 'comparison.breaking'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number] | 'ping';

/** Minutes to wait after the 1st, 2nd, … failed attempt. After the last one the delivery fails. */
export const RETRY_DELAYS_MINUTES = [1, 5, 30, 120];
export const MAX_ATTEMPTS = RETRY_DELAYS_MINUTES.length + 1;
const TIMEOUT_MS = 10_000;
const MAX_STORED_RESPONSE = 2_000;
/** How long an attempt holds a delivery, so the worker and an immediate send don't both run it. */
const LEASE_MS = 60_000;

/** Runtime switches; tests turn off background sending and flip the private-address check. */
export const webhookSettings = {
  sendImmediately: !config.isTest,
  allowPrivateUrls: config.webhookAllowPrivateUrls,
};

export const newSecret = () => `whsec_${randomToken(24)}`;

/** `sha256=<hex>` over `<timestamp>.<body>`; receivers recompute it with the shared secret. */
export function sign(secret: string, timestamp: string, body: string) {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

const webhookSelect = {
  id: true,
  url: true,
  description: true,
  events: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

type WebhookRow = Prisma.WebhookGetPayload<{ select: typeof webhookSelect }>;

async function withLastDelivery(rows: WebhookRow[]) {
  const last = await Promise.all(
    rows.map((w) =>
      prisma.webhookDelivery.findFirst({
        where: { webhookId: w.id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, event: true, status: true, responseStatus: true, createdAt: true },
      }),
    ),
  );
  return rows.map((w, i) => ({ ...w, events: w.events as string[], lastDelivery: last[i] }));
}

export async function listWebhooks(projectId: string) {
  const rows = await prisma.webhook.findMany({
    where: { projectId },
    orderBy: { createdAt: 'asc' },
    select: webhookSelect,
  });
  return withLastDelivery(rows);
}

async function getWebhook(projectId: string, id: string) {
  const w = await prisma.webhook.findFirst({ where: { id, projectId }, select: webhookSelect });
  if (!w) throw AppError.notFound('Webhook not found');
  return w;
}

export async function createWebhook(
  projectId: string,
  input: { url: string; description: string | null; events: string[] },
) {
  const secret = newSecret();
  const row = await prisma.webhook.create({
    data: { projectId, ...input, secret: encrypt(secret) },
    select: webhookSelect,
  });
  const [webhook] = await withLastDelivery([row]);
  // The secret is shown once; afterwards it can only be replaced.
  return { webhook: webhook!, secret };
}

export async function updateWebhook(
  projectId: string,
  id: string,
  input: Partial<{ url: string; description: string | null; events: string[]; isActive: boolean }>,
) {
  await getWebhook(projectId, id);
  const row = await prisma.webhook.update({ where: { id }, data: input, select: webhookSelect });
  return (await withLastDelivery([row]))[0]!;
}

export async function rotateSecret(projectId: string, id: string) {
  await getWebhook(projectId, id);
  const secret = newSecret();
  await prisma.webhook.update({ where: { id }, data: { secret: encrypt(secret) } });
  return secret;
}

export async function deleteWebhook(projectId: string, id: string) {
  const w = await getWebhook(projectId, id);
  await prisma.webhook.delete({ where: { id } });
  return w;
}

export async function listDeliveries(projectId: string, webhookId: string) {
  await getWebhook(projectId, webhookId);
  const rows = await prisma.webhookDelivery.findMany({
    where: { webhookId },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows;
}

/**
 * Queues `event` for every active webhook of the project subscribed to it. Never throws: a webhook
 * problem must not fail the upload that triggered it.
 */
export async function emitEvent(
  projectId: string,
  event: WebhookEvent,
  data: Record<string, unknown>,
  onlyWebhookId?: string,
) {
  try {
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: projectId },
      select: { id: true, name: true, slug: true },
    });
    const hooks = await prisma.webhook.findMany({
      where: { projectId, ...(onlyWebhookId ? { id: onlyWebhookId } : { isActive: true }) },
      select: { id: true, events: true },
    });
    const targets = hooks.filter((h) => onlyWebhookId || (h.events as string[]).includes(event));
    const ids: string[] = [];
    for (const h of targets) {
      const delivery = await prisma.webhookDelivery.create({
        data: { webhookId: h.id, event, payload: {}, nextAttemptAt: new Date() },
        select: { id: true, createdAt: true },
      });
      const payload = {
        id: delivery.id,
        event,
        createdAt: delivery.createdAt.toISOString(),
        project,
        data,
      };
      await prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { payload: payload as unknown as Prisma.InputJsonValue },
      });
      ids.push(delivery.id);
      if (webhookSettings.sendImmediately) setImmediate(() => void attemptDelivery(delivery.id));
    }
    return ids;
  } catch (err) {
    logger.warn({ err, projectId, event }, 'Could not queue webhook event');
    return [];
  }
}

/**
 * One delivery attempt. Takes a short lease first so a concurrent worker skips it. On failure the
 * next attempt is scheduled; after MAX_ATTEMPTS (or a refused address) the delivery is FAILED.
 */
export async function attemptDelivery(deliveryId: string) {
  const now = new Date();
  const claimed = await prisma.webhookDelivery.updateMany({
    where: { id: deliveryId, status: 'PENDING', nextAttemptAt: { lte: now } },
    data: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) },
  });
  if (claimed.count === 0) return;
  const d = await prisma.webhookDelivery.findUniqueOrThrow({
    where: { id: deliveryId },
    include: { webhook: { select: { url: true, secret: true } } },
  });

  const attempts = d.attempts + 1;
  const body = JSON.stringify(d.payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  let responseStatus: number | null = null;
  let responseBody: string | null = null;
  let error: string | null = null;
  let retryable = true;
  try {
    const url = new URL(d.webhook.url);
    if (!webhookSettings.allowPrivateUrls) {
      try {
        await assertPublicHost(url);
      } catch (e) {
        retryable = false;
        throw e;
      }
    }
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'manual', // a redirect could point somewhere the address check never saw
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'API-Guardian-Webhooks/1.0',
        'X-ApiGuardian-Event': d.event,
        'X-ApiGuardian-Delivery': d.id,
        'X-ApiGuardian-Timestamp': timestamp,
        'X-ApiGuardian-Signature': sign(decrypt(d.webhook.secret), timestamp, body),
      },
      body,
    });
    responseStatus = res.status;
    responseBody = (await res.text().catch(() => '')).slice(0, MAX_STORED_RESPONSE);
    if (res.status < 200 || res.status >= 300) error = `Receiver responded with ${res.status}`;
  } catch (e) {
    error =
      e instanceof Error
        ? e.name === 'TimeoutError'
          ? 'Timed out after 10s'
          : e.message
        : 'Delivery failed';
  }

  const delay = RETRY_DELAYS_MINUTES[attempts - 1];
  const done = !error;
  const failed = !done && (!retryable || delay === undefined);
  await prisma.webhookDelivery.update({
    where: { id: d.id },
    data: {
      attempts,
      responseStatus,
      responseBody,
      error,
      status: done ? 'SUCCESS' : failed ? 'FAILED' : 'PENDING',
      deliveredAt: done ? new Date() : null,
      nextAttemptAt: done || failed ? null : new Date(Date.now() + delay! * 60_000),
    },
  });
}

/** Attempts every delivery that is due. Called by the background worker (and by tests). */
export async function processDueDeliveries(limit = 20) {
  const due = await prisma.webhookDelivery.findMany({
    where: { status: 'PENDING', nextAttemptAt: { lte: new Date() } },
    orderBy: { nextAttemptAt: 'asc' },
    take: limit,
    select: { id: true },
  });
  for (const d of due) await attemptDelivery(d.id);
  return due.length;
}

/** Sends the stored payload again as a fresh attempt, keeping the attempt count. */
export async function redeliver(projectId: string, deliveryId: string) {
  const d = await prisma.webhookDelivery.findFirst({
    where: { id: deliveryId, webhook: { projectId } },
    select: { id: true },
  });
  if (!d) throw AppError.notFound('Delivery not found');
  await prisma.webhookDelivery.update({
    where: { id: d.id },
    // Give it a full set of retries again.
    data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), error: null },
  });
  await attemptDelivery(d.id);
  return prisma.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } });
}

/** Sends a `ping` to one webhook straight away and returns the result. */
export async function sendTest(projectId: string, webhookId: string) {
  await getWebhook(projectId, webhookId);
  const [id] = await emitEvent(
    projectId,
    'ping',
    { message: 'Test delivery from API Guardian' },
    webhookId,
  );
  if (!id) throw AppError.badRequest('Could not queue the test delivery');
  await attemptDelivery(id);
  return prisma.webhookDelivery.findUniqueOrThrow({ where: { id } });
}

let timer: NodeJS.Timeout | null = null;
/** Retries due deliveries every 30 seconds. Started by server.ts, not by the app (tests). */
export function startDeliveryWorker(intervalMs = 30_000) {
  if (timer) return;
  timer = setInterval(() => {
    processDueDeliveries().catch((err) => logger.warn({ err }, 'Webhook worker failed'));
  }, intervalMs);
  timer.unref();
}
