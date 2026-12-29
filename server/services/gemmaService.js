import { GoogleGenAI } from '@google/genai';
import {
  validateAndNormalizeTestPlan,
  normalizeExpectedStatusCodes,
  SUCCESS_STATUS_REVIEW_DESCRIPTION
} from '../utils/schemaValidator.js';
import { resolveDepthPlan } from '../utils/depthConfig.js';
import { dedupeAndPrioritizeTests } from '../utils/testDedupe.js';
import { getOfflineDemoPlan } from './offlineDemoPlan.js';

const ALL_CATEGORIES = [
  'happy_path',
  'missing_field',
  'type_validation',
  'boundary',
  'business_rule',
  'malformed_input',
  'inconsistent_data'
];

/**
 * Partition categories into bounded sequential chunks for a depth plan.
 * Quick and small-auto plans always stay a single call to avoid multiplying
 * 503/timeout risk.
 */
export function buildChunkPlans(depthPlan) {
  const chunkCount = Math.max(1, Math.min(depthPlan.maxChunks || 6, depthPlan.chunkCount || 1));
  if (chunkCount <= 1 || depthPlan.tier === 'quick') {
    return [{
      categories: [...ALL_CATEGORIES],
      targetMin: depthPlan.targetMin,
      targetMax: depthPlan.targetMax
    }];
  }

  let groups;
  if (chunkCount === 2) {
    groups = [
      ['happy_path', 'missing_field', 'type_validation'],
      ['boundary', 'business_rule', 'malformed_input', 'inconsistent_data']
    ];
  } else if (chunkCount === 3) {
    groups = [
      ['happy_path', 'missing_field', 'type_validation'],
      ['boundary', 'business_rule'],
      ['malformed_input', 'inconsistent_data']
    ];
  } else {
    groups = [
      ['happy_path', 'missing_field'],
      ['type_validation'],
      ['boundary'],
      ['business_rule'],
      ['malformed_input', 'inconsistent_data']
    ].slice(0, chunkCount);
  }

  const minPerChunk = Math.max(2, Math.floor(depthPlan.targetMin / groups.length));
  const maxPerChunk = Math.max(minPerChunk + 2, Math.ceil(depthPlan.targetMax / groups.length));
  return groups.map((categories) => ({
    categories,
    targetMin: minPerChunk,
    targetMax: maxPerChunk
  }));
}

/**
 * Build a parameterized test-generation prompt for a single chunk or full plan.
 */
export function buildTestPlanPrompt({
  method,
  path,
  headers,
  body,
  expectedStatus,
  sampleResponse,
  businessRules,
  categories = ALL_CATEGORIES,
  targetMin = 8,
  targetMax = 12,
  chunkIndex = 0,
  totalChunks = 1,
  existingNames = []
}) {
  const categoryDescriptions = {
    happy_path: `Normal valid request expecting ${expectedStatus}`,
    missing_field: 'Omit one required field at a time',
    type_validation: 'Supply incompatible data types (e.g. string for number)',
    boundary: 'Values at logical limits (e.g. quantity 0, 1, or very large)',
    business_rule: 'Adversarial payloads that violate the supplied plain-English rules (e.g. negative quantity, negative unit price)',
    malformed_input: 'Empty bodies or malformed payloads',
    inconsistent_data: 'Conflicting values (e.g. total does not match quantity * price)'
  };

  const categoryLines = categories
    .map((cat, idx) => `${idx + 1}. "${cat}": ${categoryDescriptions[cat] || cat}`)
    .join('\n');

  const chunkNote = totalChunks > 1
    ? `\nThis is chunk ${chunkIndex + 1} of ${totalChunks}. Focus strictly on the categories listed below.${existingNames.length ? `\nAvoid duplicating already-generated tests:\n- ${existingNames.slice(0, 30).join('\n- ')}` : ''}\n`
    : '';

  return `You are a Principal QA & Security Engineer using Gemma 4 to analyze API contracts and generate edge-case test suites.

Analyze this API endpoint specification and business rules:

### ENDPOINT CONTRACT
- HTTP Method: ${method}
- Target Path: ${path}
- Default Headers: ${JSON.stringify(headers, null, 2)}
- Expected Success Status: ${expectedStatus}
- Sample Request Body: ${body ? JSON.stringify(body, null, 2) : 'None provided'}
- Sample Expected Response: ${sampleResponse ? JSON.stringify(sampleResponse, null, 2) : 'None provided'}

### BUSINESS RULES & GUARANTEES
"${businessRules || 'Standard REST API behavior. Validate required fields, positive numbers, and correct data types.'}"

### TASK REQUIREMENTS${chunkNote}
Generate up to ${targetMax} (aim for ${targetMin} to ${targetMax} if warranted) realistic, distinct test cases across these categories:
${categoryLines}

### CRITICAL RULES
- Do NOT pad simple endpoints with duplicate or trivial tests — fewer real cases are better than filler.
- Output strictly valid JSON matching the exact schema below.
- Do not invent speculative business rules not provided or implied by the contract.
- If expected outcome is uncertain, set "requiresReview": true and specify why in "rationale".
- Never output markdown conversational text outside the JSON structure.

### REQUIRED JSON SCHEMA
{
  "suiteName": "String title for suite",
  "summary": "Short 1-2 sentence description of what this suite verifies",
  "assumptions": ["List of key assumptions made about the API contract"],
  "tests": [
    {
      "id": "test-001",
      "name": "Concise test name",
      "category": "${categories.join(' | ')}",
      "severity": "critical | high | medium | low",
      "description": "What this test verifies",
      "rationale": "Why this scenario matters",
      "request": {
        "method": "${method}",
        "path": "${path}",
        "headers": { "Content-Type": "application/json" },
        "body": { ... }
      },
      "expected": {
        "statusCodes": [200],
        "description": "Expected outcome description",
        "assertions": [
          {
            "target": "status | body.<field>",
            "operator": "equals | notEquals | exists | type | greaterThan | lessThan | contains",
            "value": "expected value",
            "description": "Assertion summary"
          }
        ]
      },
      "requiresReview": false
    }
  ]
}`;
}

