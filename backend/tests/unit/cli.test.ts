import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run, type Io } from '../../src/cli';

const fixtures = join(__dirname, '../fixtures/diff');
const v1 = join(fixtures, 'orders-v1.yaml');
const v2 = join(fixtures, 'orders-v2.yaml');

function io(env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const value: Io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env };
  return { io: value, out: () => out.join(''), err: () => err.join('') };
}

describe('api-guardian CLI', () => {
  it('diffs two local files and fails on breaking changes by default', async () => {
    const t = io();
    expect(await run(['diff', v1, v2], t.io)).toBe(1);
    expect(t.out()).toContain('API Guardian: 1.0.0 → 2.0.0');
    expect(t.out()).toContain('Verdict: breaking · score 0/100');
    expect(t.out()).toMatch(
      /\[BREAKING\/CRITICAL\] POST \/orders: Required property "currency" added\n {6}→ Include the field "currency"/,
    );
    expect(t.err()).toContain('failing because the change is breaking (--fail-on breaking)');
  });

  it('respects --fail-on and passes compatible changes', async () => {
    expect(await run(['diff', v1, v2, '--fail-on', 'none'], io().io)).toBe(0);
    expect(await run(['diff', v2, v2], io().io)).toBe(0);
    expect(await run(['diff', v2, v2, '--fail-on', 'potentially-breaking'], io().io)).toBe(0);
  });

  it('prints JSON or Markdown and writes the Markdown report to a file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ag-cli-'));
    const file = join(dir, 'report.md');
    const json = io();
    await run(['diff', v1, v2, '--format', 'json', '--output', file, '--fail-on', 'none'], json.io);
    const parsed = JSON.parse(json.out());
    expect(parsed).toMatchObject({ verdict: 'BREAKING', score: 0, summary: { breaking: 8 } });
    expect(parsed.changes).toHaveLength(22);
    expect(readFileSync(file, 'utf8')).toBe(parsed.markdown);

    const md = io();
    await run(['diff', v1, v2, '--format', 'markdown'], md.io);
    expect(md.out()).toContain('| **0/100** | 8 | 8 | 5 | 1 |');
  });

  it('reports usage and spec errors with exit code 2', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ag-cli-'));
    const bad = join(dir, 'bad.yaml');
    writeFileSync(bad, 'openapi: 3.0.0\ninfo: {}\n');
    for (const args of [
      [],
      ['diff', v1],
      ['nope'],
      ['diff', v1, v2, '--format', 'xml'],
      ['diff', v1, join(dir, 'missing.yaml')],
      ['--bogus'],
    ]) {
      const t = io();
      expect([args, await run(args, t.io)]).toEqual([args, 2]);
      expect(t.err()).not.toBe('');
    }
    const t = io();
    expect(await run(['diff', v1, bad], t.io)).toBe(2);
    expect(t.err()).toMatch(/bad\.yaml is not a valid OpenAPI document:\n {2}- /);
    expect(await run(['check', v2], io().io)).toBe(2); // no server or key
    const help = io();
    expect(await run(['--help'], help.io)).toBe(0);
    expect(help.out()).toContain('Usage:');
  });
});
