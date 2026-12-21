import { ChevronDown, ChevronRight, Plus, Send, Webhook as WebhookIcon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiError } from '@/api/client';
import {
  useWebhookDeliveries,
  useWebhookMutation,
  useWebhooks,
  webhookApi,
  type DeliveryStatus,
  type Webhook,
  type WebhookEvent,
} from '@/api/integrations';
import { Alert } from '@/components/ui/Alert';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { TextField } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { formatDateTime } from '@/lib/format';
import { Checkbox, OneTimeSecret } from './shared';

const EVENT_INFO: Record<WebhookEvent, string> = {
  'version.created': 'A version is uploaded, imported from GitHub or pushed from CI',
  'comparison.breaking': 'A new version contains breaking changes',
};

const STATUS_TONE: Record<DeliveryStatus, BadgeTone> = {
  SUCCESS: 'success',
  FAILED: 'danger',
  PENDING: 'warning',
};
const STATUS_LABEL: Record<DeliveryStatus, string> = {
  SUCCESS: 'Delivered',
  FAILED: 'Failed',
  PENDING: 'Retrying',
};

export function WebhooksSection({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const query = useWebhooks(projectId);
  const [adding, setAdding] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);

  return (
    <Card>
      <CardHeader
        title="Webhooks"
        description="Notify other systems when versions are added or breaking changes land. Requests are signed with HMAC-SHA256."
        action={
          !readOnly && (
            <Button size="sm" onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" aria-hidden />
              Add webhook
            </Button>
          )
        }
      />
      <CardBody className="space-y-4">
        {secret && (
          <OneTimeSecret label="Signing secret" value={secret} onDone={() => setSecret(null)} />
        )}
        {query.isPending ? (
          <Spinner />
        ) : query.error ? (
          <Alert>{query.error.message}</Alert>
        ) : query.data.data.length === 0 ? (
          <EmptyState
            icon={WebhookIcon}
            title="No webhooks yet"
            description="Add an HTTPS endpoint to receive events."
          />
        ) : (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800" aria-label="Webhooks">
            {query.data.data.map((w) => (
              <WebhookRow
                key={w.id}
                projectId={projectId}
                webhook={w}
                readOnly={readOnly}
                onSecret={setSecret}
              />
            ))}
          </ul>
        )}
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Each request has <code>X-ApiGuardian-Event</code>, <code>X-ApiGuardian-Timestamp</code>{' '}
          and <code>X-ApiGuardian-Signature</code> (<code>sha256=</code> HMAC of{' '}
          <code>timestamp.body</code>). Failed deliveries are retried after 1, 5, 30 and 120
          minutes.
        </p>
      </CardBody>
      {adding && (
        <WebhookForm
          projectId={projectId}
          events={query.data?.events ?? []}
          onClose={() => setAdding(false)}
          onCreated={(s) => {
            setAdding(false);
            setSecret(s);
          }}
        />
      )}
    </Card>
  );
}

