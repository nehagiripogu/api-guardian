import PDFDocument from 'pdfkit';
import type { ComparisonReport, ReportChange } from '../../engine/export';
import { CLASSIFICATIONS, SEVERITIES } from '../../engine/rules';

/**
 * Renders a comparison report as an A4 PDF. Uses pdfkit's built-in Helvetica/Courier, which only
 * cover Windows-1252, so text goes through `pdfText()` first.
 */

const INK = '#0f172a';
const MUTED = '#475569';
const RULE = '#e2e8f0';
const PANEL = '#f8fafc';
// Badge fills, chosen so white label text stays above 4.5:1 contrast.
const CLASS_STYLE: Record<ReportChange['classification'], { label: string; fill: string }> = {
  BREAKING: { label: 'BREAKING', fill: '#b91c1c' },
  POTENTIALLY_BREAKING: { label: 'POTENTIALLY BREAKING', fill: '#b45309' },
  NON_BREAKING: { label: 'NON-BREAKING', fill: '#047857' },
  DOCUMENTATION: { label: 'DOCUMENTATION', fill: '#475569' },
};
const VERDICT_TEXT: Record<ComparisonReport['verdict'], string> = {
  BREAKING: 'Breaking: existing clients will fail unless they are updated.',
  POTENTIALLY_BREAKING: 'Potentially breaking: some clients may be affected.',
  COMPATIBLE: 'Compatible: existing clients keep working.',
};

const REPLACEMENTS: [RegExp, string][] = [
  [/[\u2192\u27f6]/g, '->'],
  [/[\u2190\u27f5]/g, '<-'],
  [/[\u2264]/g, '<='],
  [/[\u2265]/g, '>='],
  [/[\u2018\u2019]/g, "'"],
  [/[\u201c\u201d]/g, '"'],
  [/[\u2013\u2014]/g, '-'],
  [/\u2026/g, '...'],
  [/\u00a0/g, ' '],
];

/** Characters the standard PDF fonts can draw (Latin-1 plus the WinAnsi extras); anything else becomes "?". */
export function pdfText(s: string): string {
  let out = s;
  for (const [re, to] of REPLACEMENTS) out = out.replace(re, to);
  // eslint-disable-next-line no-control-regex
  return out.replace(/[^\x09\x0a\x0d\x20-\x7e\xa1-\xff\u20ac]/gu, '?');
}

/** Deduction as shown in the breakdown: -4, or 0 when nothing was deducted (never -0). */
const minus = (n: number) => (n ? `-${n}` : '0');

/** Worst first; `index` keeps each change's number from the comparison and the CSV. */
const worstFirst = (a: ReportChange, b: ReportChange) =>
  CLASSIFICATIONS.indexOf(a.classification) - CLASSIFICATIONS.indexOf(b.classification) ||
  SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
  a.index - b.index;

const value = (v: unknown) =>
  v === undefined ? '' : typeof v === 'string' ? v : (JSON.stringify(v, null, 0) ?? '');

export interface PdfOptions {
  /** Deflate content streams (default true). Tests turn it off to search the text. */
  compress?: boolean;
}

