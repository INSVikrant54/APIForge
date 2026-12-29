import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import app from '../index.js';

function parseNdjson(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe('NDJSON streaming routes', () => {
  let server;
  let baseUrl;

  before(async () => {
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('POST /api/analyze keeps JSON default and supports ?stream=1 NDJSON in offline demo', async () => {
    const jsonRes = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'POST',
        path: '/api/demo/orders',
        useOfflineDemo: true,
        depth: 'quick'
      })
    });
    assert.equal(jsonRes.status, 200);
    const jsonBody = await jsonRes.json();
    assert.equal(jsonBody.success, true);
    assert.ok(Array.isArray(jsonBody.data.tests));

    const badDepth = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'POST',
        path: '/api/demo/orders',
        depth: 'extreme'
      })
    });
    assert.equal(badDepth.status, 400);

    const streamRes = await fetch(`${baseUrl}/api/analyze?stream=1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson'
      },
      body: JSON.stringify({
        method: 'POST',
        path: '/api/demo/orders',
        useOfflineDemo: true,
        depth: 'standard'
      })
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /application\/x-ndjson/);
    const events = parseNdjson(await streamRes.text());
    assert.ok(events.some((e) => e.type === 'start'));
    assert.ok(events.some((e) => e.type === 'complete'));
  });

  it('POST /api/run-tests?stream=1 emits NDJSON and redacts secrets on every event', async () => {
    const SECRET = 'super-secret-stream-token-xyz';
    const streamRes = await fetch(`${baseUrl}/api/run-tests?stream=1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/x-ndjson'
      },
      body: JSON.stringify({
        targetBaseUrl: baseUrl,
        concurrency: 2,
        delayMs: 0,
        variables: {
          apiKey: { value: SECRET, secret: true }
        },
        tests: [
          {
            id: 't-1',
            name: 'Demo call with secret header',
            category: 'happy_path',
            severity: 'high',
            request: {
              method: 'POST',
              path: '/api/demo/orders',
              headers: { 'X-Custom-Key': '{{apiKey}}' },
              body: { productId: 101, quantity: 1, unitPrice: 500 }
            },
            expected: { statusCodes: [200, 201] }
          }
        ]
      })
    });

    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') || '', /application\/x-ndjson/);
    const rawText = await streamRes.text();
    assert.equal(rawText.includes(SECRET), false, 'Secret must never appear in NDJSON stream');

    const events = parseNdjson(rawText);
    assert.equal(events[0].type, 'start');
    assert.equal(events[0].concurrency, 2);
    assert.ok(events.some((e) => e.type === 'test_done'));
    assert.ok(events.some((e) => e.type === 'complete'));
  });

  it('POST /api/analyze and /api/explain-failure keep validation 400s and return sanitized errors', async () => {
    const missingKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const analyzeRes = await fetch(`${baseUrl}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'POST',
          path: 'https://example.com/orders',
          depth: 'quick'
        })
      });
      assert.equal(analyzeRes.status, 500);
      const analyzeBody = await analyzeRes.json();
      assert.equal(analyzeBody.success, false);
      assert.equal(analyzeBody.error, 'Failed to generate test plan — no Gemini API key configured in Settings');

      const streamRes = await fetch(`${baseUrl}/api/analyze?stream=1`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson'
        },
        body: JSON.stringify({
          method: 'POST',
          path: 'https://example.com/orders',
          depth: 'quick'
        })
      });
      const events = parseNdjson(await streamRes.text());
      assert.deepEqual(events, [
        {
          type: 'error',
          error: 'Failed to generate test plan — no Gemini API key configured in Settings'
        }
      ]);

      const badExplain = await fetch(`${baseUrl}/api/explain-failure`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      assert.equal(badExplain.status, 400);
      const badExplainBody = await badExplain.json();
      assert.equal(badExplainBody.error, 'test and actual response details are required');
    } finally {
      if (missingKey !== undefined) process.env.GEMINI_API_KEY = missingKey;
    }
  });
});
