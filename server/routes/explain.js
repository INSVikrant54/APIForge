import express from 'express';
import { explainFailure, formatAiError, isRateLimitError, parseRetryAfterMs } from '../services/gemmaService.js';

const router = express.Router();

// POST /api/explain-failure - Generates AI failure diagnosis & fix recommendation
router.post('/', async (req, res) => {
  const { test, actual, failedAssertion, businessRules, model } = req.body || {};
  const customApiKey = req.headers['x-gemini-api-key'] || null;

  if (!test || !actual) {
    return res.status(400).json({ error: 'test and actual response details are required' });
  }

  try {
    const diagnosis = await explainFailure({
      test,
      actual,
      failedAssertion,
      businessRules,
      customApiKey,
      customModel: model
    });

    res.json({
      success: true,
      data: diagnosis
    });
  } catch (err) {
    console.error('Explain failure error:', err);
    const isQuota = isRateLimitError(err);
    const retryAfterMs = isQuota ? parseRetryAfterMs(err) : null;
    if (isQuota && retryAfterMs !== null) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil(retryAfterMs / 1000))));
    }
    res.status(isQuota ? 429 : 500).json({
      success: false,
      error: `Failed to diagnose failure — ${formatAiError(err)}`
    });
  }
});

export default router;
