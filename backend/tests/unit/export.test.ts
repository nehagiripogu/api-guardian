import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { diffSpecs } from '../../src/engine/diff';
import {
  buildComparisonReport,
  csvCell,
  CSV_COLUMNS,
  reportFileBase,
  reportToCsv,
} from '../../src/engine/export';
import { analyzeImpact } from '../../src/engine/impact';
import { loadSpec } from '../../src/engine/normalize';
import { classify, summarizeClassified } from '../../src/engine/rules';
import { pointsFor, scoreChanges } from '../../src/engine/score';
import { pdfText, renderReportPdf } from '../../src/modules/reports/pdf';

const fixture = (name: string) => readFileSync(join(__dirname, '../fixtures/diff', name), 'utf8');

async function sampleReport(baseFile = 'orders-v1.yaml', targetFile = 'orders-v2.yaml') {
  const a = await loadSpec(fixture(baseFile));
  const b = await loadSpec(fixture(targetFile));
  const changes = diffSpecs(a.normalized, b.normalized).map(classify);
  const score = scoreChanges(changes);
  return buildComparisonReport({
    project: { name: 'Orders', slug: 'orders' },
    base: {
      label: '1.0.0',
      title: a.title,
      specVersion: a.specVersion,
      createdAt: '2026-12-01T10:00:00Z',
    },
    target: {
      label: '2.0.0',
      title: b.title,
      specVersion: b.specVersion,
      createdAt: '2026-12-02T10:00:00Z',
    },
    engineVersion: '1.0.0',
    rulesVersion: '1.1.0',
    scoreVersion: '1.0.0',
    score: score.score,
    scoreBreakdown: score,
    summary: {
      ...summarizeClassified(changes),
      apiWide: 2,
      operationsAdded: 1,
      operationsRemoved: 1,
      operationsChanged: 4,
    },
    changes: changes.map((c) => ({ ...c, points: pointsFor(c) })),
    impact: analyzeImpact(changes, [
      {
        id: 'c1',
        name: 'Mobile app',
        dependencies: [{ method: 'GET', pathPattern: '/orders/{id}' }],
      },
    ]),
    url: 'http://localhost:5173/projects/p1/compare?base=a&target=b',
    now: new Date('2026-12-21T12:00:00Z'),
  });
}

/** Splits CSV text into rows of cells (handles quoted commas, quotes and newlines). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i++;
    } else cell += ch;
  }
  return rows;
}

describe('comparison report', () => {
  it('carries everything the compare page shows', async () => {
    const r = await sampleReport();
    expect(r).toMatchObject({
      reportFormat: '1',
      generatedAt: '2026-12-21T12:00:00.000Z',
      verdict: 'BREAKING',
      score: 0,
      base: { label: '1.0.0', specVersion: '3.0.3', createdAt: '2026-12-01T10:00:00.000Z' },
      summary: { breaking: 8, potentiallyBreaking: 8, nonBreaking: 5, documentation: 1 },
      impact: { consumersTotal: 1, affected: [{ name: 'Mobile app' }] },
    });
    expect(r.changes).toHaveLength(22);
    expect(r.changes.map((c) => c.index)).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
    expect(
      r.changes.find((c) => c.ruleId === 'request.schema.property.added.required'),
    ).toMatchObject({
      method: 'POST',
      path: '/orders',
      classification: 'BREAKING',
      points: 30,
    });
    expect(r.migrationGuide.required.length).toBeGreaterThan(0);
    expect(reportFileBase(r)).toBe('orders_1.0.0-to-2.0.0');
    expect(reportFileBase({ ...r, base: { ...r.base, label: '../v 1' } })).toBe(
      'orders__v_1-to-2.0.0',
    );
  });

  it('writes CSV that spreadsheets read safely', async () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, "b"')).toBe('"a, ""b"""');
    expect(csvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(0)).toBe('0');
    expect(csvCell({ type: 'string' })).toBe('"{""type"":""string""}"');
    for (const evil of ['=HYPERLINK("http://x")', '+1', '-2+3', '@SUM(A1)', '\tx']) {
      expect(csvCell(evil).replace(/^"/, '')).toMatch(/^'/);
    }

    const r = await sampleReport();
    const csv = reportToCsv(r);
    expect(csv.startsWith('\uFEFF#,Classification,Severity,Points,')).toBe(true);
    const rows = parseCsv(csv.slice(1));
    expect(rows[0]).toEqual([...CSV_COLUMNS]);
    expect(rows).toHaveLength(23);
    expect(rows.every((row) => row.length === CSV_COLUMNS.length)).toBe(true);
    const currency = rows.find((row) => row[7] === 'request.schema.property.added.required')!;
    expect(currency.slice(1, 6)).toEqual(['BREAKING', 'CRITICAL', '30', 'POST', '/orders']);
    expect(currency[10]).toContain('Include the field "currency"');
  });

  it('keeps PDF text within what the standard fonts can draw', () => {
    expect(pdfText('1.0.0 → 2.0.0 “quoted” – ok…')).toBe('1.0.0 -> 2.0.0 "quoted" - ok...');
    expect(pdfText('café € ×')).toBe('café € ×');
    expect(pdfText('注文 API 🚀')).toBe('?? API ?');
  });

  it('renders a multi-page PDF with summary, breakdown, impact and every change', async () => {
    const r = await sampleReport();
    const pdf = await renderReportPdf(r, { compress: false });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const raw = pdf.toString('latin1');
    // pdfkit writes each text run as a hex string; decode them to search the content.
    const text = [...raw.matchAll(/<([0-9a-f]+)> ?-?\d*/g)]
      .map((m) => Buffer.from(m[1]!, 'hex').toString('latin1'))
      .join('');
    for (const expected of [
      'Orders',
      '1.0.0 -> 2.0.0',
      'Breaking: existing clients will fail',
      'How the score was calculated',
      'Mobile app',
      'POST /orders: Required property "currency" added',
      'What to do:',
      'How the API team could avoid these breaks',
    ]) {
      expect(text.replace(/\s+/g, ' ')).toContain(expected);
    }
    const pages = Number(/\/Type \/Pages\s*\/Count (\d+)/.exec(raw)?.[1]);
    expect(pages).toBeGreaterThan(1);
    expect(text).toContain(`Page ${pages} of ${pages}`);

    const compressed = await renderReportPdf(r);
    expect(compressed.length).toBeLessThan(pdf.length);
  });

  it('renders a report without changes or consumers', async () => {
    const r = await sampleReport('orders-v1.yaml', 'orders-v1.yaml');
    expect(r).toMatchObject({ verdict: 'COMPATIBLE', score: 100, changes: [] });
    expect(reportToCsv(r).split('\r\n')).toHaveLength(2);
    const pdf = await renderReportPdf({ ...r, impact: null }, { compress: false });
    expect(pdf.toString('latin1')).toContain('/Count 1');
  });
});
