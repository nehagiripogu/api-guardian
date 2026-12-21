import clsx from 'clsx';
import { CheckCircle2, FileUp, Loader2, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { canAct } from '@/api/projects';
import {
  specKind,
  useUploadVersion,
  useValidateSpec,
  type SpecIssue,
  type ValidationSummary,
} from '@/api/versions';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { TextField } from '@/components/ui/Field';
import { TextAreaField } from '@/components/ui/TextArea';
import { useProjectContext } from '@/features/projects/project-context';
import { SpecIssues } from './SpecIssues';

const MAX_BYTES = 5 * 1024 * 1024;
type Mode = 'file' | 'paste';

type Check =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'valid'; summary: ValidationSummary }
  | { state: 'invalid'; message: string; issues: SpecIssue[] };

export function UploadVersionPage() {
  const { project } = useProjectContext();
  const navigate = useNavigate();
  const validate = useValidateSpec(project.id);
  const upload = useUploadVersion(project.id);

  const [mode, setMode] = useState<Mode>('file');
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [check, setCheck] = useState<Check>({ state: 'idle' });
  const [label, setLabel] = useState('');
  // Once the user types a label, stop replacing it with the suggestion.
  const labelEdited = useRef(false);
  const [notes, setNotes] = useState('');
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const runId = useRef(0);

  // Validate on the server whenever the document changes (debounced for typing/pasting).
  useEffect(() => {
    if (!content.trim()) {
      setCheck({ state: 'idle' });
      return;
    }
    const id = ++runId.current;
    setCheck({ state: 'checking' });
    const timer = setTimeout(
      () => {
        validate.mutate(content, {
          onSuccess: (summary) => {
            if (id !== runId.current) return;
            setCheck({ state: 'valid', summary });
            if (!labelEdited.current) setLabel(summary.suggestedLabel);
          },
          onError: (e) => {
            if (id !== runId.current) return;
            const issues =
              e instanceof ApiError
                ? ((e.details as { issues?: SpecIssue[] } | undefined)?.issues ?? [])
                : [];
            setCheck({ state: 'invalid', message: e.message, issues });
          },
        });
      },
      mode === 'paste' ? 500 : 0,
    );
    return () => clearTimeout(timer);
    // `validate` is a new object every render; only the content should trigger a check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);

  if (!canAct(project.role, 'MAINTAINER') || project.archivedAt)
    return <Navigate to=".." replace />;

  const readFile = async (file: File) => {
    upload.reset();
    if (file.size > MAX_BYTES) {
      setFileName(file.name);
      setContent('');
      setCheck({ state: 'invalid', message: 'The file is larger than 5 MB', issues: [] });
      return;
    }
    setFileName(file.name);
    try {
      setContent(await readAsText(file));
    } catch {
      setCheck({ state: 'invalid', message: 'The file could not be read', issues: [] });
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) void readFile(file);
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setContent('');
    setFileName(null);
    upload.reset();
  };

  const canSubmit =
    check.state === 'valid' && !check.summary.duplicateOf && label.trim().length > 0;

  const submit = async () => {
    const res = await upload.mutateAsync({
      content,
      label: label.trim(),
      notes: notes.trim() || undefined,
    });
    navigate(`../${res.version.id}`, { relative: 'path', state: { warnings: res.warnings } });
  };

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        <CardHeader
          title="Upload a version"
          description="OpenAPI 3.0, 3.1 or Swagger 2.0, as JSON or YAML (up to 5 MB)."
        />
        <CardBody className="space-y-4">
          <div
            role="tablist"
            aria-label="Source"
            className="inline-flex rounded-lg bg-slate-100 p-1 text-sm dark:bg-slate-800"
          >
            {(['file', 'paste'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={clsx(
                  'rounded-md px-3 py-1.5 font-medium transition',
                  mode === m
                    ? 'bg-white shadow-sm dark:bg-slate-900'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white',
                )}
              >
                {m === 'file' ? 'Upload file' : 'Paste'}
              </button>
            ))}
          </div>

          {mode === 'file' ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={clsx(
                'flex flex-col items-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition',
                dragging
                  ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20'
                  : 'border-slate-300 dark:border-slate-700',
              )}
            >
              <FileUp className="h-8 w-8 text-slate-400" aria-hidden />
              <p className="mt-3 text-sm">
                {fileName ? (
                  <span className="font-medium">{fileName}</span>
                ) : (
                  <>Drag a spec file here, or choose one</>
                )}
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => fileInput.current?.click()}
              >
                {fileName ? 'Choose another file' : 'Choose file'}
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
                className="sr-only"
                aria-label="Spec file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void readFile(file);
                  e.target.value = '';
                }}
              />
            </div>
          ) : (
            <TextAreaField
              label="Spec document"
              rows={16}
              spellCheck={false}
              inputClassName="font-mono"
              placeholder={'openapi: 3.0.3\ninfo:\n  title: My API\n  version: 1.0.0\npaths: {}'}
              value={content}
              onChange={(e) => {
                upload.reset();
                setContent(e.target.value);
              }}
            />
          )}

          <CheckResult check={check} projectId={project.id} />
        </CardBody>
      </Card>

      <Card className="h-fit lg:col-span-2">
        <CardHeader title="Version details" />
        <CardBody className="space-y-4">
          <TextField
            label="Label"
            hint="Defaults to the spec's info.version. Must be unique in this project."
            value={label}
            maxLength={100}
            onChange={(e) => {
              setLabel(e.target.value);
              labelEdited.current = true;
            }}
            error={
              upload.error instanceof ApiError && upload.error.code === 'LABEL_TAKEN'
                ? upload.error.message
                : undefined
            }
          />
          <TextAreaField
            label="Notes"
            hint="Optional: what changed, ticket links…"
            rows={4}
            maxLength={5000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          {upload.error &&
            !(upload.error instanceof ApiError && upload.error.code === 'LABEL_TAKEN') && (
              <Alert>{upload.error.message}</Alert>
            )}
          <div className="flex gap-2">
            <Button onClick={submit} disabled={!canSubmit} loading={upload.isPending}>
              Save version
            </Button>
            <Link
              to=".."
              relative="path"
              className="inline-flex items-center rounded-lg px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </Link>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsText(file);
  });
}