export const DEFAULT_MAX_OUTPUT_TOKENS = 8192;
export const MAX_RETRY_AFTER_MS = 10_000;

function createAbortError() {
  const err = new Error('Test plan generation cancelled');
  err.name = 'AbortError';
  return err;
}

function abortableSleep(ms, signal) {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function extractHeaderValue(headers, nameLower) {
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    const val = headers.get(nameLower);
    return val !== undefined ? val : null;
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === nameLower) return v;
    }
  }
  return null;
}

function parseRetryDelayValue(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? Math.round(raw * 1000) : null;
  }
  const str = String(raw).trim();
  if (!str) return null;

  // Seconds format: "5" or "2.5" or Gemini RetryInfo "5s" / "1.2s"
  const secMatch = str.match(/^(\d+(?:\.\d+)?)s?$/i);
  if (secMatch) {
    const secs = Number(secMatch[1]);
    return Number.isFinite(secs) && secs >= 0 ? Math.round(secs * 1000) : null;
  }

  // HTTP-date format
  const parsedDate = Date.parse(str);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return null;
}

/**
 * Extracts Retry-After delay in milliseconds from an API error, or null if absent.
 */
export function parseRetryAfterMs(err) {
  if (!err) return null;
  if (typeof err.retryAfterMs === 'number' && Number.isFinite(err.retryAfterMs) && err.retryAfterMs >= 0) {
    return Math.round(err.retryAfterMs);
  }
  const direct = parseRetryDelayValue(err.retryAfter);
  if (direct !== null) return direct;

  const headerVal =
    extractHeaderValue(err.response?.headers, 'retry-after') ??
    extractHeaderValue(err.headers, 'retry-after');
  const fromHeader = parseRetryDelayValue(headerVal);
  if (fromHeader !== null) return fromHeader;

  const msg = String(err.message || '');
  const jsonDelayMatch = msg.match(/"retryDelay"\s*:\s*"([^"]+)"/);
  if (jsonDelayMatch) {
    const fromJson = parseRetryDelayValue(jsonDelayMatch[1]);
    if (fromJson !== null) return fromJson;
  }
  return null;
}

/**
 * Detects HTTP 429 / RESOURCE_EXHAUSTED quota or rate-limit errors.
 */
