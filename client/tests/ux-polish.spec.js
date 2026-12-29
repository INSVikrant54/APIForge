import { test, expect } from '@playwright/test';

const BASE_URL = process.env.APIFORGE_URL || 'http://localhost:5173';

test('HTTP method and test depth radiogroups support roving tabindex and arrow keys', async ({ page }) => {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Test my API' }).click();

  const methodGroup = page.getByRole('radiogroup', { name: 'HTTP Method' });
  const postRadio = methodGroup.getByRole('radio', { name: 'POST' });
  const putRadio = methodGroup.getByRole('radio', { name: 'PUT' });
  const getRadio = methodGroup.getByRole('radio', { name: 'GET' });

  await expect(postRadio).toHaveAttribute('aria-checked', 'true');
  await expect(postRadio).toHaveAttribute('tabindex', '0');
  await expect(getRadio).toHaveAttribute('tabindex', '-1');

  await postRadio.focus();
  await page.keyboard.press('ArrowRight');
  await expect(putRadio).toBeFocused();
  await expect(putRadio).toHaveAttribute('aria-checked', 'true');
  await expect(putRadio).toHaveAttribute('tabindex', '0');
  await expect(postRadio).toHaveAttribute('tabindex', '-1');

  await page.keyboard.press('Home');
  await expect(getRadio).toBeFocused();
  await expect(getRadio).toHaveAttribute('aria-checked', 'true');

  const depthGroup = page.getByRole('radiogroup', { name: 'Test depth' });
  const autoRadio = depthGroup.getByRole('radio', { name: 'Auto' });
  const quickRadio = depthGroup.getByRole('radio', { name: 'Quick' });
  const deepRadio = depthGroup.getByRole('radio', { name: 'Deep' });

  await expect(autoRadio).toHaveAttribute('tabindex', '0');
  await expect(deepRadio).toHaveAttribute('tabindex', '-1');

  await autoRadio.focus();
  await page.keyboard.press('ArrowRight');
  await expect(quickRadio).toBeFocused();
  await expect(quickRadio).toHaveAttribute('aria-checked', 'true');

  await page.keyboard.press('End');
  await expect(deepRadio).toBeFocused();
  await expect(deepRadio).toHaveAttribute('aria-checked', 'true');
});

test('suite renders coverageNote and warning, runs failed only, and guards empty failure export', async ({ page }) => {
  const suite = {
    suiteName: 'Notice & Rerun Suite',
    summary: 'Exercises notices, rerun failed, and empty export guard',
    coverageNote: 'Endpoint has limited input surface; returned 2 meaningful tests without padding.',
    warning: 'Chunk 2/2 failed; showing partial results.',
    tests: [
      {
        id: 'u-1', name: 'Valid order succeeds', category: 'happy_path', severity: 'high',
        description: 'Valid order', rationale: 'Baseline',
        request: { method: 'POST', path: '/api/demo/orders', headers: {}, body: { productId: 101, quantity: 2, unitPrice: 500 } },
        expected: { statusCodes: [201], description: 'Created' },
        requiresReview: false, confirmed: true
      },
      {
        id: 'u-2', name: 'Reject negative quantity', category: 'business_rule', severity: 'high',
        description: 'Negative qty fails', rationale: 'Invariant',
        request: { method: 'POST', path: '/api/demo/orders', headers: {}, body: { productId: 101, quantity: -1, unitPrice: 500 } },
        expected: { statusCodes: [400], description: 'Bad request' },
        requiresReview: false, confirmed: true
      }
    ]
  };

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

  await expect(page.getByText(suite.coverageNote)).toBeVisible();
  await expect(page.getByText(suite.warning)).toBeVisible();

  // Mock an all-pass run first to test the empty-export guard.
  await page.route('**/api/run-tests*', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        summary: { total: 2, passed: 2, failed: 0, errors: 0, skipped: 0, needsReview: 0 },
        results: [
          { id: 'u-1', status: 'PASS', durationMs: 12, actual: { status: 201, body: {} }, curl: 'curl /1' },
          { id: 'u-2', status: 'PASS', durationMs: 14, actual: { status: 400, body: {} }, curl: 'curl /2' }
        ]
      })
    });
  });

  await page.getByRole('button', { name: /Run 2 tests/ }).click();
  await expect(page.getByText('2 passed', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Export' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Export Verified Failures Only').check();
  await expect(dialog.getByText(/No verified failures matched this run/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Copy Code/ })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: /Download/ })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close export dialog' }).click();

  // Now simulate one failure and confirm "Run failed only (1)" appears and sends only that test.
  await page.unroute('**/api/run-tests*');
  const seenTestIds = [];
  await page.route('**/api/run-tests*', async (route) => {
    const body = route.request().postDataJSON();
    seenTestIds.push((body.tests || []).map(t => t.id));
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        summary: { total: body.tests.length, passed: 0, failed: body.tests.length, errors: 0, skipped: 0, needsReview: 0 },
        results: body.tests.map(t => ({
          id: t.id,
          status: t.id === 'u-2' ? 'FAIL' : 'PASS',
          durationMs: 11,
          actual: { status: 201, body: {} },
          failureReason: 'Expected 400',
          curl: 'curl /fail'
        }))
      })
    });
  });

  await page.getByRole('button', { name: /Run 2 tests/ }).click();
  const runFailedBtn = page.getByRole('button', { name: 'Run failed only (1)' });
  await expect(runFailedBtn).toBeVisible();
  await runFailedBtn.click();
  await expect.poll(() => seenTestIds.length).toBe(2);
  expect(seenTestIds[1]).toEqual(['u-2']);
});

