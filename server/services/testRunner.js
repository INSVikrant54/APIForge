import { executeHttpRequest } from './httpExecutor.js';
import { evaluateTestAssertions } from './assertionEngine.js';
import { clampConcurrency, clampDelayMs } from '../utils/depthConfig.js';

const DEFAULT_TIMEOUT_MS = 6000;

function resolveTestUrl(testUrl, targetBaseUrl, localPort) {
  const path = testUrl || '/api/demo/orders';
  if (path.startsWith('http://') || path.startsWith('https://')) return path;
  if (path.startsWith('/api/demo/')) return `http://127.0.0.1:${localPort}${path}`;
  if (targetBaseUrl) {
    return `${targetBaseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
  }
  return `http://127.0.0.1:${localPort}${path}`;
}

/** Sleep for `ms`, resolving early if `signal` aborts. */
function abortableSleep(ms, signal) {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Deterministically execute a suite of API tests with optional bounded
 * concurrency, pacing delay, live progress callbacks, and cancellation.
 *
 * This is shared by the HTTP route and the CLI so both paths produce identical
 * verdicts. `execute` is injectable for focused tests.
 */
export async function runTestSuite({
  tests = [],
  targetBaseUrl = '',
  timeoutMs = DEFAULT_TIMEOUT_MS,
  localPort = process.env.PORT || 5000,
  execute = executeHttpRequest,
  concurrency = 1,
  delayMs = 0,
  onProgress = null,
  signal = null
} = {}) {
  if (!Array.isArray(tests) || tests.length === 0) {
    throw new TypeError('No tests provided to execute');
  }

  const parsedTimeout = Number(timeoutMs);
  const boundedTimeoutMs = Number.isFinite(parsedTimeout)
    ? Math.min(Math.max(Math.round(parsedTimeout), 1000), 30000)
    : DEFAULT_TIMEOUT_MS;
  const boundedConcurrency = clampConcurrency(concurrency);
  const boundedDelayMs = clampDelayMs(delayMs);
  const emit = typeof onProgress === 'function' ? onProgress : () => {};

  const suiteStartTime = performance.now();
  const results = new Array(tests.length);
  const executableIndices = [];
  const summary = {
    total: tests.length,
    passed: 0,
    failed: 0,
    errors: 0,
    skipped: 0,
    needsReview: 0,
    durationMs: 0
  };

  for (let i = 0; i < tests.length; i += 1) {
    const test = tests[i];
    if (test.selected === false) {
      summary.skipped++;
      results[i] = {
        id: test.id,
        name: test.name,
        category: test.category,
        severity: test.severity,
        status: 'SKIPPED',
        message: 'Test was deselected by developer',
        durationMs: 0
      };
      continue;
    }

    if (test.requiresReview && !test.confirmed) {
      summary.needsReview++;
      results[i] = {
        id: test.id,
        name: test.name,
        category: test.category,
        severity: test.severity,
        status: 'NEEDS REVIEW',
        message: 'Expected behavior must be confirmed by developer before execution',
        durationMs: 0
      };
      continue;
    }

    executableIndices.push(i);
  }

  const executableCount = executableIndices.length;
  emit({
    type: 'start',
    total: tests.length,
    executableCount,
    concurrency: boundedConcurrency,
    delayMs: boundedDelayMs
  });

  let nextCursor = 0;
  let completed = 0;

  // Bounded worker pool: single-threaded JS guarantees atomic cursor increments.
  async function worker() {
    while (nextCursor < executableCount && !signal?.aborted) {
      const cursor = nextCursor++;
      const testIndex = executableIndices[cursor];
      const test = tests[testIndex];

      emit({
        type: 'test_start',
        id: test.id,
        name: test.name,
        category: test.category,
        index: testIndex,
        total: executableCount
      });

      const reqConfig = test.request || {};
      const testUrl = resolveTestUrl(reqConfig.path, targetBaseUrl, localPort);
      const actual = await execute({
        method: reqConfig.method || 'POST',
        targetUrl: testUrl,
        headers: reqConfig.headers || {},
        body: reqConfig.body,
        timeoutMs: boundedTimeoutMs,
        localPort,
        signal
      });

      let resultEntry;
      if (actual.isExecutionError) {
        summary.errors++;
        resultEntry = {
          id: test.id,
          name: test.name,
          category: test.category,
          severity: test.severity,
          status: 'ERROR',
          error: actual.error,
          durationMs: actual.durationMs,
          curl: actual.curl,
          request: reqConfig,
          actual: {
            status: 0,
            error: actual.error
          }
        };
      } else {
        const evalResult = evaluateTestAssertions(actual, test.expected, reqConfig);
        const testStatus = evalResult.passed ? 'PASS' : 'FAIL';
        if (testStatus === 'PASS') summary.passed++;
        else summary.failed++;

        resultEntry = {
          id: test.id,
          name: test.name,
          category: test.category,
          severity: test.severity,
          description: test.description,
          rationale: test.rationale,
          status: testStatus,
          durationMs: actual.durationMs,
          curl: actual.curl,
          request: reqConfig,
          actual: {
            status: actual.status,
            statusText: actual.statusText,
            headers: actual.headers,
            body: actual.body
          },
          expected: test.expected,
          assertions: evalResult.assertions,
          failureReason: evalResult.primaryFailure
        };
      }

      results[testIndex] = resultEntry;
      completed += 1;
      const elapsedMs = Math.round(performance.now() - suiteStartTime);
      const etaMs = completed < executableCount
        ? Math.round((elapsedMs / completed) * (executableCount - completed))
        : 0;

      emit({
        type: 'test_done',
        id: test.id,
        name: test.name,
        category: test.category,
        status: resultEntry.status,
        durationMs: resultEntry.durationMs,
        completed,
        total: executableCount,
        passed: summary.passed,
        failed: summary.failed,
        errors: summary.errors,
        elapsedMs,
        etaMs,
        result: resultEntry
      });

      if (boundedDelayMs > 0 && nextCursor < executableCount && !signal?.aborted) {
        await abortableSleep(boundedDelayMs, signal);
      }
    }
  }

  const workerCount = Math.min(boundedConcurrency, executableCount);
  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  summary.durationMs = Math.round(performance.now() - suiteStartTime);
  const finalResults = results.filter((entry) => entry !== undefined);

  if (signal?.aborted) {
    summary.cancelled = Math.max(0, executableCount - completed);
    emit({
      type: 'cancelled',
      completed,
      total: executableCount,
      elapsedMs: summary.durationMs
    });
  }

  emit({
    type: 'complete',
    summary,
    results: finalResults
  });

  return {
    success: true,
    summary,
    results: finalResults
  };
}
