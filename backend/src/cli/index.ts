#!/usr/bin/env node
/**
 * api-guardian CLI.
 *
 *   api-guardian diff <base> <target>    compare two local spec files (no server needed)
 *   api-guardian check <spec> --server … compare a spec with the project's versions on a server
 *
 * Exit codes: 0 passed, 1 the --fail-on threshold was reached, 2 usage or runtime error.
 * Only engine modules are imported here (no database), so the CLI runs anywhere Node does.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { SpecError } from '../engine/errors';
import { loadSpec } from '../engine/normalize';
import { buildCheckReport, shouldFail, type FailOn, type Verdict } from '../engine/report';

const HELP = `Usage:
  api-guardian diff <base-spec> <target-spec> [options]
  api-guardian check <spec> --server <url> [--api-key <key>] [options]

Commands:
  diff     Compare two OpenAPI/Swagger files locally.
  check    Compare a spec with a project on an API Guardian server (API key from
           --api-key or the API_GUARDIAN_API_KEY environment variable).

Options:
  --format <text|markdown|json>   Output format (default: text)
  --fail-on <breaking|potentially-breaking|none>
                                  When to exit with code 1 (default: breaking)
  --output <file>                 Also write the Markdown report to this file
  --base <label>                  check: version to compare with (default: latest)
  --upload                        check: store the spec as a new version
  --label <label>                 check: label for the uploaded version
  --ref <sha>                     check: commit the spec came from
  -h, --help                      Show this help`;

export interface Io {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  env: Record<string, string | undefined>;
}

const defaultIo: Io = {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  env: process.env,
};

class UsageError extends Error {}

/** The parts of the server's /api/ci/check response the CLI uses. */
interface CheckResponse {
  verdict: Result['verdict'];
  score: number | null;
  base: { label: string } | null;
  target: { label: string };
  summary: Result['summary'];
  changes: Result['changes'];
  markdown: string;
  impact: { affected: { name: string }[] } | null;
  upload: { status: 'created' | 'duplicate'; version: { label: string }; url?: string } | null;
  error?: { message?: string; details?: { issues?: { message: string }[] } };
}

interface Result {
  verdict: Verdict | 'NO_BASELINE';
  score: number | null;
  base: string | null;
  target: string;
  summary: {
    breaking: number;
    potentiallyBreaking: number;
    nonBreaking: number;
    documentation: number;
  } | null;
  changes: {
    classification: string;
    severity: string;
    endpoint: string | null;
    message: string;
    migration: string;
  }[];
  markdown: string;
  extra?: string[];
}

function asText(r: Result): string {
  if (r.verdict === 'NO_BASELINE')
    return `${r.markdown.replace(/^#+ /gm, '')}\n${(r.extra ?? []).join('\n')}\n`;
  const s = r.summary!;
  const lines = [
    `API Guardian: ${r.base} → ${r.target}`,
    `Verdict: ${r.verdict.replace('_', ' ').toLowerCase()} · score ${r.score}/100`,
    `Changes: ${s.breaking} breaking, ${s.potentiallyBreaking} potentially breaking, ${s.nonBreaking} non-breaking, ${s.documentation} documentation`,
  ];
  const risky = r.changes.filter(
    (c) => c.classification === 'BREAKING' || c.classification === 'POTENTIALLY_BREAKING',
  );
  if (risky.length) lines.push('');
  for (const c of risky) {
    const tag = c.classification === 'BREAKING' ? 'BREAKING' : 'POTENTIAL';
    lines.push(
      `  [${tag}/${c.severity}] ${c.endpoint ?? 'API-wide'}: ${c.message}`,
      `      → ${c.migration}`,
    );
  }
  if (r.extra?.length) lines.push('', ...r.extra);
  return lines.join('\n') + '\n';
}

async function readSpec(path: string) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    throw new UsageError(`Cannot read ${path}`);
  }
}

async function load(path: string) {
  try {
    return await loadSpec(await readSpec(path));
  } catch (e) {
    if (e instanceof SpecError) {
      const issues = e.issues
        .slice(0, 5)
        .map((i) => `  - ${i.message}${i.path ? ` (${i.path})` : ''}`);
      throw new Error(`${path} is not a valid OpenAPI document:\n${issues.join('\n')}`);
    }
    throw e;
  }
}

