import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  executeHttpRequest,
  dispatchPinnedRequest,
  MAX_RESPONSE_BYTES
} from '../services/httpExecutor.js';
import { generateCurlCommand } from '../utils/curlGenerator.js';
import { SENSITIVE_HEADERS, sanitizeHeaders, isSensitiveHeader } from '../utils/redactHeaders.js';

function startLocalServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
    server.on('error', reject);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

describe('executeHttpRequest - local server integration', () => {
  const servers = [];

  afterEach(async () => {
    while (servers.length > 0) {
      await closeServer(servers.pop());
    }
  });

  it('does not follow redirects and returns the 3xx response for inspection', async () => {
    let followCount = 0;
    const { server, port } = await startLocalServer((req, res) => {
      if (req.url === '/api/demo/redirect') {
        res.writeHead(302, {
          'content-type': 'text/plain',
          location: `http://127.0.0.1:${port}/api/demo/private`
        });
        res.end('redirect response');
        return;
      }
      followCount += 1;
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('should not reach');
    });
    servers.push(server);

    const result = await executeHttpRequest({
      method: 'GET',
      targetUrl: '/api/demo/redirect',
      localPort: port
    });

    assert.equal(followCount, 0);
    assert.equal(result.success, true);
    assert.equal(result.status, 302);
    assert.equal(result.headers.location, `http://127.0.0.1:${port}/api/demo/private`);
    assert.equal(result.body, 'redirect response');
  });

  it('caps streamed responses at MAX_RESPONSE_BYTES and destroys the stream early', async () => {
    const chunkSize = 16 * 1024;
    const totalChunks = 64; // 1 MB total if not cancelled early
    let bytesSent = 0;
    let clientDisconnectedEarly = false;

    const { server, port } = await startLocalServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      let sent = 0;
      const pushChunk = () => {
        if (res.destroyed || res.writableEnded) return;
        if (sent >= totalChunks) {
          res.end();
          return;
        }
        const buf = Buffer.alloc(chunkSize, 'A');
        bytesSent += buf.byteLength;
        sent += 1;
        res.write(buf);
        setTimeout(pushChunk, 2);
      };
      req.on('close', () => {
        if (sent < totalChunks) clientDisconnectedEarly = true;
      });
      pushChunk();
    });
    servers.push(server);

    const result = await executeHttpRequest({
      method: 'GET',
      targetUrl: '/api/demo/huge',
      localPort: port
    });

    assert.equal(result.success, true);
    assert.equal(result.status, 200);
    assert.ok(result.body.endsWith('... [TRUNCATED - EXCEEDED 100KB]'));
    const prefix = result.body.slice(0, -'... [TRUNCATED - EXCEEDED 100KB]'.length);
    assert.equal(Buffer.byteLength(prefix, 'utf8'), MAX_RESPONSE_BYTES);
    // Wait briefly for server close event to fire
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(clientDisconnectedEarly, true);
    assert.ok(bytesSent < chunkSize * totalChunks);
  });

  it('aborts slow in-flight requests immediately when AbortSignal fires', async () => {
    const { server, port } = await startLocalServer((_req, res) => {
      // Intentionally stall response for 5s
      const timer = setTimeout(() => {
        if (!res.destroyed) {
          res.writeHead(200);
          res.end('too late');
        }
      }, 5000);
      res.on('close', () => clearTimeout(timer));
    });
    servers.push(server);

    const controller = new AbortController();
    const start = performance.now();
    setTimeout(() => controller.abort(), 60);

    const result = await executeHttpRequest({
      method: 'GET',
      targetUrl: '/api/demo/slow',
      localPort: port,
      timeoutMs: 10000,
      signal: controller.signal
    });

    const elapsed = performance.now() - start;
    assert.equal(result.success, false);
    assert.equal(result.isExecutionError, true);
    assert.equal(result.status, 0);
    assert.match(result.error, /cancelled/i);
    assert.ok(elapsed < 1500, `Expected immediate abort, got ${elapsed}ms`);
  });

  it('aborts mid-stream slow response bodies when AbortSignal fires', async () => {
    const { server, port } = await startLocalServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('partial-chunk');
      const timer = setTimeout(() => {
        if (!res.destroyed) res.end('late-end');
      }, 5000);
      res.on('close', () => clearTimeout(timer));
    });
    servers.push(server);

    const controller = new AbortController();
    const start = performance.now();
    setTimeout(() => controller.abort(), 80);

    const result = await executeHttpRequest({
      method: 'GET',
      targetUrl: '/api/demo/slow-body',
      localPort: port,
      timeoutMs: 10000,
      signal: controller.signal
    });

    const elapsed = performance.now() - start;
    assert.equal(result.success, false);
    assert.equal(result.isExecutionError, true);
    assert.match(result.error, /cancelled/i);
    assert.ok(elapsed < 1500, `Expected fast mid-stream abort, got ${elapsed}ms`);
  });

  it('returns immediately when AbortSignal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await executeHttpRequest({
      method: 'GET',
      targetUrl: '/api/demo/never',
      signal: controller.signal
    });

    assert.equal(result.success, false);
    assert.equal(result.isExecutionError, true);
    assert.match(result.error, /cancelled/i);
  });

  it('pins outbound socket connection to validated IP while preserving Host header', async () => {
    let seenHost = '';
    const { server, port } = await startLocalServer((req, res) => {
      seenHost = req.headers.host;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ host: req.headers.host }));
    });
    servers.push(server);

    const { req, res } = await dispatchPinnedRequest({
      method: 'GET',
      resolvedUrl: `http://rebind.invalid:${port}/api/demo/orders`,
      headers: { 'User-Agent': 'test' },
      pinnedAddresses: [{ address: '127.0.0.1', family: 4 }]
    });

    const body = await new Promise((resolve) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.destroy();

    assert.equal(res.statusCode, 200);
    assert.equal(seenHost, `rebind.invalid:${port}`);
    assert.deepEqual(JSON.parse(body), { host: `rebind.invalid:${port}` });
  });

  it('resolves DNS only once via ssrfGuard and never falls back to a second lookup on block', async () => {
    let lookupCalls = 0;
    const lookupFn = async () => {
      lookupCalls += 1;
      if (lookupCalls === 1) return [{ address: '127.0.0.1', family: 4 }];
      return [{ address: '93.184.216.34', family: 4 }];
    };

    const result = await executeHttpRequest({
      method: 'GET',
      targetUrl: 'http://rebinding.example.test/api',
      lookupFn
    });

    assert.equal(lookupCalls, 1);
    assert.equal(result.success, false);
    assert.match(result.error, /SSRF Guard blocked/i);
  });

  it('redacts all shared SENSITIVE_HEADERS in response headers and cURL output', async () => {
    const responseHeaders = {
      'content-type': 'application/json',
      'x-safe-header': 'visible'
    };
    for (const h of SENSITIVE_HEADERS) {
      responseHeaders[h] = `secret-value-for-${h}`;
    }

    const { server, port } = await startLocalServer((_req, res) => {
      res.writeHead(200, responseHeaders);
      res.end(JSON.stringify({ ok: true }));
    });
    servers.push(server);

    const requestHeaders = {};
    for (const h of SENSITIVE_HEADERS) {
      requestHeaders[h] = `req-secret-${h}`;
    }
    requestHeaders['X-Custom'] = 'keep-me';

    const result = await executeHttpRequest({
      method: 'GET',
      targetUrl: '/api/demo/headers',
      localPort: port,
      headers: requestHeaders
    });

    assert.equal(result.success, true);
    assert.equal(result.headers['x-safe-header'], 'visible');
    for (const h of SENSITIVE_HEADERS) {
      assert.equal(result.headers[h], '[REDACTED]', `Response header ${h} should be redacted`);
      assert.equal(result.curl.includes(`req-secret-${h}`), false, `cURL must redact ${h}`);
    }
    assert.equal(result.curl.includes('keep-me'), true);
  });
});