test('persists selected depth across reload and shows assertion diff in failure modal', async ({ page }) => {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Test my API' }).click();

  const deepRadio = page.getByRole('radiogroup', { name: 'Test depth' }).getByRole('radio', { name: 'Deep' });
  await deepRadio.click();
  await expect(deepRadio).toHaveAttribute('aria-checked', 'true');

  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Test my API' }).click();
  await expect(
    page.getByRole('radiogroup', { name: 'Test depth' }).getByRole('radio', { name: 'Deep' })
  ).toHaveAttribute('aria-checked', 'true');

  const suite = {
    suiteName: 'Assertion Diff Suite',
    summary: 'Verifies expected vs actual table',
    tests: [
      {
        id: 'd-1', name: 'Rejects zero quantity', category: 'boundary', severity: 'high',
        description: 'Zero qty', rationale: 'Boundary',
        request: { method: 'POST', path: '/api/demo/orders', headers: {}, body: { quantity: 0 } },
        expected: { statusCodes: [400], description: 'Bad Request' },
        requiresReview: false, confirmed: true
      }
    ]
  };

  await page.route('**/api/analyze*', async (route) => {
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, data: suite }) });
  });
  await page.route('**/api/run-tests*', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        success: true,
        summary: { total: 1, passed: 0, failed: 1, errors: 0, skipped: 0, needsReview: 0, durationMs: 12 },
        results: [{
          id: 'd-1', name: 'Rejects zero quantity', category: 'boundary', severity: 'high',
          status: 'FAIL', durationMs: 12,
          request: suite.tests[0].request,
          expected: suite.tests[0].expected,
          actual: { status: 201, statusText: 'Created', body: { order: { quantity: 0 } } },
          failureReason: 'Expected HTTP 400, but received 201',
          curl: "curl -X 'POST' '/api/demo/orders'",
          assertions: [
            { id: 'a-1', target: 'status', description: 'HTTP status check', expected: 400, actual: 201, passed: false },
            { id: 'a-2', target: 'body.order.quantity', description: 'Echoed quantity', expected: 0, actual: 0, passed: true }
          ]
        }]
      })
    });
  });

  await page.getByLabel('Target Endpoint URL').fill('/api/demo/orders');
  await page.getByRole('button', { name: 'Generate Test Plan' }).click();
  await page.getByRole('button', { name: /Run 1 test/ }).click();
  await page.getByRole('button', { name: /Inspect failure: Rejects zero quantity/ }).click();

  const diffRegion = page.getByRole('region', { name: 'Failure inspector' }).getByLabel('Assertion expected versus actual diff');
  await expect(diffRegion).toBeVisible();
  await expect(diffRegion.getByText('HTTP status check')).toBeVisible();
  await expect(diffRegion.getByText('400')).toBeVisible();
  await expect(diffRegion.getByText('201')).toBeVisible();
  await expect(diffRegion.getByText('PASS')).toBeVisible();
  await expect(diffRegion.getByText('FAIL')).toBeVisible();
});