export function isRateLimitError(err) {
  if (!err) return false;
  if (Number(err.status) === 429 || Number(err.code) === 429 || Number(err.response?.status) === 429) {
    return true;
  }
  if (err.status === 'RESOURCE_EXHAUSTED' || err.code === 'RESOURCE_EXHAUSTED') {
    return true;
  }
  const msg = String(err.message || '');
  if (/\b429\b/.test(msg) || msg.includes('RESOURCE_EXHAUSTED')) {
    return true;
  }
  try {
    const parsed = JSON.parse(msg);
    if (Number(parsed?.error?.code) === 429 || parsed?.error?.status === 'RESOURCE_EXHAUSTED') {
      return true;
    }
  } catch (_) {}
  return false;
}

function buildQuotaMessage(retryAfterMs) {
  const retryHint = retryAfterMs !== null
    ? ` Retry after ${Math.max(1, Math.ceil(retryAfterMs / 1000))}s.`
    : '';
  return `Gemini API rate limit or quota exceeded (429 / RESOURCE_EXHAUSTED).${retryHint} Please wait before retrying or check your API quota.`;
}

/**
 * Maps raw AI provider / network errors to short, safe client-facing copy.
 * Never returns raw JSON payloads, request IDs, or upstream error bodies.
 */
export function formatAiError(err) {
  const rawMsg = String(err?.message || '');
  let parsedCode = null;
  let parsedStatus = '';
  try {
    const parsed = JSON.parse(rawMsg);
    if (parsed && typeof parsed === 'object' && parsed.error && typeof parsed.error === 'object') {
      parsedCode = Number(parsed.error.code) || null;
      parsedStatus = String(parsed.error.status || '').toUpperCase();
    }
  } catch (_) {}

  const numCode =
    Number(err?.status) ||
    Number(err?.code) ||
    Number(err?.response?.status) ||
    parsedCode ||
    null;
  const strStatus = String(parsedStatus || err?.status || err?.code || '').toUpperCase();

  if (numCode === 503 || strStatus === 'UNAVAILABLE' || /\b503\b/.test(rawMsg) || rawMsg.includes('UNAVAILABLE')) {
    return 'Gemini is temporarily unavailable (503)';
  }
  if (isRateLimitError(err)) {
    return 'rate limit or quota exceeded (429)';
  }
  if (
    numCode === 401 ||
    numCode === 403 ||
    strStatus === 'API_KEY_INVALID' ||
    strStatus === 'PERMISSION_DENIED' ||
    /\b(401|403)\b/.test(rawMsg) ||
    rawMsg.includes('API_KEY_INVALID') ||
    rawMsg.includes('PERMISSION_DENIED')
  ) {
    return 'API key rejected — check your key in Settings';
  }
  if (rawMsg.includes('No Gemini API key available')) {
    return 'no Gemini API key configured in Settings';
  }
  if (
    strStatus === 'ECONNRESET' ||
    strStatus === 'ETIMEDOUT' ||
    /timeout|timed out|fetch failed|ECONNRESET|ETIMEDOUT/i.test(rawMsg)
  ) {
    return 'connection timed out';
  }
  return 'AI service error';
}

function createQuotaError(err, retryAfterMs) {
  const quotaErr = new Error(buildQuotaMessage(retryAfterMs));
  quotaErr.status = 429;
  quotaErr.code = 'RESOURCE_EXHAUSTED';
  if (retryAfterMs !== null) {
    quotaErr.retryAfterMs = retryAfterMs;
  }
  return quotaErr;
}

function isTransientError(err) {
  if (isRateLimitError(err)) return false;
  const msg = String(err?.message || '');
  return (
    msg.includes('ECONNRESET') ||
    msg.includes('fetch failed') ||
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('timeout') ||
    err?.code === 'ECONNRESET'
  );
}

/**
 * Returns an instance of GoogleGenAI prioritizing custom key over server env
 */
