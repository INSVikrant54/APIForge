import express from 'express';
import { generateTestPlan, formatAiError, isRateLimitError, parseRetryAfterMs } from '../services/gemmaService.js';
import { DEPTH_PROFILES, clampMaxTests } from '../utils/depthConfig.js';

const router = express.Router();
const VALID_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const VALID_DEPTHS = Object.keys(DEPTH_PROFILES);

function wantsNdjsonStream(req) {
  if (req.query?.stream === '1') return true;
  const accept = String(req.headers?.accept || '');
  return accept.includes('application/x-ndjson');
}

function writeNdjson(res, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`${JSON.stringify(payload)}\n`);
}

// POST /api/analyze - Generates structured edge-case test suite using Gemma 4
router.post('/', async (req, res) => {
  const {
    method = 'POST',
    path = '/api/demo/orders',
    headers = {},
    body = null,
    expectedStatus = 200,
    sampleResponse = null,
    businessRules = '',
    useOfflineDemo = false,
    model = null,
    expectedStatusCodes = null,
    expectedStatusReviewRequired = false,
    depth = 'quick',
    maxTests = undefined
  } = req.body || {};

  const customApiKey = req.headers['x-gemini-api-key'] || null;

  // Validate method
  if (!VALID_METHODS.includes(String(method).toUpperCase())) {
    return res.status(400).json({ error: `Invalid HTTP method: ${method}. Supported: ${VALID_METHODS.join(', ')}` });
  }

  // Validate path
  if (!path || typeof path !== 'string' || path.trim() === '') {
    return res.status(400).json({ error: 'Endpoint path or URL is required' });
  }

  // Validate depth
  const normalizedDepth = typeof depth === 'string' ? depth.trim().toLowerCase() : 'quick';
  if (!VALID_DEPTHS.includes(normalizedDepth)) {
    return res.status(400).json({ error: `Invalid depth: ${depth}. Supported: ${VALID_DEPTHS.join(', ')}` });
  }

  const resolvedMaxTests = maxTests !== undefined && maxTests !== null && maxTests !== ''
    ? clampMaxTests(maxTests)
    : undefined;

  const planInput = {
    method: String(method).toUpperCase(),
    path: path.trim(),
    headers,
    body,
    expectedStatus: Number(expectedStatus) || 200,
    sampleResponse,
    businessRules: typeof businessRules === 'string' ? businessRules.trim() : '',
    useOfflineDemo: Boolean(useOfflineDemo),
    customApiKey,
    customModel: model,
    // Forwarded as-is; the service normalizes integer HTTP codes 100-599,
    // drops invalid entries and caps the list at 10.
    expectedStatusCodes: Array.isArray(expectedStatusCodes) ? expectedStatusCodes : null,
    expectedStatusReviewRequired: expectedStatusReviewRequired === true,
    depth: normalizedDepth,
    maxTests: resolvedMaxTests
  };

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
      await generateTestPlan(planInput, {
        signal: abortController.signal,
        onProgress: (event) => writeNdjson(res, event)
      });
    } catch (err) {
      if (err?.name !== 'AbortError') {
        console.error('Analyze stream error:', err);
        const safeError = `Failed to generate test plan — ${formatAiError(err)}`;
        writeNdjson(res, {
          type: 'error',
          error: safeError
        });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
    return;
  }

  try {
    const testSuite = await generateTestPlan(planInput);
    res.json({
      success: true,
      data: testSuite
    });
  } catch (err) {
    console.error('Analyze route error:', err);
    const isQuota = isRateLimitError(err);
    const retryAfterMs = isQuota ? parseRetryAfterMs(err) : null;
    if (isQuota && retryAfterMs !== null) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
    }
    res.status(isQuota ? 429 : 500).json({
      success: false,
      error: `Failed to generate test plan — ${formatAiError(err)}`
    });
  }
});

export default router;