function CheckResult({ check, projectId }: { check: Check; projectId: string }) {
  if (check.state === 'idle') return null;
  if (check.state === 'checking') {
    return (
      <p
        className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400"
        role="status"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Checking the document…
      </p>
    );
  }
  if (check.state === 'invalid')
    return <SpecIssues message={check.message} issues={check.issues} />;

  const { summary } = check;
  return (
    <div className="space-y-3">
      <div
        className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm dark:border-emerald-900/60 dark:bg-emerald-950/40"
        role="status"
      >
        <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4" aria-hidden /> Valid {specKind(summary.specVersion)}{' '}
          document
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
          <Fact label="Title" value={summary.title} />
          <Fact label="info.version" value={summary.apiVersion || '—'} />
          <Fact label="Format" value={summary.format} />
          <Fact label="Endpoints" value={String(summary.endpointCount)} />
        </dl>
      </div>
      {summary.duplicateOf && (
        <div
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
        >
          This document is identical to version{' '}
          <Link
            className="font-medium underline"
            to={`/projects/${projectId}/versions/${summary.duplicateOf.id}`}
          >
            {summary.duplicateOf.label}
          </Link>
          , so there is nothing new to save.
        </div>
      )}
      {summary.warnings.map((w) => (
        <p key={w} className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {w}
        </p>
      ))}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-emerald-700/80 dark:text-emerald-400/80">{label}</dt>
      <dd className="truncate font-medium text-slate-800 dark:text-slate-100" title={value}>
        {value}
      </dd>
    </div>
  );
}