export function renderReportPdf(
  report: ComparisonReport,
  options: PdfOptions = {},
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 56, bottom: 56, left: 50, right: 50 },
    bufferPages: true,
    compress: options.compress ?? true,
    info: {
      Title: pdfText(
        `API Guardian report: ${report.project.name} ${report.base.label} -> ${report.target.label}`,
      ),
      Author: 'API Guardian',
      Subject: 'API compatibility report',
      CreationDate: new Date(report.generatedAt),
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const ensure = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };
  const t = (s: string) => pdfText(s);

  const heading = (text: string) => {
    ensure(60);
    doc
      .moveDown(0.8)
      .font('Helvetica-Bold')
      .fontSize(13)
      .fillColor(INK)
      .text(t(text), left, doc.y, { width });
    doc.moveDown(0.3);
  };

  const badge = (c: ReportChange['classification'], x: number, y: number) => {
    const style = CLASS_STYLE[c];
    doc.font('Helvetica-Bold').fontSize(7);
    const w = doc.widthOfString(style.label) + 10;
    doc.roundedRect(x, y, w, 12, 3).fill(style.fill);
    doc.fillColor('#ffffff').text(style.label, x + 5, y + 3, { lineBreak: false });
    return w;
  };

  // ---- Title ----
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(MUTED)
    .text('API GUARDIAN COMPATIBILITY REPORT', { characterSpacing: 1 });
  doc.moveDown(0.3).font('Helvetica-Bold').fontSize(20).fillColor(INK).text(t(report.project.name));
  doc
    .font('Helvetica')
    .fontSize(12)
    .fillColor(INK)
    .text(t(`${report.base.label} -> ${report.target.label}`));
  doc
    .moveDown(0.2)
    .fontSize(8.5)
    .fillColor(MUTED)
    .text(
      t(
        `Generated ${report.generatedAt.replace('T', ' ').slice(0, 16)} UTC · engine ${report.engine.engineVersion}, ` +
          `rules ${report.engine.rulesVersion}, score ${report.engine.scoreVersion}`,
      ),
    );
  if (report.url)
    doc.fillColor('#1d4ed8').text(t(report.url), { link: report.url, underline: false });

  // ---- Summary panel ----
  doc.moveDown(0.8);
  const panelY = doc.y;
  doc.rect(left, panelY, width, 92).fill(PANEL);
  doc
    .font('Helvetica-Bold')
    .fontSize(34)
    .fillColor(INK)
    .text(String(report.score), left + 16, panelY + 14, { lineBreak: false });
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor(MUTED)
    .text('/100 compatibility', left + 16, panelY + 54);
  doc
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .fillColor(INK)
    .text(t(VERDICT_TEXT[report.verdict]), left + 150, panelY + 16, { width: width - 166 });
  const s = report.summary;
  const counts: [string, number][] = [
    ['Breaking', s.breaking],
    ['Potentially breaking', s.potentiallyBreaking],
    ['Non-breaking', s.nonBreaking],
    ['Documentation', s.documentation],
  ];
  const colW = (width - 166) / counts.length;
  counts.forEach(([label, n], i) => {
    const x = left + 150 + i * colW;
    doc
      .font('Helvetica-Bold')
      .fontSize(16)
      .fillColor(INK)
      .text(String(n), x, panelY + 46, { width: colW, lineBreak: false });
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor(MUTED)
      .text(label, x, panelY + 66, { width: colW - 4 });
  });
  doc.y = panelY + 100;
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor(MUTED)
    .text(
      `Endpoints: ${s.operationsAdded} added, ${s.operationsRemoved} removed, ${s.operationsChanged} changed; ` +
        `${s.apiWide} API-wide change${s.apiWide === 1 ? '' : 's'}.`,
      left,
      doc.y,
      { width },
    );

  // ---- Score breakdown ----
  heading('How the score was calculated');
  const b = report.scoreBreakdown;
  if (b.lines.length === 0) {
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(INK)
      .text('No changes deducted points.', { width });
  } else {
    const cols = [left, left + 230, left + 300, left + 380];
    const row = (cells: string[], bold = false) => {
      ensure(16);
      const y = doc.y;
      doc
        .font(bold ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(9)
        .fillColor(INK);
      cells.forEach((c, i) =>
        doc.text(c, cols[i]!, y, { width: i === 0 ? 220 : 70, lineBreak: false }),
      );
      doc.y = y + 14;
    };
    row(['Kind of change', 'Count', 'Each', 'Points'], true);
    doc
      .moveTo(left, doc.y - 2)
      .lineTo(left + width, doc.y - 2)
      .strokeColor(RULE)
      .stroke();
    for (const l of b.lines) {
      row([
        `${CLASS_STYLE[l.classification].label.toLowerCase()}, ${l.severity.toLowerCase()}`,
        String(l.count),
        minus(l.pointsEach),
        minus(l.points),
      ]);
    }
    row(['Total', '', '', minus(b.totalDeduction)], true);
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(
        `Score = 100 - total, ${b.clamped ? 'clamped to 0' : 'not clamped'}. Points per change = severity weight × classification factor; ` +
          'non-breaking and documentation changes cost nothing.',
        left,
        doc.y + 2,
        { width },
      );
  }

  // ---- Impact ----
  if (report.impact) {
    heading('Impact on consumers');
    const im = report.impact;
    doc.font('Helvetica').fontSize(9.5).fillColor(INK);
    if (im.consumersTotal === 0)
      doc.text('No consumers are registered for this project.', { width });
    else if (im.affected.length === 0)
      doc.text(`None of the ${im.consumersTotal} registered consumers are affected.`, { width });
    else {
      doc.text(`${im.affected.length} of ${im.consumersTotal} registered consumers are affected:`, {
        width,
      });
      doc.moveDown(0.3);
      for (const a of im.affected) {
        ensure(30);
        doc
          .font('Helvetica-Bold')
          .fontSize(9.5)
          .fillColor(INK)
          .text(t(`${a.name}`), left, doc.y, { continued: true })
          .font('Helvetica')
          .fillColor(MUTED)
          .text(
            t(
              `  ${a.risk === 'BREAKING' ? 'breaking' : 'potentially breaking'}, worst ${a.maxSeverity.toLowerCase()}: ` +
                `${a.breaking} breaking, ${a.potentiallyBreaking} potentially breaking change(s)` +
                (a.endpoints.length
                  ? ` on ${a.endpoints.slice(0, 6).join(', ')}${a.endpoints.length > 6 ? ', ...' : ''}`
                  : ''),
            ),
            { width },
          );
      }
    }
  }

  // ---- Changes ----
  heading(`Changes (${report.changes.length})`);
  if (report.changes.length === 0) {
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor(INK)
      .text('The two versions are equivalent.', { width });
  }
  for (const c of [...report.changes].sort(worstFirst)) {
    ensure(70);
    const y = doc.y;
    const w = badge(c.classification, left, y);
    doc
      .font('Helvetica-Bold')
      .fontSize(8)
      .fillColor(MUTED)
      .text(`${c.severity}${c.points ? `  -${c.points} pts` : ''}`, left + w + 6, y + 2.5, {
        lineBreak: false,
      });
    doc.y = y + 16;
    const endpoint = c.method ? `${c.method} ${c.path}` : 'API-wide';
    doc
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor(INK)
      .text(t(`${c.index}. ${endpoint}: ${c.message}`), left, doc.y, { width });
    doc
      .font('Courier')
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(t(c.location || '(document)'), { width });
    doc.font('Helvetica').fontSize(9).fillColor(INK).text(t(c.explanation), { width });
    if (c.classification === 'BREAKING' || c.classification === 'POTENTIALLY_BREAKING') {
      doc
        .font('Helvetica-Bold')
        .text('What to do: ', { continued: true, width })
        .font('Helvetica')
        .text(t(c.migration));
    }
    if (c.before !== undefined || c.after !== undefined) {
      const clip = (v: unknown) => {
        const s = value(v);
        return s.length > 300 ? `${s.slice(0, 300)}...` : s;
      };
      doc
        .font('Courier')
        .fontSize(7.5)
        .fillColor(MUTED)
        .text(t(`before: ${clip(c.before) || '-'}   after: ${clip(c.after) || '-'}`), { width });
    }
    doc.moveDown(0.3);
    doc
      .moveTo(left, doc.y)
      .lineTo(left + width, doc.y)
      .strokeColor(RULE)
      .stroke();
    doc.moveDown(0.5);
  }

  // ---- Provider alternatives ----
  const alternatives = report.migrationGuide.providerAlternatives;
  if (alternatives.length) {
    heading('How the API team could avoid these breaks');
    for (const a of alternatives) {
      ensure(30);
      doc
        .font('Helvetica-Bold')
        .fontSize(9)
        .fillColor(INK)
        .text(t(`${a.endpoint ?? 'API-wide'}: ${a.change}`), left, doc.y, { width });
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(t(a.suggestion), { width });
      doc.moveDown(0.4);
    }
  }

  // ---- Footer on every page ----
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const footerY = doc.page.height - 36;
    doc.page.margins.bottom = 0; // writing below the normal margin must not add a page
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(MUTED)
      .text(
        t(`${report.project.name} · ${report.base.label} -> ${report.target.label}`),
        left,
        footerY,
        {
          width: width / 2,
          lineBreak: false,
        },
      )
      .text(`Page ${i - range.start + 1} of ${range.count}`, left + width / 2, footerY, {
        width: width / 2,
        align: 'right',
        lineBreak: false,
      });
  }
  doc.end();
  return done;
}