function WebhookForm({
  projectId,
  events,
  webhook,
  onClose,
  onCreated,
}: {
  projectId: string;
  events: WebhookEvent[];
  webhook?: Webhook;
  onClose: () => void;
  onCreated?: (secret: string) => void;
}) {
  const api = webhookApi(projectId);
  const create = useWebhookMutation(projectId, api.create);
  const update = useWebhookMutation(projectId, api.update);
  const [url, setUrl] = useState(webhook?.url ?? '');
  const [description, setDescription] = useState(webhook?.description ?? '');
  const [selected, setSelected] = useState<WebhookEvent[]>(webhook?.events ?? events);
  const mutation = webhook ? update : create;
  const fieldErrors = mutation.error instanceof ApiError ? mutation.error.fieldErrors : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = { url: url.trim(), description: description.trim() || null, events: selected };
    if (webhook) update.mutate({ id: webhook.id, ...body }, { onSuccess: onClose });
    else create.mutate(body, { onSuccess: (r) => onCreated?.(r.secret) });
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={webhook ? 'Edit webhook' : 'Add webhook'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="webhook-form" loading={mutation.isPending}>
            {webhook ? 'Save' : 'Add webhook'}
          </Button>
        </>
      }
    >
      <form id="webhook-form" noValidate onSubmit={submit} className="grid gap-4">
        {mutation.error && !fieldErrors && <Alert>{mutation.error.message}</Alert>}
        <TextField
          label="Payload URL"
          placeholder="https://example.com/hooks/api-guardian"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          error={fieldErrors?.url?.[0]}
        />
        <TextField
          label="Description (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          error={fieldErrors?.description?.[0]}
        />
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium text-slate-700 dark:text-slate-300">
            Events
          </legend>
          {events.map((ev) => (
            <Checkbox
              key={ev}
              label={ev}
              hint={EVENT_INFO[ev]}
              checked={selected.includes(ev)}
              onChange={(e) =>
                setSelected((s) => (e.target.checked ? [...s, ev] : s.filter((x) => x !== ev)))
              }
            />
          ))}
          {fieldErrors?.events?.[0] && (
            <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.events[0]}</p>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

function WebhookRow({
  projectId,
  webhook: w,
  readOnly,
  onSecret,
}: {
  projectId: string;
  webhook: Webhook;
  readOnly: boolean;
  onSecret: (secret: string) => void;
}) {
  const api = webhookApi(projectId);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const toggle = useWebhookMutation(projectId, api.update);
  const test = useWebhookMutation(projectId, api.test);
  const rotate = useWebhookMutation(projectId, api.rotate);
  const remove = useWebhookMutation(projectId, api.remove);
  const error = toggle.error ?? test.error ?? rotate.error;

  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button
          type="button"
          className="flex min-w-0 items-start gap-2 text-left"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? (
            <ChevronDown className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          ) : (
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          )}
          <span className="min-w-0">
            <span className="block truncate font-mono text-sm">{w.url}</span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              {w.description && <span>{w.description} ·</span>}
              {w.events.join(', ')}
              {!w.isActive && <Badge>Paused</Badge>}
              {w.lastDelivery && (
                <Badge tone={STATUS_TONE[w.lastDelivery.status]}>
                  Last: {STATUS_LABEL[w.lastDelivery.status]}
                  {w.lastDelivery.responseStatus ? ` (${w.lastDelivery.responseStatus})` : ''}
                </Badge>
              )}
            </span>
          </span>
        </button>
        {!readOnly && (
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              loading={test.isPending}
              onClick={() => test.mutate(w.id, { onSuccess: () => setOpen(true) })}
            >
              <Send className="h-4 w-4" aria-hidden />
              Send test
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={toggle.isPending}
              onClick={() => toggle.mutate({ id: w.id, isActive: !w.isActive })}
            >
              {w.isActive ? 'Pause' : 'Resume'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={rotate.isPending}
              onClick={() => rotate.mutate(w.id, { onSuccess: (r) => onSecret(r.secret) })}
            >
              Rotate secret
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </div>
        )}
      </div>
      {error && <Alert className="mt-2">{error.message}</Alert>}
      {open && <Deliveries projectId={projectId} webhookId={w.id} readOnly={readOnly} />}

      {editing && (
        <WebhookForm
          projectId={projectId}
          events={['version.created', 'comparison.breaking']}
          webhook={w}
          onClose={() => setEditing(false)}
        />
      )}
      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete webhook?"
        description={`${w.url} stops receiving events and its delivery log is deleted.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(w.id)}>
              Delete
            </Button>
          </>
        }
      >
        {remove.error ? <Alert>{remove.error.message}</Alert> : <span />}
      </Modal>
    </li>
  );
}

function Deliveries({
  projectId,
  webhookId,
  readOnly,
}: {
  projectId: string;
  webhookId: string;
  readOnly: boolean;
}) {
  const query = useWebhookDeliveries(projectId, webhookId, true);
  const redeliver = useWebhookMutation(projectId, webhookApi(projectId).redeliver);
  const [shown, setShown] = useState<string | null>(null);

  if (query.isPending) return <Spinner className="mt-3" />;
  if (query.error) return <Alert className="mt-3">{query.error.message}</Alert>;
  if (query.data.length === 0) {
    return (
      <p className="mt-3 pl-6 text-sm text-slate-500 dark:text-slate-400">
        No deliveries yet. Send a test to try the endpoint.
      </p>
    );
  }
  return (
    <div className="mt-3 overflow-x-auto pl-6">
      <table className="w-full text-sm" aria-label="Recent deliveries">
        <thead className="text-left text-xs text-slate-500 dark:text-slate-400">
          <tr>
            <th className="py-1 pr-3 font-medium">Event</th>
            <th className="py-1 pr-3 font-medium">Status</th>
            <th className="py-1 pr-3 font-medium">Attempts</th>
            <th className="py-1 pr-3 font-medium">Created</th>
            <th className="py-1 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {query.data.map((d) => (
            <tr key={d.id} className="align-top">
              <td className="py-1.5 pr-3 font-mono text-xs">{d.event}</td>
              <td className="py-1.5 pr-3">
                <Badge tone={STATUS_TONE[d.status]}>
                  {STATUS_LABEL[d.status]}
                  {d.responseStatus ? ` (${d.responseStatus})` : ''}
                </Badge>
                {d.error && (
                  <div className="mt-1 max-w-xs text-xs text-red-600 dark:text-red-400">
                    {d.error}
                  </div>
                )}
                {d.status === 'PENDING' && d.nextAttemptAt && (
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Next try {formatDateTime(d.nextAttemptAt)}
                  </div>
                )}
                {shown === d.id && (
                  <pre className="mt-2 max-h-48 max-w-lg overflow-auto rounded bg-slate-100 p-2 text-xs dark:bg-slate-800">
                    {JSON.stringify(d.payload, null, 2)}
                    {d.responseBody ? `\n\nResponse:\n${d.responseBody}` : ''}
                  </pre>
                )}
              </td>
              <td className="py-1.5 pr-3">{d.attempts}</td>
              <td className="whitespace-nowrap py-1.5 pr-3">{formatDateTime(d.createdAt)}</td>
              <td className="whitespace-nowrap py-1.5 text-right">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setShown(shown === d.id ? null : d.id)}
                >
                  {shown === d.id ? 'Hide' : 'Details'}
                </Button>
                {!readOnly && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={redeliver.isPending && redeliver.variables === d.id}
                    onClick={() => redeliver.mutate(d.id)}
                  >
                    Redeliver
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {redeliver.error && <Alert className="mt-2">{redeliver.error.message}</Alert>}
    </div>
  );
}
