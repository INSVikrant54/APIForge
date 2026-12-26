import express from 'express';
import { runTestSuite } from '../services/testRunner.js';
import { applyAuthToTests, authVariableNames, normalizeAuth } from '../utils/authResolver.js';
import {
  getSecretValues,
  getVariableValues,
  normalizeEnvironment,
  normalizeVariables,
  redactSecrets,
  substituteBaseUrl,
  substituteTests
} from '../utils/environmentResolver.js';

const router = express.Router();

function wantsNdjsonStream(req) {
  if (req.query?.stream === '1') return true;
  const accept = String(req.headers?.accept || '');
  return accept.includes('application/x-ndjson');
}

function writeNdjson(res, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`${JSON.stringify(payload)}\n`);
}

// POST /api/run-tests - Deterministic test execution engine
router.post('/', async (req, res) => {
  const {
    targetBaseUrl = '',
    tests = [],
    timeoutMs = 6000,
    concurrency = 1,
    delayMs = 0,
    environment = null,
    variables = null,
    secretVariableNames = [],
    auth = null
  } = req.body || {};

  if (!Array.isArray(tests) || tests.length === 0) {
    return res.status(400).json({ error: 'No tests provided to execute' });
  }

  // A named environment uses the same resolver as the CLI and client. The
  // legacy `variables` payload is still accepted. Substitution happens
  // before execution, so the SSRF guard sees the actual target URL.
  const env = environment && typeof environment === 'object' && !Array.isArray(environment)
    ? normalizeEnvironment(environment.name || 'selected', environment)
    : null;
  const records = env ? env.variables : normalizeVariables(variables);
  const values = getVariableValues(records);
  const authConfig = normalizeAuth(auth);
  // Credential variables are redacted even when they are not flagged secret,
  // because auth values are sensitive by definition.
  const secretValues = getSecretValues(records, [
    ...(Array.isArray(secretVariableNames) ? secretVariableNames : []),
    ...authVariableNames(authConfig)
  ]);
  const resolvedTests = applyAuthToTests(substituteTests(tests, values), authConfig, values);
  const resolvedBaseUrl = substituteBaseUrl(
    env && env.targetBaseUrl ? env.targetBaseUrl : targetBaseUrl,
    values
  );

  if (wantsNdjsonStream(req)) {
    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) abortController.abort();
    });

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    try {
      await runTestSuite({
        tests: resolvedTests,
        targetBaseUrl: resolvedBaseUrl,
        timeoutMs,
        concurrency,
        delayMs,
        signal: abortController.signal,
        // Redact every streamed event before it leaves the server.
        onProgress: (event) => writeNdjson(res, redactSecrets(event, secretValues))
      });
    } catch (error) {
      writeNdjson(res, redactSecrets({
        type: 'error',
        error: error.message || 'Unable to run tests'
      }, secretValues));
    } finally {
      if (!res.writableEnded) res.end();
    }
    return;
  }

  try {
    const report = await runTestSuite({
      tests: resolvedTests,
      targetBaseUrl: resolvedBaseUrl,
      timeoutMs,
      concurrency,
      delayMs
    });
    res.json(redactSecrets(report, secretValues));
  } catch (error) {
    res.status(400).json({ error: error.message || 'Unable to run tests' });
  }
});

export default router;
