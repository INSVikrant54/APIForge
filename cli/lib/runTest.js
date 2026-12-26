/**
 * Single bridge between the CLI and the shared deterministic runner.
 * `execute` is injectable so focused tests can avoid all network access.
 */

import { runTestSuite } from '../../server/services/testRunner.js';
import { resolveSuiteTests, substituteTargetBaseUrl } from './variables.js';

export async function runTest({
  tests = [],
  targetBaseUrl = '',
  variables = {},
  timeoutMs,
  localPort,
  concurrency,
  delayMs,
  execute
} = {}) {
  const resolvedTests = resolveSuiteTests(tests, variables);
  const resolvedBaseUrl = substituteTargetBaseUrl(targetBaseUrl, variables);

  const options = {
    tests: resolvedTests,
    targetBaseUrl: resolvedBaseUrl
  };
  if (timeoutMs !== undefined) options.timeoutMs = timeoutMs;
  if (localPort !== undefined) options.localPort = localPort;
  // Bounded runner pacing: forwarded verbatim; the shared runner clamps
  // concurrency to [1, 5] and delayMs to [0, 5000] and defaults to 1 / 0.
  if (concurrency !== undefined) options.concurrency = concurrency;
  if (delayMs !== undefined) options.delayMs = delayMs;
  // The server executor sets `redirect: 'manual'`; redirects are never followed.
  if (execute !== undefined) options.execute = execute;

  return runTestSuite(options);
}