function getGenAIClient(customApiKey = null) {
  const apiKey = (customApiKey && typeof customApiKey === 'string' && customApiKey.trim() !== '')
    ? customApiKey.trim()
    : process.env.GEMINI_API_KEY;

  if (!apiKey || apiKey.trim() === '' || apiKey === 'your_gemini_api_key_here') {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

/**
 * Extracts and parses JSON from model output text
 */
function extractJsonFromText(text) {
  if (!text || typeof text !== 'string') {
    throw new Error('Model returned empty response');
  }

  // Strip markdown code fences if present (e.g. ```json ... ```)
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  const rawCandidate = codeBlockMatch ? codeBlockMatch[1] : text;

  // Find first { and last }
  const firstBrace = rawCandidate.indexOf('{');
  const lastBrace = rawCandidate.lastIndexOf('}');

  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('No valid JSON object structure found in model output');
  }

  const jsonSubstring = rawCandidate.substring(firstBrace, lastBrace + 1);
  return JSON.parse(jsonSubstring);
}

/**
 * Verifies if an API key is valid by calling a lightweight test
 */
export async function verifyApiKey(apiKey, testModel = null) {
  const isServerKey = !apiKey || apiKey === 'use-server' || (typeof apiKey === 'string' && apiKey.trim() === '');
  const effectiveKey = isServerKey
    ? process.env.GEMINI_API_KEY
    : (typeof apiKey === 'string' ? apiKey.trim() : null);

  if (!effectiveKey || effectiveKey.trim() === '' || effectiveKey === 'your_gemini_api_key_here') {
    return {
      valid: false,
      error: isServerKey
        ? 'Server GEMINI_API_KEY is not configured in environment variables. Please add GEMINI_API_KEY in Render Dashboard → Environment, or switch to "Custom Gemini API Key".'
        : 'API key is required'
    };
  }

  const client = new GoogleGenAI({ apiKey: effectiveKey.trim() });
  const model = testModel || process.env.GEMMA_MODEL || 'gemini-3.5-flash-lite';

  try {
    const res = await client.models.generateContent({
      model,
      contents: 'Respond with valid JSON: {"status":"verified"}',
      config: {
        maxOutputTokens: 64
      }
    });
    return {
      valid: true,
      model,
      message: 'API Key connection verified successfully'
    };
  } catch (err) {
    let msg = err.message || 'Failed to verify API key with Google Gen AI';
    try {
      const parsed = JSON.parse(msg);
      if (parsed.error?.message) {
        msg = parsed.error.message;
      }
    } catch (_) {}
    return {
      valid: false,
      error: msg
    };
  }
}

/**
 * Generates an adversarial test plan using Gemma 4 via Gemini API
 * @param {Object} apiConfig 
 * @returns {Promise<Object>}
 */
export async function generateTestPlan(apiConfig, options = {}) {
  const {
    method = 'POST',
    path = '/api/demo/orders',
    headers = {},
    body = null,
    expectedStatus = 200,
    sampleResponse = null,
    businessRules = '',
    useOfflineDemo = false,
    customApiKey = null,
    customModel = null,
    expectedStatusCodes = null,
    expectedStatusReviewRequired = false,
    depth = 'quick',
    maxTests = undefined
  } = apiConfig;

  const {
    onProgress = null,
    signal = null,
    generateContent = null
  } = options || {};
  const emit = typeof onProgress === 'function' ? onProgress : () => {};
  const startedAt = performance.now();
  const elapsed = () => Math.round(performance.now() - startedAt);

  const depthPlan = resolveDepthPlan({
    depth,
    maxTests,
    body,
    path,
    businessRules
  });
  const chunkPlans = buildChunkPlans(depthPlan);

  // Imported OpenAPI success metadata. When supplied it is enforced on every
  // happy_path case after validation. When no metadata is supplied generation
  // (including offline demo mode) is left completely unchanged.
  const hasDeclaredStatusList = Array.isArray(expectedStatusCodes);
  const declaredStatusCodes = hasDeclaredStatusList
    ? normalizeExpectedStatusCodes(expectedStatusCodes)
    : [];
  const importedExpectationProvided = hasDeclaredStatusList || expectedStatusReviewRequired === true;
  const importedReviewRequired =
    expectedStatusReviewRequired === true ||
    (hasDeclaredStatusList && declaredStatusCodes.length === 0);

  /**
   * Final enforcement pass. Runs on every return path so the declared contract
   * wins regardless of model output, validator fallbacks, or demo/fallback
   * suites. No-op when the request did not carry imported metadata.
   */
  function applyImportedExpectations(plan) {
    if (!importedExpectationProvided || !plan || typeof plan !== 'object' || !Array.isArray(plan.tests)) {
      return plan;
    }
    for (const test of plan.tests) {
      if (!test || test.category !== 'happy_path') continue;
      if (!test.expected || typeof test.expected !== 'object') test.expected = {};
      if (declaredStatusCodes.length > 0) {
        test.expected.statusCodes = [...declaredStatusCodes];
      } else {
        test.expected.statusCodes = [];
        const baseDescription = typeof test.expected.description === 'string' && test.expected.description.trim()
          ? test.expected.description
          : '';
        test.expected.description = baseDescription
          ? `${baseDescription} ${SUCCESS_STATUS_REVIEW_DESCRIPTION}`
          : SUCCESS_STATUS_REVIEW_DESCRIPTION;
      }
      if (importedReviewRequired) {
        test.requiresReview = true;
        test.confirmed = false;
      }
    }
    return plan;
  }

  const client = generateContent ? null : getGenAIClient(customApiKey);
  const modelName = customModel || process.env.GEMMA_MODEL || 'gemini-3.5-flash-lite';

  // If client is missing or user explicitly requested offline demo for the demo route:
  if ((!client && !generateContent) || useOfflineDemo) {
    if (path.includes('/demo/') || useOfflineDemo) {
      // Keep app diagnostics on stderr: Node's test runner parses child stdout
      // for internal V8 frames, and non-ASCII bytes there can crash the runner.
      console.error('ℹ️ Utilizing Predefined Offline Demo Suite (No Gemini API key or offline demo requested)');
      const demoPlan = applyImportedExpectations(getOfflineDemoPlan());
      emit({
        type: 'start',
        depth: depthPlan.depth,
        tier: depthPlan.tier,
        targetMin: depthPlan.targetMin,
        targetMax: depthPlan.targetMax,
        maxTests: depthPlan.maxTests,
        totalChunks: 1
      });
      emit({
        type: 'chunk_done',
        chunkIndex: 1,
        totalChunks: 1,
        rawCount: demoPlan.tests.length,
        totalSoFar: demoPlan.tests.length,
        elapsedMs: elapsed()
      });
      emit({ type: 'complete', data: demoPlan });
      return demoPlan;
    }
    throw new Error(
      'No Gemini API key available. Configure your key in Settings or choose "Try Interactive Demo" for offline mode.'
    );
  }

  const callModel = generateContent
    ? (prompt) => generateContent({
      model: modelName,
      contents: prompt,
      signal,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.1,
        maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS
      }
    })
    : (prompt) => client.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.1,
        maxOutputTokens: DEFAULT_MAX_OUTPUT_TOKENS
      }
    });

  async function executeWithRetry(prompt) {
    let lastError;
    let retriedRateLimit = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (signal?.aborted) throw createAbortError();
      try {
        return await callModel(prompt);
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw createAbortError();
        lastError = err;

        if (isRateLimitError(err)) {
          const retryAfterMs = parseRetryAfterMs(err);
          if (!retriedRateLimit && retryAfterMs !== null && retryAfterMs <= MAX_RETRY_AFTER_MS) {
            retriedRateLimit = true;
            console.warn(`⚠️ Rate limit (429) hit. Honoring Retry-After (${retryAfterMs}ms) before single retry...`);
            await abortableSleep(retryAfterMs, signal);
            if (signal?.aborted) throw createAbortError();
            continue;
          }
          throw createQuotaError(err, retryAfterMs);
        }

        if (isTransientError(err) && attempt < 3) {
          console.warn(`⚠️ Transient network/model issue. Retrying Gemma 4 API (Attempt ${attempt + 1}/3)...`);
          await abortableSleep(attempt * 1000, signal);
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  }

  emit({
    type: 'start',
    depth: depthPlan.depth,
    tier: depthPlan.tier,
    targetMin: depthPlan.targetMin,
    targetMax: depthPlan.targetMax,
    maxTests: depthPlan.maxTests,
    totalChunks: chunkPlans.length
  });

  const collectedTests = [];
  const existingNames = [];
  const assumptions = [];
  let suiteName = '';
  let summary = '';
  let partialWarning = '';

  try {
    for (let i = 0; i < chunkPlans.length; i += 1) {
      if (signal?.aborted) throw createAbortError();
      const chunk = chunkPlans[i];

      emit({
        type: 'chunk_start',
        chunkIndex: i + 1,
        totalChunks: chunkPlans.length,
        categories: chunk.categories,
        elapsedMs: elapsed()
      });

      const prompt = buildTestPlanPrompt({
        method,
        path,
        headers,
        body,
        expectedStatus,
        sampleResponse,
        businessRules,
        categories: chunk.categories,
        targetMin: chunk.targetMin,
        targetMax: chunk.targetMax,
        chunkIndex: i,
        totalChunks: chunkPlans.length,
        existingNames
      });

      try {
        const response = await executeWithRetry(prompt);
        const responseText = response.text || (response.candidates && response.candidates[0]?.content?.parts[0]?.text);
        const parsedJson = extractJsonFromText(responseText);

        const validatedChunk = validateAndNormalizeTestPlan(parsedJson, {
          defaultMethod: method,
          defaultPath: path,
          expectedStatusCodes,
          expectedStatusReviewRequired,
          maxTests: depthPlan.maxTests
        });

        if (!suiteName && validatedChunk.suiteName) suiteName = validatedChunk.suiteName;
        if (!summary && validatedChunk.summary) summary = validatedChunk.summary;
        for (const a of validatedChunk.assumptions || []) {
          if (!assumptions.includes(a)) assumptions.push(a);
        }
        for (const test of validatedChunk.tests) {
          collectedTests.push(test);
          if (test.name) existingNames.push(test.name);
        }

        emit({
          type: 'chunk_done',
          chunkIndex: i + 1,
          totalChunks: chunkPlans.length,
          rawCount: validatedChunk.tests.length,
          totalSoFar: collectedTests.length,
          elapsedMs: elapsed()
        });
      } catch (chunkErr) {
        if (chunkErr?.name === 'AbortError' || signal?.aborted) throw createAbortError();
        if (collectedTests.length > 0 && chunkPlans.length > 1) {
          console.error(`Chunk ${i + 1}/${chunkPlans.length} generation error:`, chunkErr);
          partialWarning = `Chunk ${i + 1}/${chunkPlans.length} failed (${formatAiError(chunkErr)}); returning ${collectedTests.length} tests from completed chunks.`;
          console.warn(`⚠️ ${partialWarning}`);
          break;
        }
        throw chunkErr;
      }
    }

    const categoryMinimums = chunkPlans.length > 1
      ? { happy_path: 1 }
      : {};
    const { tests: dedupedTests, deduplicatedCount, categoryCounts } = dedupeAndPrioritizeTests(
      collectedTests,
      {
        maxTests: depthPlan.maxTests,
        categoryMinimums
      }
    );

    const finalTests = dedupedTests.map((test, idx) => ({
      ...test,
      id: `test-${String(idx + 1).padStart(3, '0')}`
    }));

    emit({
      type: 'dedupe',
      beforeCount: collectedTests.length,
      afterCount: finalTests.length,
      deduplicatedCount,
      categoryCounts
    });

    const finalPlan = {
      suiteName: suiteName || 'API Behavior Verification Suite',
      summary: summary || 'Automated test suite generated by Gemma 4',
      assumptions,
      tests: finalTests,
      generatedAt: new Date().toISOString(),
      totalCount: finalTests.length,
      engine: `Gemma 4 (${modelName})`,
      isPredefinedDemo: false,
      depth: depthPlan.depth,
      tier: depthPlan.tier,
      maxTests: depthPlan.maxTests,
      deduplicatedCount,
      categoryCounts
    };

    if (finalTests.length < depthPlan.targetMin) {
      finalPlan.coverageNote = `Endpoint has limited input surface; returned ${finalTests.length} meaningful tests without padding.`;
    }
    if (partialWarning) {
      finalPlan.warning = partialWarning;
    }

    const result = applyImportedExpectations(finalPlan);
    emit({ type: 'complete', data: result });
    return result;
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) {
      throw createAbortError();
    }

    console.error('Error generating test plan with Gemma 4:', err);

    // If quota or API key issue occurs during demo route, provide offline demo plan with warning
    if (path.includes('/demo/')) {
      console.warn('⚠️ Gemma API call failed. Falling back to Predefined Offline Demo Suite for demo endpoint.');
      const fallback = getOfflineDemoPlan();
      fallback.warning = `Live Gemma API call failed (${formatAiError(err)}). Loaded deterministic demo suite so testing can continue.`;
      const result = applyImportedExpectations(fallback);
      emit({ type: 'complete', data: result });
      return result;
    }

    const isQuota = isRateLimitError(err);
    const retryAfterMs = isQuota ? parseRetryAfterMs(err) : null;
    const wrappedErr = new Error(
      isQuota
        ? `Gemma 4 test generation failed: ${buildQuotaMessage(retryAfterMs)}`
        : `Gemma 4 test generation failed: ${formatAiError(err)}`
    );
    if (isQuota) {
      wrappedErr.status = 429;
      wrappedErr.code = 'RESOURCE_EXHAUSTED';
      if (retryAfterMs !== null) wrappedErr.retryAfterMs = retryAfterMs;
    } else if (Number.isInteger(err?.status) && err.status >= 400 && err.status < 600) {
      wrappedErr.status = err.status;
    }
    if (err?.code && !wrappedErr.code) wrappedErr.code = err.code;
    throw wrappedErr;
  }
}

