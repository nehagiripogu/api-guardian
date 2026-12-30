import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { ORDERS_V1, ORDERS_V2, OUTSIDER, OWNER, register, signIn, uploadVersion } from './helpers';

test.describe.configure({ mode: 'serial' });

let projectUrl = '';

test('register, create a project, upload two versions and see the breaking changes', async ({
  page,
}) => {
  await register(page, OWNER);
  // The first account on a fresh install is the platform admin.
  await expect(page.getByRole('link', { name: 'Audit log' })).toBeVisible();

  await page.getByRole('link', { name: 'Projects', exact: true }).click();
  await page.getByRole('button', { name: 'New project' }).first().click();
  await page.getByLabel('Name').fill('Orders');
  await page.getByLabel('Description').fill('Order management API');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { name: 'Orders' })).toBeVisible();
  projectUrl = new URL(page.url()).pathname;

  await uploadVersion(page, ORDERS_V1, '1.0.0');
  await uploadVersion(page, ORDERS_V2, '2.0.0');

  // Compare defaults to previous → latest.
  await page.getByRole('link', { name: 'Compare', exact: true }).click();
  await expect(page.getByLabel('From (base)')).toHaveValue(/.+/);
  const filter = page.getByRole('group', { name: 'Show changes by classification' });
  await expect(filter.getByRole('button', { name: /Breaking\s*8/ })).toBeVisible();
  await expect(page.getByText('New required query parameter "customerId"')).toBeVisible();
  await expect(page.getByText('Authentication is now required: apiKey')).toBeVisible();
});

test('download the comparison as PDF and CSV', async ({ page }, testInfo) => {
  await signIn(page, OWNER);
  await page.goto(`${projectUrl}/compare`);

  const [pdf] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download PDF report' }).click(),
  ]);
  expect(pdf.suggestedFilename()).toBe('api-guardian_orders_1.0.0-to-2.0.0.pdf');
  const pdfPath = testInfo.outputPath(pdf.suggestedFilename());
  await pdf.saveAs(pdfPath);
  expect(readFileSync(pdfPath).subarray(0, 5).toString()).toBe('%PDF-');

  const [csv] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download CSV report' }).click(),
  ]);
  expect(csv.suggestedFilename()).toBe('api-guardian_orders_1.0.0-to-2.0.0.csv');
  const csvPath = testInfo.outputPath(csv.suggestedFilename());
  await csv.saveAs(csvPath);
  const rows = readFileSync(csvPath, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim()
    .split('\r\n');
  expect(rows[0]).toMatch(/^#,Classification,Severity,/);
  expect(rows.filter((r) => r.includes(',BREAKING,'))).toHaveLength(8);
});

test('another user cannot see the project and is not an admin', async ({ page }) => {
  await register(page, OUTSIDER);
  await expect(page.getByRole('link', { name: 'Audit log' })).toHaveCount(0);
  await page.goto(projectUrl);
  await expect(page.getByText(/not found/i).first()).toBeVisible();
});
