import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChunkPlans,
  buildTestPlanPrompt,
  generateTestPlan,
  isRateLimitError,
  parseRetryAfterMs,
  DEFAULT_MAX_OUTPUT_TOKENS
} from '../services/gemmaService.js';
import { resolveDepthPlan } from '../utils/depthConfig.js';

function makeJsonResponse(tests, suiteName = 'Chunk Suite') {
  return {
    text: JSON.stringify({
      suiteName,
      summary: 'Generated summary',
      assumptions: [],
      tests
    })
  };
}

describe('gemmaService - depth, chunking & progress', () => {
  it('keeps quick and small auto plans as a single chunk', () => {
    const quickPlan = buildChunkPlans(resolveDepthPlan({ depth: 'quick' }));
    assert.equal(quickPlan.length, 1);
    assert.equal(quickPlan[0].targetMin, 8);
    assert.equal(quickPlan[0].targetMax, 12);

    const autoSmall = buildChunkPlans(resolveDepthPlan({ depth: 'auto', path: '/health' }));
    assert.equal(autoSmall.length, 1);
  });

  it('splits standard and deep plans into bounded sequential chunks', () => {
    const standardChunks = buildChunkPlans(resolveDepthPlan({ depth: 'standard' }));
    assert.ok(standardChunks.length >= 2 && standardChunks.length <= 6);

    const deepChunks = buildChunkPlans(resolveDepthPlan({ depth: 'deep' }));
    assert.ok(deepChunks.length >= 3 && deepChunks.length <= 6);
  });

  it('parameterizes prompt target count instead of hardcoding 8 to 12', () => {
    const prompt = buildTestPlanPrompt({
      method: 'POST',
      path: '/orders',
      headers: {},
      body: { quantity: 1 },
      expectedStatus: 201,
      sampleResponse: null,
      businessRules: 'quantity must be positive',
      categories: ['boundary', 'business_rule'],
      targetMin: 6,
      targetMax: 10,
      chunkIndex: 1,
      totalChunks: 3,
      existingNames: ['Valid order']
    });
    assert.ok(prompt.includes('aim for 6 to 10'));
    assert.ok(prompt.includes('chunk 2 of 3'));
    assert.ok(prompt.includes('Valid order'));
    assert.ok(prompt.includes('Do NOT pad simple endpoints'));
  });

  it('merges chunks, dedupes duplicates, and emits progress without etaMs', async () => {
    const events = [];
    let callIndex = 0;
    const generateContent = async () => {
      callIndex += 1;
      if (callIndex === 1) {
        return makeJsonResponse([
          {
            id: 'a',
            name: 'Valid request',
            category: 'happy_path',
            severity: 'high',
            request: { method: 'POST', path: '/orders', body: { quantity: 2 } },
            expected: { statusCodes: [201] }
          },
          {
            id: 'b',
            name: 'Missing quantity',
            category: 'missing_field',
            severity: 'medium',
            request: { method: 'POST', path: '/orders', body: {} },
            expected: { statusCodes: [400] }
          }
        ]);
      }
      // Duplicate happy_path with lower severity should be deduped
      return makeJsonResponse([
        {
          id: 'dup',
          name: 'Valid request dup',
          category: 'happy_path',
          severity: 'low',
          request: { method: 'POST', path: '/orders', body: { quantity: 2 } },
          expected: { statusCodes: [201] }
        },
        {
          id: 'c',
          name: 'Zero quantity',
          category: 'boundary',
          severity: 'high',
          request: { method: 'POST', path: '/orders', body: { quantity: 0 } },
          expected: { statusCodes: [400] }
        }
      ]);
    };

    const plan = await generateTestPlan(
      { method: 'POST', path: '/orders', body: { quantity: 2 }, depth: 'standard' },
      { generateContent, onProgress: (evt) => events.push(evt) }
    );

    assert.equal(plan.totalCount, 3);
    assert.equal(plan.deduplicatedCount, 1);
    assert.equal(plan.tests[0].id, 'test-001');
    assert.ok(plan.coverageNote); // below targetMin -> honest coverageNote, no padding
    assert.ok(events.some((e) => e.type === 'start'));
    assert.ok(events.some((e) => e.type === 'chunk_done'));
    assert.ok(events.some((e) => e.type === 'dedupe'));
    assert.ok(events.some((e) => e.type === 'complete'));
    // Verify no fake ETA is emitted during AI generation
    for (const event of events) {
      assert.equal('etaMs' in event, false);
    }
  });

  it('keeps valid tests from earlier chunks when a later chunk fails', async () => {
    let callIndex = 0;
    const generateContent = async () => {
      callIndex += 1;
      if (callIndex === 1) {
        return makeJsonResponse([
          {
            id: 'ok-1',
            name: 'Valid order',
            category: 'happy_path',
            severity: 'high',
            request: { method: 'POST', path: '/orders', body: { quantity: 1 } },
            expected: { statusCodes: [201] }
          }
        ]);
      }
      throw new Error('503 Service Unavailable');
    };

    const plan = await generateTestPlan(
      { method: 'POST', path: '/orders', body: { quantity: 1 }, depth: 'standard' },
      { generateContent }
    );

    assert.equal(plan.totalCount, 1);
    assert.match(plan.warning || '', /Chunk 2\/\d+ failed/);
  });

  it('stops cleanly when AbortSignal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await assert.rejects(
      () => generateTestPlan(
        { method: 'POST', path: '/orders', depth: 'standard' },
        {
          signal: controller.signal,
          generateContent: async () => makeJsonResponse([])
        }
      ),
      { name: 'AbortError' }
    );
  });

  it('passes an explicit maxOutputTokens config guard to generateContent', async () => {
    let seenConfig;
    await generateTestPlan(
      { method: 'POST', path: '/orders', depth: 'quick' },
      {
        generateContent: async ({ config }) => {
          seenConfig = config;
          return makeJsonResponse([
            {
              id: 't1',
              name: 'Valid order',
              category: 'happy_path',
              severity: 'high',
              request: { method: 'POST', path: '/orders', body: { quantity: 1 } },
              expected: { statusCodes: [201] }
            }
          ]);
        }
      }
    );

    assert.equal(seenConfig.maxOutputTokens, DEFAULT_MAX_OUTPUT_TOKENS);
    assert.ok(seenConfig.maxOutputTokens > 0);
  });

  it('surfaces a clear quota error on 429 / RESOURCE_EXHAUSTED without blindly retrying', async () => {
    let calls = 0;
    const generateContent = async () => {
      calls += 1;
      const err = new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Quota exceeded"}}');
      err.status = 429;
      throw err;
    };

    await assert.rejects(
      () => generateTestPlan({ method: 'POST', path: '/orders', depth: 'quick' }, { generateContent }),
      (err) => {
        assert.equal(err.status, 429);
        assert.equal(err.code, 'RESOURCE_EXHAUSTED');
        assert.match(err.message, /429 \/ RESOURCE_EXHAUSTED/);
        return true;
      }
    );
    assert.equal(calls, 1);
  });

  it('does not retry when Retry-After exceeds cap and surfaces retry hint', async () => {
    let calls = 0;
    const generateContent = async () => {
      calls += 1;
      const err = new Error('RESOURCE_EXHAUSTED');
      err.status = 429;
      err.headers = { 'Retry-After': '120' };
      throw err;
    };

    await assert.rejects(
      () => generateTestPlan({ method: 'POST', path: '/orders', depth: 'quick' }, { generateContent }),
      (err) => {
        assert.equal(err.status, 429);
        assert.match(err.message, /Retry after 120s/);
        return true;
      }
    );
    assert.equal(calls, 1);
  });

  it('honors a short capped Retry-After and retries at most once on 429', async () => {
    let calls = 0;
    const plan = await generateTestPlan(
      { method: 'POST', path: '/orders', depth: 'quick' },
      {
        generateContent: async () => {
          calls += 1;
          if (calls === 1) {
            const err = new Error('RESOURCE_EXHAUSTED');
            err.status = 429;
            err.headers = new Headers({ 'Retry-After': '0.02' });
            throw err;
          }
          return makeJsonResponse([
            {
              id: 'ok-1',
              name: 'Valid order',
              category: 'happy_path',
              severity: 'high',
              request: { method: 'POST', path: '/orders', body: { quantity: 1 } },
              expected: { statusCodes: [201] }
            }
          ]);
        }
      }
    );

    assert.equal(calls, 2);
    assert.equal(plan.totalCount, 1);

    // Keeps returning 429 -> stops after 1 retry (2 total calls)
    let repeatCalls = 0;
    await assert.rejects(
      () => generateTestPlan(
        { method: 'POST', path: '/orders', depth: 'quick' },
        {
          generateContent: async () => {
            repeatCalls += 1;
            const err = new Error('429 RESOURCE_EXHAUSTED');
            err.status = 429;
            err.headers = { 'retry-after': '0.01' };
            throw err;
          }
        }
      ),
      { code: 'RESOURCE_EXHAUSTED' }
    );
    assert.equal(repeatCalls, 2);
  });

  it('detects 429/RESOURCE_EXHAUSTED and parses Retry-After formats', () => {
    assert.equal(isRateLimitError({ status: 429 }), true);
    assert.equal(isRateLimitError({ code: 'RESOURCE_EXHAUSTED' }), true);
    assert.equal(isRateLimitError(new Error('503 Service Unavailable')), false);

    assert.equal(parseRetryAfterMs({ headers: { 'Retry-After': '5' } }), 5000);
    assert.equal(parseRetryAfterMs({ message: '{"error":{"details":[{"retryDelay":"3.5s"}]}}' }), 3500);
    const futureDate = new Date(Date.now() + 2000).toUTCString();
    const dateDelay = parseRetryAfterMs({ headers: new Headers({ 'retry-after': futureDate }) });
    assert.ok(dateDelay !== null && dateDelay >= 0 && dateDelay <= 3000);
    assert.equal(parseRetryAfterMs(new Error('no retry header')), null);
  });
});