describe('redactHeaders and POSIX curlGenerator', () => {
  it('exposes the full list of SENSITIVE_HEADERS', () => {
    const expected = [
      'authorization',
      'cookie',
      'set-cookie',
      'x-api-key',
      'proxy-authorization',
      'x-auth-token',
      'x-access-token',
      'api-key',
      'x-gemini-api-key'
    ];
    for (const h of expected) {
      assert.equal(isSensitiveHeader(h), true, `Expected ${h} to be sensitive`);
      assert.equal(isSensitiveHeader(h.toUpperCase()), true);
    }
    assert.equal(isSensitiveHeader('content-type'), false);

    const sanitized = sanitizeHeaders(new Headers({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' }));
    assert.equal(sanitized.authorization, '[REDACTED]');
    assert.equal(sanitized['content-type'], 'application/json');
  });

  it('uses POSIX single-quote escaping so $(), backticks, !, and single quotes are safe', () => {
    const cmd = generateCurlCommand(
      'POST',
      "https://api.example.com/items?q=$(whoami)&b=`id`&h=!boom&s=it's",
      {
        Authorization: 'Bearer super-secret',
        'X-Gemini-Api-Key': 'gemini-secret',
        'X-Note': "$(rm -rf /) `uname` !hist 'quoted'"
      },
      { msg: "hello $(id) `ls` !bang 'quote' \"double\"" }
    );

    // Must never leak secret values
    assert.equal(cmd.includes('super-secret'), false);
    assert.equal(cmd.includes('gemini-secret'), false);
    assert.ok(cmd.includes('REDACTED_FOR_SECURITY'));

    // Single quotes wrap arguments and escape embedded single quotes as '\''
    assert.ok(cmd.includes("'https://api.example.com/items?q=$(whoami)&b=`id`&h=!boom&s=it'\\''s'"));
    assert.ok(cmd.includes("-H 'X-Note: $(rm -rf /) `uname` !hist '\\''quoted'\\'''"));
    assert.ok(cmd.includes(`-d '{"msg":"hello $(id) \`ls\` !bang '\\''quote'\\'' \\"double\\""}'`));
    // Ensure we are NOT using double-quoted wrapping on URL, header, or body
    assert.equal(cmd.includes('-H "'), false);
    assert.equal(cmd.includes('-d "'), false);
    assert.ok(cmd.startsWith("curl -X 'POST' 'https://"));
  });
});
