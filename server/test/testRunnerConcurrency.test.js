import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runTestSuite } from '../services/testRunner.js';

function makeTest(idx, overrides = {}) {
  return {
    id: `t-${idx}`,
    name: `Test ${idx}`,
    category: 'happy_path',
    severity: 'medium',
    request: { method: 'GET', path: `/api/demo/items/${idx}` },
    expected: { statusCodes: [200] },
    ...overrides
  };
}

describe('runTestSuite - concurrency, pacing, progress & abort', () => {
  it('bounds in-flight requests to concurrency and preserves suite order', async () => {
    let active = 0;
    let peak = 0;
    const events = [];

    const execute = async ({ targetUrl }) => {
      active += 1;
      peak = Math.max(peak, active);
      // Reverse completion times to prove final results still match original order
      const match = targetUrl.match(/items\/(\d+)$/);
      const idx = match ? Number(match[1]) : 1;
      await new Promise((resolve) => setTimeout(resolve, (6 - idx) * 10));
      active -= 1;
      return {
        success: true,
        isExecutionError: false,
        status: 200,
        statusText: 'OK',
        headers: {},
        body: { idx },
        durationMs: 5,
        curl: `curl ${targetUrl}`
      };
    };

    const tests = [1, 2, 3, 4, 5].map((n) => makeTest(n));
    const report = await runTestSuite({
      tests,
      concurrency: 2,
      execute,
      onProgress: (evt) => events.push(evt)
    });

    assert.equal(peak, 2);
    assert.deepEqual(report.results.map((r) => r.id), ['t-1', 't-2', 't-3', 't-4', 't-5']);
    assert.equal(report.summary.passed, 5);
    assert.equal(events[0].type, 'start');
    assert.equal(events[0].concurrency, 2);
    assert.equal(events.filter((e) => e.type === 'test_done').length, 5);
    const firstDone = events.find((e) => e.type === 'test_done');
    assert.equal(typeof firstDone.etaMs, 'number');
    assert.equal(events[events.length - 1].type, 'complete');
  });

  it('clamps concurrency to [1, 5] and respects delayMs pacing', async () => {
    let startedAt = 0;
    const timestamps = [];
    const execute = async () => {
      timestamps.push(performance.now() - startedAt);
      return {
        success: true,
        isExecutionError: false,
        status: 200,
        statusText: 'OK',
        headers: {},
        body: {},
        durationMs: 1,
        curl: 'curl test'
      };
    };

    startedAt = performance.now();
    await runTestSuite({
      tests: [makeTest(1), makeTest(2), makeTest(3)],
      concurrency: 0,
      delayMs: 35,
      execute
    });

    assert.ok(timestamps[1] - timestamps[0] >= 25);
    assert.ok(timestamps[2] - timestamps[1] >= 25);
  });

  it('stops pending work cleanly when AbortSignal fires', async () => {
    const controller = new AbortController();
    const events = [];
    let calls = 0;

    const execute = async () => {
      calls += 1;
      if (calls === 1) controller.abort();
      return {
        success: true,
        isExecutionError: false,
        status: 200,
        statusText: 'OK',
        headers: {},
        body: {},
        durationMs: 1,
        curl: 'curl test'
      };
    };

    const report = await runTestSuite({
      tests: [makeTest(1), makeTest(2), makeTest(3)],
      concurrency: 1,
      signal: controller.signal,
      execute,
      onProgress: (evt) => events.push(evt)
    });

    assert.equal(calls, 1);
    assert.equal(report.results.length, 1);
    assert.equal(report.summary.cancelled, 2);
    assert.ok(events.some((e) => e.type === 'cancelled'));
  });

  it('propagates AbortSignal into execute so slow in-flight requests abort immediately', async () => {
    const controller = new AbortController();
    let receivedSignal = null;
    const start = performance.now();

    const execute = async ({ signal }) => {
      receivedSignal = signal;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          resolve({
            success: true,
            isExecutionError: false,
            status: 200,
            statusText: 'OK',
            headers: {},
            body: {},
            durationMs: 5000,
            curl: 'curl slow'
          });
        }, 5000);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve({
            success: false,
            isExecutionError: true,
            error: 'Request cancelled',
            status: 0,
            durationMs: 50,
            curl: 'curl slow'
          });
        }, { once: true });
      });
    };

    setTimeout(() => controller.abort(), 50);
    const report = await runTestSuite({
      tests: [makeTest(1), makeTest(2)],
      concurrency: 1,
      signal: controller.signal,
      execute
    });

    const elapsed = performance.now() - start;
    assert.equal(receivedSignal, controller.signal);
    assert.ok(elapsed < 1500, `Expected immediate cancellation, got ${elapsed}ms`);
    assert.equal(report.summary.errors, 1);
    assert.equal(report.summary.cancelled, 1);
    assert.match(report.results[0].error, /cancelled/i);
  });
});
