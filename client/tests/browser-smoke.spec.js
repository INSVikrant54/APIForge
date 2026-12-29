import { test, expect } from '@playwright/test';

const BASE_URL = process.env.APIFORGE_URL || 'http://localhost:5173';

test('demo run exposes durations and opens failure details', async ({ page }) => {
  page.on('console', message => console.log(`BROWSER CONSOLE ${message.type()}: ${message.text()}`));
  page.on('pageerror', error => console.log(`PAGE ERROR: ${error.message}`));
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: /find out how your api really behaves/i })).toBeVisible();

  await page.getByRole('button', { name: 'Run the demo' }).click();
  await expect(page.getByRole('button', { name: /run .*tests/i })).toBeVisible({ timeout: 30000 });

  await page.getByRole('button', { name: /run .*tests/i }).click();
  await expect(page.getByRole('button', { name: /inspect failure/i }).first()).toBeVisible({ timeout: 30000 });

  const inspectButton = page.getByRole('button', { name: /^Inspect failure:/i }).first();
  await inspectButton.click();
  await page.waitForTimeout(300);
  const inspector = page.getByRole('region', { name: 'Failure inspector' });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByText('RESPONSE TIME')).toBeVisible();
  await expect(inspector.getByText(/ms$/).first()).toBeVisible();

  await page.screenshot({ path: 'test-results/dark-failure-inspector.png', fullPage: true });
  await inspector.getByRole('button', { name: 'Open failure inspector in dialog' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: /close/i }).click();

  await page.getByRole('switch', { name: /switch to light theme/i }).click();
  await page.screenshot({ path: 'test-results/light-demo.png', fullPage: true });
});

test('mobile start screen remains usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await expect(page.getByRole('button', { name: 'Run the demo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Test my API' })).toBeVisible();
  await page.screenshot({ path: 'test-results/mobile-start.png', fullPage: true });
});
