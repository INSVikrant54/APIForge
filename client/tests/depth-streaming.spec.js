import { test, expect } from '@playwright/test';

const BASE_URL = process.env.APIFORGE_URL || 'http://localhost:5173';

test('depth selector and advanced runner controls are configurable', async ({ page }) => {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Test my API' }).click();

  // Auto is the default depth.
  await expect(page.getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/Targets are caps — simple APIs/)).toBeVisible();

  await page.getByRole('radio', { name: 'Deep' }).click();
  await expect(page.getByRole('radio', { name: 'Deep' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/~35–42 structured edge cases/)).toBeVisible();

  await page.getByText('Advanced runner controls').click();
  const concurrency = page.getByLabel('Concurrency');
  const delay = page.getByLabel('Pacing delay ms');
  await expect(concurrency).toHaveValue('1');
  await expect(delay).toHaveValue('0');
  await concurrency.fill('3');
  await delay.fill('250');
  await expect(concurrency).toHaveValue('3');
  await expect(delay).toHaveValue('250');
});

test('suite groups by category with filters and bulk confirm visible', async ({ page }) => {
  const suite = {
    suiteName: 'Grouped Review Suite',
    summary: 'Crafted suite for grouping assertions',
    tests: [
      {
        id: 't-1', name: 'Happy path checkout', category: 'happy_path', severity: 'high',
        description: 'Valid order succeeds', rationale: 'Baseline',
        request: { method: 'POST', path: '/api/demo/orders', headers: {}, body: { productId: 101 } },
        expected: { statusCodes: [201], description: 'Created' },
        requiresReview: false, confirmed: true
      },
      {
        id: 't-2', name: 'Quantity must be positive', category: 'business_rule', severity: 'medium',
        description: 'Zero quantity rejected', rationale: 'Business rule',
        request: { method: 'POST', path: '/api/demo/orders', headers: {}, body: { quantity: 0 } },
        expected: { statusCodes: [400], description: 'Bad request' },
        requiresReview: true, confirmed: false
      },
      {
        id: 't-3', name: 'Price bounds enforced', category: 'business_rule', severity: 'low',
        description: 'Negative price rejected', rationale: 'Business rule',
        request: { method: 'POST', path: '/api/demo/orders', headers: {}, body: { unitPrice: -1 } },
        expected: { statusCodes: [400], description: 'Bad request' },
        requiresReview: true, confirmed: false
      },
      {
        id: 't-4', name: 'Missing product id', category: 'missing_field', severity: 'high',
        description: 'Required field absent', rationale: 'Validation',
        request: { method: 'POST', path: '/api/demo/orders', headers: {}, body: {} },
        expected: { statusCodes: [400], description: 'Bad request' },
        requiresReview: false, confirmed: true
      }
    ]
  };

  // A JSON (non-streamed) response also exercises the client's clean fallback.
  await page.route('**/api/analyze*', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: suite })
    });
  });

  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Test my API' }).click();
  await page.getByLabel('Target Endpoint URL').fill('/api/demo/orders');
  await page.getByRole('button', { name: /Generate Test Plan/ }).click();
  await expect(page.getByText('Grouped Review Suite')).toBeVisible();

  // Category groups render with counts.
  const businessGroup = page.locator('.category-group', { hasText: 'Business rule' });
  await expect(businessGroup).toContainText('2 tests');
  await expect(page.getByText('Quantity must be positive')).toBeVisible();

  // Collapsing a group hides its cards.
  await page.locator('.category-group-head', { hasText: 'Missing field' }).click();
  await expect(page.getByText('Missing product id')).toBeHidden();

  // Severity filter narrows the visible groups.
  await page.getByLabel('Filter tests by severity').selectOption('high');
  await expect(page.getByText('Quantity must be positive')).toBeHidden();
  await expect(page.getByText('Happy path checkout')).toBeVisible();
  await page.getByLabel('Filter tests by severity').selectOption('all');

  // Needs review pill isolates the unconfirmed tests, then bulk-confirm clears them.
  const filters = page.locator('.suite-filters');
  await filters.getByRole('button', { name: 'Needs review' }).click();
  await expect(page.getByText('Happy path checkout')).toBeHidden();
  await expect(page.getByText('Quantity must be positive')).toBeVisible();
  await expect(page.getByText('Price bounds enforced')).toBeVisible();

  await page.getByRole('button', { name: 'Confirm visible' }).click();
  await expect(page.getByText('No tests match this filter.')).toBeVisible();

  await filters.getByRole('button', { name: 'All' }).click();
  const reviewCard = page.locator('.test-card', { hasText: 'Quantity must be positive' });
  await reviewCard.getByRole('button', { name: /Expand details for Quantity must be positive/ }).click();
  await expect(reviewCard.getByRole('button', { name: 'Confirmed' })).toBeVisible();
});

test('generation banner shows chunk progress and elapsed time for the demo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Run the demo' }).click();

  const banner = page.locator('.live-progress-banner');
  await expect(banner).toBeVisible({ timeout: 30000 });
  await expect(banner).toContainText('Generation complete');
  await expect(banner).toContainText(/Chunk 1\/1/);
  await expect(banner).toContainText(/elapsed \d+\.\ds/);

  await banner.getByRole('button', { name: 'Dismiss progress' }).click();
  await expect(banner).toBeHidden();
});

test('execution banner shows progress and ETA, and Cancel stops the run', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Run the demo' }).click();
  await expect(page.getByRole('button', { name: /Run \d+ tests/ })).toBeVisible({ timeout: 30000 });

  // Pace the run so the live banner has time to be observed.
  await page.getByText('Advanced runner controls').click();
  await page.getByLabel('Pacing delay ms').fill('700');

  await page.getByRole('button', { name: /Run \d+ tests/ }).click();

  const banner = page.locator('.live-progress-banner[data-mode="execution"]');
  await expect(banner).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole('progressbar', { name: 'Test run progress' })).toBeVisible();
  await expect(banner).toContainText(/ETA (--|\d)/);
  // After the first test completes the server provides a real ETA estimate.
  await expect(banner).toContainText(/ETA \d/, { timeout: 15000 });

  await banner.getByRole('button', { name: 'Cancel' }).click();
  await expect(banner).toBeHidden({ timeout: 15000 });
});