/**
 * Uses Gemma 4 to formulate a failure explanation and developer remediation suggestion
 * @param {Object} details 
 * @returns {Promise<Object>}
 */
export async function explainFailure(details) {
  const { test, actual, businessRules, customApiKey, customModel } = details;
  const client = getGenAIClient(customApiKey);
  const modelName = customModel || process.env.GEMMA_MODEL || 'gemini-3.5-flash-lite';

  // Deterministic local explanation if client is not configured
  if (!client) {
    return {
      isAiRecommendation: false,
      modelUsed: 'Local Diagnostic Engine (Offline)',
      observedIssue: `The endpoint returned HTTP ${actual.status}, but the test contract expected HTTP ${test.expected?.statusCodes?.join(', ') || 400}.`,
      potentialImpact: 'Invalid or adversarial client inputs are being accepted by the backend instead of being rejected early.',
      recommendedFix: 'Implement server-side input validation on the request handler to check and reject invalid parameters before business processing.',
      suggestedCodeSnippet: `// Example Express validation fix:\nif (req.body.quantity <= 0) {\n  return res.status(400).json({ error: 'Quantity must be greater than zero' });\n}`
    };
  }

  const prompt = `You are a Principal Software Engineer explaining a verified API test failure.

### TEST SCENARIO
- Test Name: ${test.name}
- Category: ${test.category}
- Request: ${test.request?.method} ${test.request?.path}
- Request Body: ${JSON.stringify(test.request?.body, null, 2)}
- Expected HTTP Status: ${JSON.stringify(test.expected?.statusCodes)} (${test.expected?.description})
- Actual HTTP Status: ${actual.status}
- Actual Response Body: ${JSON.stringify(actual.body, null, 2)}
- Business Rules: "${businessRules || 'None specified'}"

### TASK
Explain this failure to the developer. Clearly distinguish observed facts from recommendations.
Return strictly valid JSON with this format:
{
  "observedIssue": "Concise summary of the discrepancy between expectation and actual behavior",
  "potentialImpact": "Risk or impact of this bug in production",
  "recommendedFix": "Clear, actionable recommendation for backend server code",
  "suggestedCodeSnippet": "Code snippet showing how to implement the fix"
}`;

  try {
    const response = await client.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        temperature: 0.2,
        maxOutputTokens: 2048
      }
    });

    const responseText = response.text || (response.candidates && response.candidates[0]?.content?.parts[0]?.text);
    const parsed = extractJsonFromText(responseText);

    return {
      isAiRecommendation: true,
      modelUsed: `Gemma 4 (${modelName})`,
      observedIssue: parsed.observedIssue || 'Discrepancy detected between expected contract and actual response.',
      potentialImpact: parsed.potentialImpact || 'Unvalidated inputs could cause data corruption or unexpected behavior.',
      recommendedFix: parsed.recommendedFix || 'Add defensive server-side validation.',
      suggestedCodeSnippet: parsed.suggestedCodeSnippet || ''
    };
  } catch (err) {
    console.error('Error generating AI failure explanation:', err);
    return {
      isAiRecommendation: false,
      modelUsed: 'Local Diagnostic Engine (Fallback)',
      observedIssue: `Actual HTTP status ${actual.status} did not match expected ${test.expected?.statusCodes?.join(', ')}.`,
      potentialImpact: 'Invalid payload bypassed validation.',
      recommendedFix: 'Add parameter validation before processing order creation.',
      suggestedCodeSnippet: `if (req.body.quantity <= 0) return res.status(400).json({ error: 'Invalid quantity' });`
    };
  }
}
