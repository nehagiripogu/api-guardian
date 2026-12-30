import { expect, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { BACKEND_DIR } from './env';

/** Real before/after specs from the backend's engine fixtures (8 breaking changes between them). */
export const ORDERS_V1 = resolve(BACKEND_DIR, 'tests/fixtures/diff/orders-v1.yaml');
export const ORDERS_V2 = resolve(BACKEND_DIR, 'tests/fixtures/diff/orders-v2.yaml');

// Throwaway accounts that exist only in the E2E database, which is recreated on every run.
export const PASSWORD = 'e2e-Password-1';
export const OWNER = { name: 'Erin Owner', email: 'owner@e2e.test' };
export const OUTSIDER = { name: 'Oscar Outsider', email: 'outsider@e2e.test' };

export async function register(page: Page, who: { name: string; email: string }) {
  await page.goto('/register');
  await page.getByLabel('Full name').fill(who.name);
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirm password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/$/);
}

export async function signIn(page: Page, who: { email: string }) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

export async function uploadVersion(page: Page, file: string, expectedLabel: string) {
  await page.getByRole('link', { name: 'Versions', exact: true }).click();
  await page
    .getByRole('link', { name: /Upload (first )?version/ })
    .first()
    .click();
  await page.getByLabel('Spec file').setInputFiles(file);
  // The form validates on the server and suggests info.version as the label.
  await expect(page.getByLabel('Label')).toHaveValue(expectedLabel);
  await page.getByRole('button', { name: 'Save version' }).click();
  await expect(page.getByRole('heading', { name: expectedLabel })).toBeVisible();
}