async function diff(files: string[]): Promise<Result> {
  if (files.length !== 2) throw new UsageError('diff needs two files: <base-spec> <target-spec>');
  const [base, target] = await Promise.all(files.map(load));
  const label = (spec: typeof base, file: string) => spec!.apiVersion || file;
  const report = buildCheckReport({
    base: { label: label(base, files[0]!), spec: base!.normalized },
    target: { label: label(target, files[1]!), spec: target!.normalized },
  });
  return { ...report, base: report.base, target: report.target };
}

async function check(
  files: string[],
  v: Record<string, string | boolean | undefined>,
  io: Io,
): Promise<Result> {
  if (files.length !== 1) throw new UsageError('check needs one file: <spec>');
  const server = (v.server as string | undefined) ?? io.env.API_GUARDIAN_SERVER;
  const apiKey = (v['api-key'] as string | undefined) ?? io.env.API_GUARDIAN_API_KEY;
  if (!server) throw new UsageError('check needs --server <url> (or API_GUARDIAN_SERVER)');
  if (!apiKey) throw new UsageError('check needs --api-key <key> (or API_GUARDIAN_API_KEY)');

  const res = await fetch(`${server.replace(/\/$/, '')}/api/ci/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      content: await readSpec(files[0]!),
      base: v.base,
      upload: Boolean(v.upload),
      label: v.label,
      sourceRef: v.ref,
    }),
  });
  const body = (await res.json().catch(() => null)) as CheckResponse | null;
  if (!res.ok || !body) {
    const err = body?.error;
    const issues = err?.details?.issues?.slice(0, 5).map((i) => `  - ${i.message}`) ?? [];
    throw new Error(
      [`Server responded ${res.status}: ${err?.message ?? res.statusText}`, ...issues].join('\n'),
    );
  }
  const extra: string[] = [];
  if (body.upload?.status === 'created')
    extra.push(`Uploaded as version ${body.upload.version.label}: ${body.upload.url}`);
  if (body.upload?.status === 'duplicate')
    extra.push(`Not uploaded: identical to version ${body.upload.version.label}`);
  if (body.impact?.affected?.length) {
    extra.push(`Affected consumers: ${body.impact.affected.map((a) => a.name).join(', ')}`);
  }
  return {
    verdict: body.verdict,
    score: body.score,
    base: body.base?.label ?? null,
    target: body.target.label,
    summary: body.summary,
    changes: body.changes,
    markdown: body.markdown,
    extra,
  };
}

/** Runs the CLI and returns its exit code (exported for tests). */
export async function run(argv: string[], io: Io = defaultIo): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        format: { type: 'string', default: 'text' },
        'fail-on': { type: 'string', default: 'breaking' },
        output: { type: 'string' },
        server: { type: 'string' },
        'api-key': { type: 'string' },
        base: { type: 'string' },
        upload: { type: 'boolean', default: false },
        label: { type: 'string' },
        ref: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (e) {
    io.stderr(`${(e as Error).message}\n\n${HELP}\n`);
    return 2;
  }
  const { values: v, positionals } = parsed;
  const [command, ...files] = positionals;
  if (v.help || !command) {
    (v.help ? io.stdout : io.stderr)(`${HELP}\n`);
    return v.help ? 0 : 2;
  }
  try {
    const format = v.format as string;
    const failOn = v['fail-on'] as FailOn;
    if (!['text', 'markdown', 'json'].includes(format))
      throw new UsageError(`Unknown --format ${format}`);
    if (!['breaking', 'potentially-breaking', 'none'].includes(failOn))
      throw new UsageError(`Unknown --fail-on ${failOn}`);

    let result: Result;
    if (command === 'diff') result = await diff(files);
    else if (command === 'check') result = await check(files, v, io);
    else throw new UsageError(`Unknown command "${command}"`);

    if (v.output) await writeFile(v.output, result.markdown, 'utf8');
    if (format === 'json') {
      const json: Partial<Result> = { ...result };
      delete json.extra;
      io.stdout(`${JSON.stringify(json, null, 2)}\n`);
    } else if (format === 'markdown') io.stdout(result.markdown);
    else io.stdout(asText(result));

    const failed = result.verdict !== 'NO_BASELINE' && shouldFail(result.verdict, failOn);
    if (failed)
      io.stderr(
        `api-guardian: failing because the change is ${result.verdict.replace('_', ' ').toLowerCase()} (--fail-on ${failOn})\n`,
      );
    return failed ? 1 : 0;
  } catch (e) {
    io.stderr(
      `api-guardian: ${(e as Error).message}\n${e instanceof UsageError ? `\n${HELP}\n` : ''}`,
    );
    return 2;
  }
}

if (require.main === module) {
  void run(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
